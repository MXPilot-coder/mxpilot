import {h,badge,button,panelHead,when} from './ui.js';

const resultStyle = status => status === 'compatible' ? 'ready' : status === 'incompatible' ? 'failed' : 'pending';
const resultLabel = status => ({compatible:'元数据匹配',incompatible:'不匹配',unknown:'信息不足'})[status] || '信息不足';
const valueText = value => (value === null || value === undefined ? '未提供' : typeof value === 'object' ? JSON.stringify(value) : String(value)).slice(0, 500);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = value => typeof value === 'string' && value.length<=500 && !/[\r\n\0]/.test(value) ? value : '';
const nullableNumber = value => value === '' || value === null || value === undefined ? null : Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const allowed = value => Array.isArray(value) ? value.filter(v => Boolean(text(v))).slice(0,100) : [];
const versionMap = value => Object.fromEntries(Object.entries(record(value)).slice(0,100).filter(([name])=>Boolean(text(name))).map(([name,versions])=>[name,allowed(versions)]));

/** Build an editable draft from the selected identities; historical readiness is never a target inventory. */
export function createImagePreflightDraft(project = {}, connection = {}) {
  const p=record(project), node=record(connection), observation=record(node.observation), requirements=record(p.requirements), adapter=record(p.adapter);
  const hasObservation=Boolean(text(observation.observed_at));
  return {
    schema_version:1,
    ...(p.demo===true?{synthetic:true}:{}),
    project:{id:text(p.id)||null,source_commit:text(p.resolved_commit||p.source_commit)||null,target_backend:'maca',adapter:{id:text(adapter.id)||null,version:text(adapter.version)||null,scope:text(adapter.scope)||null},requirements:{os:allowed(requirements.os),architecture:allowed(requirements.architecture),maca_sdk:allowed(requirements.maca_sdk),...(Object.hasOwn(requirements,'python')?{python:allowed(requirements.python)}:{}),frameworks:versionMap(requirements.frameworks),dependencies:versionMap(requirements.dependencies),device_models:allowed(requirements.device_models),minimum_visible_memory_gib:nullableNumber(requirements.minimum_visible_memory_gib),minimum_gpu_count:nullableNumber(requirements.minimum_gpu_count)}},
    image:{reference:null,digest:null,backend:null,source:{verified:false,evidence_id:null,subject_digest:null},os:null,architecture:null,maca_sdk:null,frameworks:{},dependencies:{},adapters:[]},
    worker:{connection_id:text(node.id)||null,backend:null,os:null,architecture:null,driver_version:hasObservation?text(observation.driver_version)||null:null,captured_at:hasObservation?observation.observed_at:null,environment_fingerprint:null,evidence:{verified:false,evidence_id:null,environment_fingerprint:null},gpus:hasObservation&&text(observation.gpu_name)?[{id:null,model:observation.gpu_name,backend:null,visible_quota_gib:null,available_gib:null}]:[]},
    compatibility_rules:[]
  };
}

export function applyImagePreflightFields(input, values) {
  const draft=structuredClone(input), value=name=>text(values[name]).trim(), one=name=>value(name)?[value(name)]:[];
  draft.project.source_commit=value('source_commit')||null;
  draft.project.requirements.minimum_visible_memory_gib=nullableNumber(value('minimum_memory'));
  draft.project.requirements.minimum_gpu_count=nullableNumber(value('gpu_count'));
  draft.project.requirements.maca_sdk=one('required_sdk');
  draft.project.requirements.os=one('required_os');
  draft.project.requirements.architecture=one('required_architecture');
  draft.image.reference=value('image_reference')||null;
  draft.image.digest=draft.image.reference?.match(/@(sha256:[a-f0-9]{64})$/)?.[1]||null;
  draft.image.backend=value('image_backend')||null;
  draft.image.os=value('image_os')||null;
  draft.image.architecture=value('image_architecture')||null;
  draft.image.maca_sdk=value('image_sdk')||null;
  // Editing a candidate reference never establishes provenance or a compatibility matrix.
  draft.image.source={verified:false,evidence_id:null,subject_digest:null};
  return draft;
}

