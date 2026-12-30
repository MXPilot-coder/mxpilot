const SHA256 = /^sha256:[a-f0-9]{64}$/;
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const IMAGE_REF = /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]{1,5})?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)+(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?@sha256:[a-f0-9]{64}$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 500 && !/[\r\n\0]/.test(value) ? value : null;
const list = value => Array.isArray(value) && value.length > 0 && value.length <= 100 && value.every(v => text(v)) ? value : null;
const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const own = (value, key) => Object.hasOwn(value, key) ? value[key] : undefined;
const arch = value => value === 'x86_64' ? 'amd64' : value === 'aarch64' ? 'arm64' : value;
const verified = value => value?.verified === true && !!text(value.evidence_id);

/**
 * Matches supplied inventories; it does not authenticate evidence, inspect a
 * registry, pull an image, or grant execution authority. A trusted Runner must
 * supply verified metadata and still perform its runtime/lease/budget gates.
 */
export function assessImageCompatibility(input, { now = Date.now(), maxWorkerAgeSeconds = 300 } = {}) {
  const data = record(input), project = record(data.project), requirements = record(project.requirements);
  const image = record(data.image), worker = record(data.worker), checks = [];
  const add = (id, status, code, message, nextStep, expected = null, actual = null) => checks.push({ id, status, code, message, expected, actual, next_step: status === 'compatible' ? null : nextStep });
  const unknown = (id, code, message, nextStep, expected, actual) => add(id, 'unknown', code, message, nextStep, expected, actual);
  const exact = (id, expected, actual, label, normalize = v => v, version = false) => {
    const accepted = list(expected), observed = text(actual);
    if (!accepted || !observed || version && (!accepted.every(v => /^[0-9][0-9A-Za-z.+_-]*$/.test(v)) || !/^[0-9][0-9A-Za-z.+_-]*$/.test(observed))) return unknown(id, 'ENVIRONMENT_DATA_MISSING', `${label}要求或实测值缺失或不是精确版本`, `提供${label}的精确允许版本与目标镜像实测值；不使用模糊版本范围`, accepted, observed);
    const matches = accepted.map(normalize).includes(normalize(observed));
    add(id, matches ? 'compatible' : 'incompatible', matches ? 'EXACT_MATCH' : 'ENVIRONMENT_MISMATCH', `${label}${matches ? '匹配' : '不匹配'}`, `选择满足${label}要求的已核验镜像，或重新审定项目要求`, accepted, observed);
  };

  if (data.schema_version !== 1) unknown('schema', 'SCHEMA_VERSION_UNSUPPORTED', '未提供受支持的镜像匹配输入版本', '使用 schema_version:1 的显式清单', 1, typeof data.schema_version === 'number' ? data.schema_version : null);
  else add('schema', 'compatible', 'SCHEMA_VERSION_SUPPORTED', '匹配输入版本受支持');
  const synthetic = [data, project, image, image.source, worker, worker.evidence].some(v => v?.synthetic === true) || (Array.isArray(data.compatibility_rules) && data.compatibility_rules.length <= 100 && data.compatibility_rules.some(v => v?.synthetic === true || v?.source?.synthetic === true));
  if (synthetic) unknown('evidence.synthetic', 'SYNTHETIC_INPUT', '合成清单仅用于演示，不能用于真实执行', '以真实冻结项目、镜像清单和新鲜节点探测替换合成输入');

  const commit = text(project.source_commit);
  if (!text(project.id) || !commit || !COMMIT.test(commit)) unknown('project.identity', 'PROJECT_NOT_FROZEN', '项目标识或固定源提交缺失', '解析项目真实 commit，并在计划中冻结项目标识和提交');
  else add('project.identity', 'compatible', 'PROJECT_FROZEN', '项目标识和源提交已提供');

  if (project.target_backend !== 'maca' || image.backend !== 'maca' || worker.backend !== 'maca') {
    const knownOther = [project.target_backend, image.backend, worker.backend].some(v => text(v) && v !== 'maca');
    add('backend', knownOther ? 'incompatible' : 'unknown', knownOther ? 'BACKEND_MISMATCH' : 'BACKEND_UNKNOWN', '项目、镜像与节点必须显式声明 MACA 目标', '提供 MACA 镜像与沐曦节点的核验信息；不将 CUDA 镜像视为可直接运行', 'maca', { project: text(project.target_backend), image: text(image.backend), worker: text(worker.backend) });
  } else add('backend', 'compatible', 'BACKEND_MATCH', '项目、镜像与节点均声明 MACA 目标');

  const digest = text(image.digest), reference = text(image.reference);
  if (!digest || !SHA256.test(digest) || !reference || !reference.endsWith('@' + digest) || !IMAGE_REF.test(reference)) {
    unknown('image.digest', 'IMAGE_NOT_PINNED', '镜像未按不可变 SHA256 引用固定', '提供 registry/repository@sha256:<64位小写十六进制> 引用及一致的 digest；可变 tag 不足以冻结环境');
  } else add('image.digest', 'compatible', 'IMAGE_PINNED', '镜像引用已固定 digest');
  const source = record(image.source);
  if (!verified(source) || source.subject_digest !== digest) unknown('image.provenance', 'IMAGE_PROVENANCE_UNVERIFIED', '镜像来源证据未核验或未绑定当前 digest', '由受信镜像清单服务核验 registry/供应方证据，返回 evidence_id 和绑定当前镜像的 subject_digest');
  else add('image.provenance', 'compatible', 'IMAGE_PROVENANCE_DECLARED', '已提供绑定镜像 digest 的核验引用');

  exact('image.os', requirements.os, image.os, '操作系统');
  exact('image.architecture', requirements.architecture, image.architecture, 'CPU 架构', arch);
  exact('node.os', [image.os].filter(Boolean), worker.os, '节点操作系统');
  exact('node.architecture', [image.architecture].filter(Boolean), worker.architecture, '节点 CPU 架构', arch);
  exact('image.maca_sdk', requirements.maca_sdk, image.maca_sdk, 'MACA SDK', v => v, true);

  const evidence = record(worker.evidence), captured = Date.parse(text(worker.captured_at) || '');
  const validClock = typeof now === 'number' && Number.isFinite(new Date(now).getTime()) && Number.isFinite(maxWorkerAgeSeconds) && maxWorkerAgeSeconds > 0 && maxWorkerAgeSeconds <= 900;
  if (!verified(evidence) || !text(worker.environment_fingerprint) || evidence.environment_fingerprint !== worker.environment_fingerprint || !Number.isFinite(captured) || !validClock || captured > now + 60_000 || now - captured > maxWorkerAgeSeconds * 1000) {
    unknown('node.evidence', 'WORKER_SNAPSHOT_UNVERIFIED_OR_STALE', '节点快照缺少核验、环境绑定或已过期', '在派发前重新探测节点环境与实际可见/空闲显存；历史快照不能代替新鲜容量', `age <= ${validClock ? maxWorkerAgeSeconds : 300}s`, Number.isFinite(captured) && validClock ? { age_seconds: Math.round((now - captured) / 1000) } : null);
  } else add('node.evidence', 'compatible', 'WORKER_SNAPSHOT_DECLARED', '节点快照在有效期内且已绑定环境指纹');

  const rules = Array.isArray(data.compatibility_rules) && data.compatibility_rules.length <= 100 ? data.compatibility_rules.map(record) : [];
  const deviceModels = Array.isArray(worker.gpus) && worker.gpus.length <= 100 ? worker.gpus.map(v => text(record(v).model)).filter(Boolean) : [];
  const matchingRules = rules.filter(rule => verified(rule.source) && rule.maca_sdk === image.maca_sdk && list(rule.driver_versions)?.includes(worker.driver_version) && rule.os === image.os && arch(rule.architecture) === arch(image.architecture) && list(rule.device_models) && (!rule.image_digest || rule.image_digest === digest));
  const modelVerdicts = new Map(deviceModels.map(model => [model, new Set(matchingRules.filter(rule => rule.device_models.includes(model)).map(rule => rule.status))]));
  const supportedModels = [...modelVerdicts].filter(([, values]) => values.size === 1 && values.has('supported')).map(([model]) => model);
  const unsupportedModels = [...modelVerdicts].filter(([, values]) => values.size === 1 && values.has('unsupported')).map(([model]) => model);
  const driver = text(worker.driver_version);
  if (!driver || !text(image.maca_sdk) || !deviceModels.length || !matchingRules.length) {
    unknown('sdk.driver', 'SDK_DRIVER_COMPATIBILITY_UNKNOWN', '没有适用于当前 SDK、驱动、平台与设备的已核验兼容规则', '提供供应方文档或独立验证记录支持的精确兼容矩阵；不比较 SDK 与驱动版本号大小猜测兼容', { maca_sdk: text(image.maca_sdk) }, { driver_version: driver });
  } else if ([...modelVerdicts.values()].some(values => values.size > 1)) {
    unknown('sdk.driver', 'COMPATIBILITY_RULE_CONFLICT', '已核验兼容规则存在冲突', '保留双方证据，由独立审查解决冲突后重新检查');
  } else if (!supportedModels.length && unsupportedModels.length === deviceModels.length) {
    add('sdk.driver', 'incompatible', 'SDK_DRIVER_UNSUPPORTED', '当前 SDK、驱动与设备组合被明确标为不支持', '选择已核验支持的 SDK/镜像或节点；不要在任务内擅自改驱动');
  } else if (!supportedModels.length) {
    unknown('sdk.driver', 'SDK_DRIVER_COMPATIBILITY_UNKNOWN', '设备没有得到已核验的支持结论', '补充该设备型号的 SDK/驱动兼容规则');
  } else add('sdk.driver', 'compatible', 'SDK_DRIVER_DECLARED_SUPPORTED', '存在精确匹配的 SDK/驱动/设备支持规则');

  if (Object.hasOwn(requirements, 'python')) exact('image.python', requirements.python, image.python, 'Python', v => v, true);
  else add('image.python', 'compatible', 'NOT_REQUIRED', '项目未声明 Python 依赖');
  for (const group of ['frameworks', 'dependencies']) {
    const wanted = record(requirements[group]), inventory = record(image[group]);
    if (Object.hasOwn(requirements, group) && (requirements[group] !== wanted || Object.keys(wanted).length > 100)) {
      unknown(`image.${group}`, 'INVALID_REQUIREMENTS', '依赖要求不是受支持的版本清单', '提供包名到精确允许版本数组的对象');
      continue;
    }
    const entries = Object.entries(wanted);
    if (!entries.length) add(`image.${group}`, 'compatible', 'NOT_REQUIRED', `项目未声明${group === 'frameworks' ? '框架' : '额外依赖'}要求`);
    for (const [name, versions] of entries) {
      if (!text(name)) { unknown(`image.${group}`, 'INVALID_PACKAGE_NAME', '依赖名为空、过长或包含控制字符', '提供受支持的包名与精确版本清单'); continue; }
      exact(`image.${group}.${name}`, versions, own(inventory, name), `${group === 'frameworks' ? '框架' : '依赖'} ${name}`, v => v, true);
    }
  }

  const adapter = record(project.adapter), adapters = Array.isArray(image.adapters) && image.adapters.length <= 100 ? image.adapters.map(record) : null;
  if (!text(adapter.id) || !text(adapter.version) || !text(adapter.scope) || !adapters) unknown('adapter', 'ADAPTER_SCOPE_UNKNOWN', '项目 adapter 或镜像支持范围缺失', '声明 adapter 的精确 ID、版本、scope 以及镜像支持的 project_ids/scopes');
  else {
    const identities = adapters.filter(v => v.id === adapter.id && v.version === adapter.version);
    const candidates = identities.filter(v => list(v.project_ids)?.includes(project.id) && list(v.scopes)?.includes(adapter.scope));
    if (candidates.length) add('adapter', 'compatible', 'ADAPTER_SCOPE_MATCH', '镜像支持当前项目的指定 adapter 与任务范围');
    else if (identities.some(v => !list(v.project_ids) || !list(v.scopes))) unknown('adapter', 'ADAPTER_SCOPE_UNKNOWN', 'adapter 存在，但项目或任务范围清单缺失', '补全已核验的 adapter 项目与 scope 范围');
    else add('adapter', 'incompatible', 'ADAPTER_SCOPE_UNSUPPORTED', '镜像不支持当前项目、adapter 版本或任务范围', '选择匹配的镜像或将任务降为仅分析；不要把任意仓库视为可执行');
  }

  const minMemory = requirements.minimum_visible_memory_gib, count = requirements.minimum_gpu_count;
  const models = list(requirements.device_models), gpus = Array.isArray(worker.gpus) && worker.gpus.length <= 100 ? worker.gpus.map(record) : [];
  const eligible = [], uncertain = [];
  if (!finite(minMemory) || minMemory <= 0 || !Number.isInteger(count) || count < 1 || count > 64 || !models) {
    unknown('resources.gpu', 'GPU_REQUIREMENTS_UNKNOWN', '项目缺少明确的设备型号、GPU 数量或每卡显存需求', '提供每卡实际可见显存需求与 GPU 数量，不能以物理显存或多卡显存总和代替');
  } else {
    const ids = new Set();
    let duplicateIds = false;
    for (const gpu of gpus) {
      if (!text(gpu.id) || ids.has(gpu.id)) { duplicateIds = true; continue; }
      ids.add(gpu.id);
      if (text(gpu.model) && !models.includes(gpu.model) || gpu.backend && gpu.backend !== 'maca' || unsupportedModels.includes(gpu.model)) continue;
      const visible = gpu.visible_quota_gib, available = gpu.available_gib;
      if (!text(gpu.model) || gpu.backend !== 'maca' || !finite(visible) || !finite(available) || available > visible || !supportedModels.includes(gpu.model)) { uncertain.push(gpu.id); continue; }
      if (visible >= minMemory && available >= minMemory) eligible.push(gpu.id);
    }
    if (duplicateIds) unknown('resources.gpu', 'GPU_IDENTITY_INVALID', '设备身份缺失或重复，无法确认独立 GPU 数量', '重新探测具有唯一 ID 的设备和切片容量');
    else if (eligible.length >= count) add('resources.gpu', 'compatible', 'VISIBLE_CAPACITY_SUFFICIENT', '设备型号与每卡可见/空闲容量满足需求', null, { count, per_gpu_gib: minMemory }, { eligible_device_ids: eligible });
    else if (eligible.length + uncertain.length >= count || !gpus.length) unknown('resources.gpu', 'VISIBLE_CAPACITY_UNKNOWN', '设备或实际可见/空闲显存数据不足', '重新探测实际容器切片和可分配空闲显存；不得退回物理 total_gib', { count, per_gpu_gib: minMemory }, { eligible_device_ids: eligible, unknown_device_ids: uncertain });
    else add('resources.gpu', 'incompatible', 'VISIBLE_CAPACITY_INSUFFICIENT', '兼容设备数量或每卡可见/空闲显存不足', '使用符合需求的已有切片或重新冻结资源计划；不要自动购买/扩容', { count, per_gpu_gib: minMemory }, { eligible_device_ids: eligible });
  }

  add('baseline', 'compatible', project.baseline_required === true ? 'BASELINE_SEPARATE_ENVIRONMENT' : 'CUDA_BASELINE_NOT_REQUIRED', project.baseline_required === true ? 'CUDA baseline 需要单独核验环境，不要求 MACA 目标镜像拥有 NVIDIA GPU' : 'MACA 目标匹配不要求 CUDA baseline 或 NVIDIA GPU');
  const status = checks.some(v => v.status === 'incompatible') ? 'incompatible' : checks.some(v => v.status === 'unknown') ? 'unknown' : 'compatible';
  return {
    schema_version: 1, status, execution_allowed: status === 'compatible' && !synthetic,
    dispatch_authorized: false, runtime_probe_required: true, evidence_scope: 'supplied_metadata_only',
    synthetic, checked_at: validClock ? new Date(now).toISOString() : null,
    image_digest: digest && SHA256.test(digest) ? digest : null,
    project_id: text(project.id), source_commit: commit && COMMIT.test(commit) ? commit : null,
    checks, blockers: checks.filter(v => v.status !== 'compatible').map(({ id, status, code, message, next_step }) => ({ id, status, code, message, next_step })),
    eligible_device_ids: eligible, summary: status === 'compatible' ? '所提供清单匹配；仍需真实运行时探针与正常派发门禁' : status === 'incompatible' ? '存在明确不匹配项，禁止按当前清单执行' : '关键信息或证据不足，补齐前禁止执行'
  };
}
