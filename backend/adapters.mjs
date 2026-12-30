export class AdapterError extends Error {
  constructor(status, code, message, details = {}) { super(message); Object.assign(this, { status, code, details }); }
}

export function validateTarget(value) {
  if (!value) return '';
  let url;
  try { url = new URL(value); } catch { throw new AdapterError(422, 'INVALID_TARGET', '请输入有效的控制面地址'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new AdapterError(422, 'INVALID_TARGET', '控制面地址只允许 HTTP(S)，不能携带凭据、查询或片段');
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new AdapterError(422, 'TLS_REQUIRED', '远程控制面必须使用 HTTPS；HTTP 仅用于本机 SSH 隧道');
  return url.toString().replace(/\/$/, '');
}

const list = items => ({ items: Array.isArray(items) ? items : [], next_cursor: null });
const capability = (status, reason) => ({ status, reason });
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = value => typeof value === 'string' ? value : null;
const finite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const strings = value => Array.isArray(value) ? value.filter(v => typeof v === 'string') : typeof value === 'string' ? [value] : [];
const records = (raw, keys) => Array.isArray(raw) ? raw : keys.map(k => raw?.[k]).find(Array.isArray) || [];
function legacyEnvironment(rawState) {
  const state = object(rawState), env = object(state.environment), packages = object(env.packages);
  if (!Object.keys(env).length) return null;
  const capturedAt = text(env.captured_at);
  const nonnegative = value => finite(value) !== null && value >= 0 ? value : null;
  return {
    source: '/api/state.environment', captured_at: capturedAt && Number.isFinite(Date.parse(capturedAt)) ? new Date(capturedAt).toISOString() : null,
    model: text(state.model), executor: text(state.executor), agent_status: text(state.agent_status),
    os: text(env.os), python: text(env.python), maca: text(env.maca), driver: text(env.driver), fingerprint: text(env.fingerprint),
    codex_installed: typeof env.codex_installed === 'boolean' ? env.codex_installed : null,
    is_metax: typeof env.is_metax === 'boolean' ? env.is_metax : null,
    packages: { torch: text(packages.torch), triton: text(packages.triton) },
    devices: (Array.isArray(env.devices) ? env.devices : []).map(object).map(device => ({
      index: Number.isInteger(device.index) && device.index >= 0 ? device.index : null,
      name: text(device.name), memory_gib: nonnegative(device.memory_gib),
      capability: Array.isArray(device.capability) && device.capability.length === 2 && device.capability.every(v => Number.isInteger(v) && v >= 0) ? device.capability : null
    }))
  };
}
function legacyProject(p, index) {
  const screening = object(p.screening), resources = object(p.resources);
  const repository = object(p.repository);
  const repositoryUrl = text(p.repository_url) || text(p.repo_url) || text(p.url) || text(repository.url) || (/^https?:\/\//.test(p.repository || '') ? p.repository : null);
  const observedAt = p.source_observed_at || p.observed_at || p.updated_at || null;
  return { ...p, id: String(p.id ?? p.candidate_id ?? repositoryUrl ?? 'legacy-' + index),
    name: text(p.name) || text(p.title) || text(repository.name) || text(p.repository) || '旧原型候选',
    repository_url: repositoryUrl, resolved_commit: text(p.resolved_commit) || text(p.commit),
    provider: text(p.provider) || text(p.source) || 'legacy', category: text(p.category) || text(screening.category) || strings(screening.categories)[0] || '旧原型候选',
    license: text(p.license) || text(object(p.license).spdx_id), score: finite(p.score) ?? finite(screening.score),
    score_reasons: strings(p.score_reasons).length ? strings(p.score_reasons) : strings(screening.reasons),
    source_observed_at: observedAt, source_status: 'partial',
    provenance: Array.isArray(p.provenance) ? p.provenance : [{ kind: 'source_reported', source: 'legacy_api', source_url: repositoryUrl, observed_at: observedAt }],
    resource_hints: Object.keys(object(p.resource_hints)).length ? p.resource_hints : resources,
    knowledge_refs: strings(p.knowledge_refs).length ? strings(p.knowledge_refs) : records(p, ['knowledge']).map(k => k.id || k.path).filter(Boolean),
    execution_support: 'plan_only', legacy_payload: true, demo: false };
}
const runStatuses = new Set(['queued','provisioning','preparing','building','smoke_testing','validating','benchmarking','completed','waiting_decision','retry_wait','failed','cancelling','cancelled']);
function legacyRun(raw) {
  const r = object(raw.run || raw);
  const status = runStatuses.has(r.status) ? r.status : r.status === 'running' ? (runStatuses.has(r.stage) ? r.stage : 'preparing') : r.status;
  return { ...r, id: String(r.id), project_id: r.project_id || r.candidate_id || null, legacy_status: r.status,
    status: status || 'legacy_unknown', legacy: true, demo: false, result: r.result || null,
    logs: r.logs || (Array.isArray(raw.events) ? raw.events.map(e => ({ at: e.at, stage: e.stage, level: e.level, message: e.message, sequence: e.seq })) : []),
    evidence_source: 'legacy_report_not_revalidated' };
}
export class V1ControlPlaneAdapter {
  constructor(target, { fetchImpl = fetch } = {}) { this.target = validateTarget(target); this.fetchImpl = fetchImpl; }
  async request({ method = 'GET', path, query = new URLSearchParams(), body, idempotencyKey }) {
    if (!this.target) throw new AdapterError(503, 'CONTROL_PLANE_UNCONFIGURED', '请先配置控制面地址');
    const url = `${this.target}${path}${query.size ? '?' + query.toString() : ''}`;
    let response;
    try { response = await this.fetchImpl(url, { method, redirect: 'error', headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(12000) }); }
    catch { throw new AdapterError(503, 'CONTROL_PLANE_UNREACHABLE', '控制面无法连接；远程任务状态保持不变'); }
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) throw new AdapterError(502, 'UPSTREAM_PROTOCOL_ERROR', '上游未返回 JSON；不能把网页响应视为 API 成功');
    let payload;
    try { payload = await response.json(); } catch { throw new AdapterError(502, 'UPSTREAM_PROTOCOL_ERROR', '上游 JSON 无法解析'); }
    if (!response.ok) throw new AdapterError(response.status, payload.error?.code || 'UPSTREAM_ERROR', payload.error?.message || '控制面请求失败', payload.error?.details);
    return { status: response.status, body: payload };
  }
}

export class LegacyControlPlaneAdapter extends V1ControlPlaneAdapter {
  async request(input) {
    const { method = 'GET', path } = input;
    const read = async legacyPath => (await super.request({ ...input, method: 'GET', path: legacyPath, body: undefined })).body;
    if (path === '/api/v1/capabilities' && method === 'GET') return { status: 200, body: { contract_version: 'legacy-mxpilot', mode: 'legacy', event_transport: 'polling', model_executor: 'gpt-6.1', capabilities: Object.fromEntries(['discovery', 'knowledge', 'models', 'run_read', 'legacy_scan'].map(k => [k, capability(this.target ? 'supported' : 'unconfigured', '旧单机接口显式适配')]).concat(['ssh', 'cloud_power', 'lease_worker', 'artifact_upload', 'gitlink_create', 'gitlink_push', 'gitlink_pr', 'estimates', 'plans', 'batches', 'decisions', 'threads', 'publishing', 'sse'].map(k => [k, capability('unavailable', '旧原型没有该能力')])) ) } };
    if (method === 'POST' && path === '/api/v1/discovery/scans') {
      const result = await super.request({ ...input, path: '/api/discovery/scan' });
      return { status: result.status, body: { legacy: true, upstream: result.body, message: '旧接口已接受扫描；请通过列表轮询结果，无 v1 operation / SSE 语义' } };
    }
    if (method !== 'GET') throw new AdapterError(503, 'LEGACY_CAPABILITY_UNAVAILABLE', '旧原型不支持该 v1 写入语义；不会伪造幂等、授权或发布');
    if (path === '/api/v1/projects') {
      const raw = await read('/api/discovery');
      const items = records(raw, ['items', 'candidates', 'projects', 'results']);
      return { status: 200, body: list(items.map(legacyProject)) };
    }
    if (path === '/api/v1/runs') {
      const raw = await read('/api/state');
      return { status: 200, body: list(records(raw, ['runs', 'items']).map(legacyRun)) };
    }
    if (/^\/api\/v1\/runs\/[^/]+$/.test(path)) return { status: 200, body: legacyRun(await read(path.replace('/api/v1/', '/api/'))) };
    // The actual legacy endpoint exports a ZIP, not a v1 manifest collection.
    if (/^\/api\/v1\/runs\/[^/]+\/artifacts$/.test(path)) return { status: 200, body: { ...list([]), unavailable: true, legacy: true, reason: '旧接口返回 ZIP 导出，不提供 v1 artifact manifest、digest 或下载 ticket' } };
    if (path === '/api/v1/models') { const raw = await read('/api/assets'); return { status: 200, body: list(records(raw, ['items', 'assets', 'models']).map(a => ({ ...a, id: String(a.id ?? a.asset_id ?? a.name), name: a.name || a.model_id || a.id, revision: a.revision || null, sha256: a.sha256 || a.hash || null, legacy: true, demo: false }))) }; }
    if (path === '/api/v1/knowledge/search') {
      const raw = await read('/api/knowledge/search');
      return { status: 200, body: { ...raw, items: records(raw, ['items', 'results']).map(k => ({ ...k, excerpt: k.excerpt || k.snippet || '', version: k.version || k.commit || raw.snapshot?.commit || null, source: k.source || k.url || raw.snapshot?.repository || null })), legacy: true } };
    }
    if (path === '/api/v1/health') {
      const [healthResult, stateResult] = await Promise.allSettled([read('/api/health'), read('/api/state')]);
      if (healthResult.status === 'rejected') throw healthResult.reason;
      const health = object(healthResult.value);
      return { status: 200, body: { ok: typeof health.ok === 'boolean' ? health.ok : null, status: text(health.status), service: text(health.service), version: text(health.version), legacy: true,
        legacy_environment: stateResult.status === 'fulfilled' ? legacyEnvironment(stateResult.value) : null,
        ...(stateResult.status === 'rejected' ? { legacy_environment_error: { code: 'LEGACY_ENVIRONMENT_UNAVAILABLE', message: '旧接口环境快照暂时无法读取' } } : {}) } };
    }
    if (['/api/v1/workers', '/api/v1/instances', '/api/v1/batches', '/api/v1/decisions', '/api/v1/threads', '/api/v1/publications', '/api/v1/publish-targets', '/api/v1/resource-offers', '/api/v1/connectors', '/api/v1/discovery/scans'].includes(path)) return { status: 200, body: { ...list([]), unavailable: true, reason: '旧接口不提供此集合' } };
    throw new AdapterError(503, 'LEGACY_CAPABILITY_UNAVAILABLE', '该 v1 能力尚未在旧原型实现');
  }
}