export function renderImagePreflightForm({projects=[],connections=[],projectId='',connectionId='',draft}) {
  const field=(label,name,value='',placeholder='',type='text')=>`<label class="field"><span>${h(label)}</span><input name="${h(name)}" type="${h(type)}" value="${h(value??'')}" placeholder="${h(placeholder)}" ${type==='number'?'min="0" step="any"':''}></label>`;
  const select=(label,name,options)=>`<label class="field"><span>${h(label)}</span><select name="${h(name)}">${options}</select></label>`;
  const option=(id,label,selected)=>`<option value="${h(id)}" ${selected?'selected':''}>${h(label)}</option>`;
  const p=record(draft.project), requirements=record(p.requirements), image=record(draft.image);
  return `<div class="form-grid">${select('迁移项目','preflight_project',option('','请选择项目',!projectId)+projects.map(v=>option(v.id,v.name||v.id,v.id===projectId)).join(''))}${select('目标 SSH 节点','preflight_connection',option('','请选择目标节点',!connectionId)+connections.filter(v=>v.transport==='ssh').map(v=>option(v.id,v.label||`${v.username||''}@${v.host}:${v.port}`,v.id===connectionId)).join(''))}</div><div id="image-check-node-note"></div>${field('候选镜像固定引用','image_reference',image.reference,'registry/repository@sha256:…')}<p class="form-note">先选择项目和节点即可检查资料缺口。镜像 digest、项目依赖或容器可见容量缺失会显示“信息不足”，表示尚不能判定兼容。</p><details class="row-details"><summary>填写项目要求与镜像清单摘要</summary><div class="form-grid">${field('固定源 commit','source_commit',p.source_commit,'项目未解析提交时留空')}${field('每卡所需可见显存（GiB）','minimum_memory',requirements.minimum_visible_memory_gib,'由项目预估确定','number')}${field('GPU 数量要求','gpu_count',requirements.minimum_gpu_count,'未确定时留空','number')}${field('项目允许 MACA SDK 精确版本','required_sdk',allowed(requirements.maca_sdk)[0],'例如 3.3.0.15')}${field('项目目标 OS','required_os',allowed(requirements.os)[0],'例如 linux')}${field('项目目标 CPU 架构','required_architecture',allowed(requirements.architecture)[0],'例如 amd64')}${select('镜像声明的目标后端','image_backend',option('','尚未提供',!image.backend)+option('maca','MACA',image.backend==='maca')+option('cuda','CUDA',image.backend==='cuda'))}${field('镜像清单中的 MACA SDK','image_sdk',image.maca_sdk,'从镜像清单读取')}${field('镜像清单中的 OS','image_os',image.os,'例如 linux')}${field('镜像清单中的 CPU 架构','image_architecture',image.architecture,'例如 amd64')}</div><p class="form-note">项目要求与镜像实测值分别填写。宿主安装的 SDK 不能自动当作镜像 SDK，物理板卡显存不能替代容器配额。</p></details><details class="row-details"><summary>高级：导入完整元数据 JSON</summary><label class="switch-row"><span><strong>使用下面的完整清单预检</strong><small>勾选后使用 JSON；上面的摘要字段不会覆盖它。</small></span><input type="checkbox" name="use_image_json"></label><label class="field"><span>完整项目、镜像与 Worker 清单</span><textarea name="image_metadata" id="image-check-input" rows="12" maxlength="65536" spellcheck="false">${h(JSON.stringify(draft,null,2))}</textarea></label><p class="form-note">当前只预填选中项目与节点的已知值，不自动把任何证据标成已核验。完整格式见 <a href="/docs/image-compatibility.example.json" target="_blank" rel="noopener">JSON 格式示例（合成、不可执行）</a>。</p></details><div id="image-check-output"></div>`;
}

export function renderPreflightNodeNote(connection, {now=Date.now()}={}) {
  if(!connection)return '<p class="modal-note">尚未选择目标节点。预检不会自动采用历史 16 GiB 环境快照。</p>';
  const observation=record(connection.observation),captured=Date.parse(observation.observed_at),fresh=Number.isFinite(captured)&&captured<=now+60_000&&now-captured<=300_000;
  if(!Number.isFinite(captured))return '<p class="modal-note">此节点尚无环境观测。请在算力页完成连接与探测，再重新打开预检；节点未知状态会保留。</p>';
  const physical=typeof observation.memory_total_mib==='number'&&Number.isFinite(observation.memory_total_mib)?`${(observation.memory_total_mib/1024).toFixed(2)} GiB 物理显存`:'物理显存未提供';
  return `<p class="modal-note">选中节点观测：${h(observation.gpu_name||'设备未知')} · ${h(physical)} · MACA ${h(observation.maca_version||'未知')}。${fresh?'采样在 5 分钟内':'采样已过期，仅供参考'}（${h(new Date(captured).toISOString())}）。这不是容器可见／空闲容量，也不证明镜像身份。</p>`;
}

