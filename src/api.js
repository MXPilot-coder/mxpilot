export class ApiError extends Error {
  constructor(status, error) { super(error?.message || `请求失败 (${status})`); Object.assign(this, { status, code: error?.code || 'REQUEST_FAILED', retryable: error?.retryable || false, details: error?.details || {}, request_id: error?.request_id }); }
}

// Older running Bridges already serve public audit files, so archives can be read without restarting them.
export async function loadDiscoveryArchive(api, { fetchImpl = fetch } = {}) {
  try { return await api.localGet('/discovery/archive'); }
  catch (error) { if (error.status !== 404 || error.code !== 'LOCAL_ROUTE_NOT_FOUND') throw error; }
  const invalid = () => new ApiError(503, { code: 'DISCOVERY_ARCHIVE_INVALID', message: '本地检索档案暂不可读；原记录与备份仍保留。' });
  let response, value;
  try {
    response = await fetchImpl('/docs/discovery-archive.snapshot.json', { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw invalid();
    value = await response.json();
    if (value?.schema_version !== 1 || value.available !== true || value.read_only !== true || value.execution_authorized !== false || value.demo !== false || !Array.isArray(value.items) || value.candidate_count !== value.items.length || new Set(value.items.map(item => item.id)).size !== value.items.length) throw invalid();
    const { content_sha256: contentHash, ...payload } = value;
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
    const digest = 'sha256:' + Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
    if (contentHash !== digest) throw invalid();
    return value;
  } catch { throw invalid(); }
}
export class ConsoleApi {
  async init() {
    const res = await fetch('/local/v1/session', {credentials:'same-origin',cache:'no-store'});
    const data = await res.json(); if (!res.ok) throw new ApiError(res.status,data.error);
    this.session=data; this.csrf=data.csrf_token;
    this.requiresRealConnection=!['legacy','v1'].includes(data.settings?.mode);
    this.settings=this.requiresRealConnection?{...data.settings,mode:'legacy',target_url:''}:data.settings;
    this.mode=this.settings.mode;
    return this;
  }
  async request(method, path, body, options = {}) {
    const write = !['GET', 'HEAD'].includes(method);
    if (path.startsWith('/api/v1') && this.requiresRealConnection) throw new ApiError(503,{code:'REAL_CONNECTION_REQUIRED',message:'请配置真实远程服务；模拟数据已停用。'});
    if (path === '/local/v1/demo/actions' || (write && ['/local/v1/settings','/local/v1/config'].includes(path) && body?.mode === 'mock')) throw new ApiError(409,{code:'MOCK_DISABLED',message:'控制台仅使用真实接入。'});
    const headers = { Accept: 'application/json', ...(write ? { 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrf, 'Idempotency-Key': options.idempotencyKey || crypto.randomUUID() } : {}) };
    let response;
    try { response = await fetch(path, { method, headers, credentials: 'same-origin', cache: 'no-store', ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); }
    catch { throw new ApiError(0, { code: 'BRIDGE_OFFLINE', message: '本机连接服务不可达；远程任务不会因此归零', retryable: true }); }
    let value; try { value = await response.json(); } catch { throw new ApiError(response.status, { code: 'INVALID_RESPONSE', message: '接口没有返回有效 JSON' }); }
    if (!response.ok) throw new ApiError(response.status, value.error);
    const rows=Array.isArray(value)?value:Array.isArray(value?.items)?value.items:Array.isArray(value?.results)?value.results:[];
    if (path.startsWith('/api/v1') && (value?.demo === true || value?.mode === 'mock' || rows.some(item => item?.demo === true))) throw new ApiError(503,{code:'MOCK_RESPONSE_REJECTED',message:'远程响应含模拟数据，已阻止展示；请检查真实连接配置。'});
    return value;
  }
  url(path, params) { const full = path.startsWith('/api/v1') ? path : '/api/v1' + (path.startsWith('/') ? path : '/' + path); const query = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null)); return full + (query.size ? '?' + query : ''); }
  get(path, params) { return this.request('GET', this.url(path, params)); }
  post(path, body = {}, options) { return this.request('POST', this.url(path), body, options); }
  put(path, body = {}, options) { return this.request('PUT', this.url(path), body, options); }
  localGet(path, params) { const query = new URLSearchParams(params || {}); return this.request('GET', '/local/v1' + (path.startsWith('/') ? path : '/' + path) + (query.size ? '?' + query : '')); }
  localPost(path, body = {}, options) { return this.request('POST', '/local/v1' + (path.startsWith('/') ? path : '/' + path), body, options); }
  connectEvents(onEvent, onStatus = () => {}) {
    onStatus({status:'polling',mode:this.mode,message:'真实控制面使用主动刷新；未连接时保留来源明确的历史记录。'});
    return () => {};
  }
}
export class V1ConsoleApi extends ConsoleApi {}
export class LegacyMxPilotAdapter extends ConsoleApi {}
export async function createConsoleApi() { const api = await new ConsoleApi().init(); Object.setPrototypeOf(api, ({v1:V1ConsoleApi,legacy:LegacyMxPilotAdapter}[api.mode] || ConsoleApi).prototype); return api; }
