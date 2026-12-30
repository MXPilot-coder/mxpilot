const endpoints = { v1: '/api/v1/capabilities', legacy: '/api/health' };
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);

async function checkEndpoint(target, mode, fetchImpl) {
  const endpoint = endpoints[mode];
  try {
    const response = await fetchImpl(target + endpoint, {
      method: 'GET', redirect: 'error', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(3500)
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { mode, endpoint, failure: 'http', http_status: response.status };
    }
    if (!response.headers.get('content-type')?.includes('application/json')) {
      await response.body?.cancel().catch(() => {});
      return { mode, endpoint, failure: 'protocol', http_status: response.status };
    }
    const payload = await response.json().catch(() => null);
    const real = isRecord(payload) && payload.demo !== true && payload.mode !== 'mock' && payload.mode !== 'legacy';
    const discovery = payload?.capabilities?.discovery ?? payload?.discovery;
    const matches = mode === 'legacy'
      ? isRecord(payload) && payload.demo !== true && payload.mode !== 'mock' && payload.ok === true
      : real && payload.contract_version === 'console-api-v1-draft' && isRecord(discovery) && typeof discovery.status === 'string';
    return { mode, endpoint, failure: matches ? null : 'protocol', http_status: response.status };
  } catch (error) {
    const failure = error.name === 'TimeoutError' ? 'timeout' : error.cause?.code === 'ECONNREFUSED' ? 'refused' : 'network';
    return { mode, endpoint, failure };
  }
}

export async function checkControlPlaneApi(target, { mode, label, fetchImpl = fetch } = {}) {
  const preferred = Object.hasOwn(endpoints, mode) ? mode : null;
  if (!target) return { status: 'unconfigured', mode: preferred, endpoint: null, checked_at: null, message: '请选择可用的控制面地址。' };
  const checks = await Promise.all((preferred ? [preferred] : ['v1', 'legacy']).map(kind => checkEndpoint(target, kind, fetchImpl)));
  const checkedAt = new Date().toISOString();
  const match = checks.find(check => !check.failure);
  if (match) return { status: 'ready', mode: match.mode, endpoint: match.endpoint, checked_at: checkedAt, message: `${match.endpoint} 已通过 ${match.mode === 'v1' ? 'V1' : 'Legacy'} 检查。` };

  const address = label || target;
  const checkedPaths = checks.map(check => check.endpoint).join('、');
  const auth = checks.find(check => [401, 403].includes(check.http_status));
  const http = checks.filter(check => check.http_status).map(check => `${check.endpoint} 返回 HTTP ${check.http_status}`).join('，');
  let message;
  if (auth) message = `${address} 的 ${auth.endpoint} 需要 API 认证（HTTP ${auth.http_status}）。`;
  else if (checks.some(check => check.failure === 'protocol')) message = `${address} 已响应，但 ${checkedPaths} 返回的内容不符合控制面协议。`;
  else if (http) message = `${address} 的 ${http}。请核对服务、端口和协议。`;
  else if (checks.some(check => check.failure === 'timeout')) message = `${address} 的 API 检查超时。请检查服务是否已启动。`;
  else if (checks.every(check => check.failure === 'refused')) message = `${address} 拒绝连接。请检查该地址是否有 API 服务或转发端口在监听。`;
  else message = `${address} 无法建立 API 连接。请检查转发和服务监听端口。`;
  return { status: 'unreachable', mode: preferred, endpoint: preferred ? endpoints[preferred] : null, checked_at: checkedAt, message };
}