export function renderImageCheck(result) {
  if (!result) return '';
  const checks = Array.isArray(result.checks) ? result.checks : [], blockers=checks.filter(v=>v.status!=='compatible'),passed=checks.filter(v=>v.status==='compatible');
  const rows=values=>values.map(check=>`<article><div><code>${h(check.code || check.id)}</code>${badge(resultStyle(check.status),resultLabel(check.status))}</div><p>${h(check.message)}</p><small>期望：${h(valueText(check.expected))} · 实际：${h(valueText(check.actual))}</small>${check.next_step?`<p class="runtime-next">下一步：${h(check.next_step)}</p>`:''}</article>`).join('');
  return `<div class="image-check-result" role="status"><div class="runtime-check-title">${badge(resultStyle(result.status),resultLabel(result.status))}${result.synthetic?badge('pending','合成示例 · 禁止执行'):''}<strong>${h(result.summary || '请查看逐项检查。')}</strong></div><p class="form-note">预检已完成：${blockers.length} 项待处理，${passed.length} 项元数据检查通过。仅核对提供的元数据；本结果不授予派发权限。</p>${blockers.length?`<div class="runtime-check-list">${rows(blockers)}</div>`:''}<details class="row-details"><summary>已通过的元数据检查 · ${passed.length} 项</summary><div class="runtime-check-list">${rows(passed)}</div></details></div>`;
}

export function renderRuntimeTools(readiness, result, error, {compact=false}={}) {
  if(compact){
    const lastResult=result?`<div class="runtime-last-result">最近预检：${badge(resultStyle(result.status),resultLabel(result.status))}${result.synthetic?'<span>合成示例</span>':''}</div>`:'';
    return `<section class="panel runtime-tools">${panelHead('镜像与环境','选择项目和节点，查看运行环境还缺哪些资料。',button('镜像预检','image-preflight','','secondary','shield'))}${lastResult}</section>`;
  }
  const heartbeatPolicy = readiness?.heartbeat, environment = readiness?.environment;
  const heartbeat = error ? '状态未知' : !readiness ? '待读取' : heartbeatPolicy?.remote_watchdog === 'not_connected' ? '待接入' : '状态未知';
  const image = environment?.image?.digest ? '历史清单含镜像摘要' : '镜像身份仍待平台核实';
  return `<section class="panel runtime-tools">${panelHead('执行保障','远程开发与镜像环境',button('镜像预检','image-preflight','','secondary','shield'))}<div class="runtime-facts"><div><span>远程开发心跳</span><strong>${h(heartbeat)}</strong><small>仅开发任务期间启用 · 每 15 分钟检查</small></div><div><span>镜像预检</span><strong>选择项目与目标节点</strong><small>${h(image)} · 缺项会给出补齐步骤</small></div></div>${error?`<p class="form-note" role="status">执行保障数据读取失败：${h(error)}</p>`:''}<details class="disclosure runtime-details"><summary>运行与历史探测详情</summary><div class="disclosure-body"><p>本地巡检已停用。远端监督服务尚未部署，Agent 存活与任务进度仍未知。</p><p>远程任务开始时启用监督，完成、失败或取消后停止；等待用户决定时保存检查点，不自动重启。15 分钟检查与 Worker 短心跳分开，均不能替代写入租约续期。</p>${environment?`<p>历史环境参考（不自动作为当前目标）：${h(environment.captured_at?when(environment.captured_at):'采样时间未知')} · MACA ${h(environment.maca_version||'未知')} · Python ${h(environment.python || '未知')} · 驱动 ${h(environment.driver_version || '未知')}</p><p>Torch ${h(environment.packages?.torch || '未知')} · Triton ${h(environment.packages?.triton || '未知')}</p><p>历史镜像记录：<code>${h(environment.image?.reference || environment.image?.digest || '未记录完整镜像摘要')}</code></p>`:''}<p><a href="/docs/CODEX_HEARTBEAT.md" target="_blank" rel="noopener">心跳与恢复约定</a></p></div></details>${result?`<div class="runtime-last-result">最近预检：${badge(resultStyle(result.status),resultLabel(result.status))}${result.synthetic?'<span>合成示例</span>':''}</div>`:''}</section>`;
}
