import { AdapterError } from './adapters.mjs';

export const GITLINK_ORIGIN = 'https://www.gitlink.org.cn';
const segment = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(value) || /^\./.test(value)) throw new AdapterError(422, 'GITLINK_NAME_INVALID', 'Gitlink 账号或仓库名无效');
  return encodeURIComponent(value);
};

// Gitlink's official /docs/api and forgeplus sources define these routes.
// HTTP 200 can contain a business error, or an anonymous user; validate both.
export class GitlinkAdapter {
  constructor({ token, fetchImpl = fetch } = {}) { this.token = token; this.fetch = fetchImpl; }
  async request(method, apiPath, body) {
    if (typeof this.token !== 'string' || !this.token) throw new AdapterError(503, 'GITLINK_CREDENTIAL_REQUIRED', '请绑定 Gitlink 发布令牌');
    let response, data;
    try {
      response = await this.fetch(GITLINK_ORIGIN + apiPath, { method, redirect: 'error', headers: { Accept: 'application/json', Authorization: `Bearer ${this.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
      if (!(response.headers.get('content-type') || '').includes('application/json')) throw new Error('invalid type');
      data = await response.json();
    } catch { throw new AdapterError(503, 'GITLINK_UNREACHABLE', 'Gitlink 请求失败、超时或返回非 JSON；未发送凭据到重定向地址'); }
    const businessCode = typeof data?.status === 'number' ? data.status : null;
    if (!response.ok || (businessCode !== null && (businessCode < 0 || businessCode >= 400))) {
      const code = !response.ok ? response.status : businessCode;
      const status = code === 404 ? 404 : [401,403].includes(code) ? code : code === 422 ? 422 : code === 429 ? 429 : 502;
      throw new AdapterError(status, status === 404 ? 'GITLINK_NOT_FOUND' : status === 401 || status === 403 ? 'GITLINK_ACCESS_DENIED' : 'GITLINK_API_REJECTED', status === 404 ? 'Gitlink 仓库不存在或当前账号无权读取' : 'Gitlink 拒绝请求；请核实账号权限和平台要求');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new AdapterError(502, 'GITLINK_RESPONSE_INVALID', 'Gitlink 响应结构无效');
    return data;
  }
  async whoami() {
    const data = await this.request('GET', '/api/users/me.json');
    if (!data.login || !Number.isInteger(data.user_id) || data.user_id <= 0) throw new AdapterError(401, 'GITLINK_AUTH_FAILED', '令牌未认证到 Gitlink 账号；匿名响应不能作为登录成功');
    segment(data.login);
    const profile = await this.request('GET', '/api/users/get_user_info.json');
    if (profile.login !== data.login || profile.user_id !== data.user_id) throw new AdapterError(401, 'GITLINK_ACCOUNT_CHANGED', 'Gitlink 两次身份查询不一致，停止发布');
    return { login: data.login, user_id: data.user_id, display_name: String(data.nickname || data.username || data.login).slice(0,100), profile_completed: profile.profile_completed === true };
  }
  async getRepository(owner, name) {
    const data = await this.request('GET', `/api/${segment(owner)}/${segment(name)}/detail.json`);
    if (!Number.isInteger(data.project_id) || data.project_id <= 0 || typeof data.private !== 'boolean' || String(data.full_name).toLowerCase() !== `${owner}/${name}`.toLowerCase()) throw new AdapterError(502, 'GITLINK_REPOSITORY_INVALID', 'Gitlink 仓库身份或可见性无法核实');
    // Construct only the official same-origin Git URL after checking repository identity.
    return { id: data.project_id, name, owner, visibility: data.private ? 'private' : 'public', url: `${GITLINK_ORIGIN}/${segment(owner)}/${segment(name)}`, clone_url: `https://gitlink.org.cn/${segment(owner)}/${segment(name)}.git`, default_branch: typeof data.default_branch === 'string' ? data.default_branch : null, description: typeof data.description === 'string' ? data.description.slice(0,200) : '', empty: data.empty === true };
  }
  async createRepository(account, name, visibility, description = 'MXPilot reviewed research artifacts; evidence and limitations are recorded per branch.') {
    segment(name);
    if (!['private','public'].includes(visibility)) throw new AdapterError(422, 'GITLINK_VISIBILITY_INVALID', '仓库可见性无效');
    if (!account.profile_completed) throw new AdapterError(409, 'GITLINK_PROFILE_REQUIRED', 'Gitlink 账号尚未完成平台要求的个人资料，请在平台补全后重试');
    await this.request('POST', '/api/projects.json', { user_id: account.user_id, name, repository_name: name, private: visibility === 'private', description: String(description).slice(0,200) });
    const repo = await this.getRepository(account.login, name);
    if (repo.visibility !== visibility) throw new AdapterError(409, 'GITLINK_VISIBILITY_MISMATCH', '建仓后的可见性与已授权策略不一致，停止发布');
    return repo;
  }

  async setDefaultBranch(owner, name, branch) {
    if (typeof branch !== 'string' || !/^mxpilot\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(branch)) {
      throw new AdapterError(422,'PUBLISH_BRANCH_INVALID','默认分支必须是 MXPilot 已核验的发布分支');
    }
    await this.request('PATCH', `/api/v1/${segment(owner)}/${segment(name)}/branches/update_default_branch.json`, {name:branch});
  }
}
