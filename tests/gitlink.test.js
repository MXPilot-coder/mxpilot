import test from 'node:test';
import assert from 'node:assert/strict';
import { GitlinkAdapter, GITLINK_ORIGIN } from '../backend/gitlink.mjs';

// All fixtures are synthetic; no real credential or GitLink request is used.
const credential = 'test-only-gitlink-credential';
const account = { login: 'mxpilot-test', user_id: 12345, profile_completed: true };
const repository = (changes = {}) => ({
  project_id: 42, full_name: 'mxpilot-test/research-run', private: true,
  default_branch: 'master', empty: false, ...changes
});
const fixture = handler => {
  const calls = [];
  const adapter = new GitlinkAdapter({ token: credential, fetchImpl: async (url, options) => {
    calls.push({ url: String(url), options });
    assert.equal(new URL(url).origin, GITLINK_ORIGIN);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, `Bearer ${credential}`);
    assert.ok(options.signal instanceof AbortSignal);
    return handler(String(url), options, calls.length);
  } });
  return { adapter, calls };
};
const errorIs = (status, code) => error => error.status === status && error.code === code;

test('GitLink HTTP 200 中的业务 401/404 仍拒绝，且错误不反射上游秘密', async () => {
  for (const [status, code] of [[401, 'GITLINK_ACCESS_DENIED'], [404, 'GITLINK_NOT_FOUND']]) {
    const { adapter } = fixture(() => Response.json({ status, message: credential, access_token: credential }));
    await assert.rejects(adapter.whoami(), error => {
      assert.equal(error.status, status); assert.equal(error.code, code);
      assert.doesNotMatch(JSON.stringify({ message: error.message, details: error.details }), /test-only-gitlink-credential/);
      return true;
    });
  }
});

test('GitLink HTTP 错误与 HTML/无效 JSON/重定向失败都不能视为 API 成功', async () => {
  for (const status of [401, 403, 404, 422, 429]) {
    const { adapter } = fixture(() => Response.json({ message: credential }, { status }));
    await assert.rejects(adapter.whoami(), error => error.status === status && !error.message.includes(credential));
  }
  for (const response of [
    () => new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
    () => new Response('{invalid', { headers: { 'Content-Type': 'application/json' } }),
    () => { throw new TypeError('redirect contains ' + credential); }
  ]) {
    const { adapter } = fixture(response);
    await assert.rejects(adapter.whoami(), errorIs(503, 'GITLINK_UNREACHABLE'));
  }
});

test('GitLink 缺少凭据与无效 JSON 实体在读取前后均明确失败', async () => {
  let called = false;
  const adapter = new GitlinkAdapter({ fetchImpl: async () => { called = true; return Response.json({}); } });
  await assert.rejects(adapter.whoami(), errorIs(503, 'GITLINK_CREDENTIAL_REQUIRED'));
  assert.equal(called, false);
  for (const payload of [null, [], 'not-an-object']) {
    const { adapter: invalid } = fixture(() => Response.json(payload));
    await assert.rejects(invalid.whoami(), errorIs(502, 'GITLINK_RESPONSE_INVALID'));
  }
});

test('GitLink whoami 使用官方路径，拒绝匿名和无效身份，并只返回允许的身份字段', async () => {
  for (const payload of [
    { user_id: 2, login: '' }, { user_id: 0, login: 'mxpilot-test' },
    { user_id: '12345', login: 'mxpilot-test' }, { user_id: 12345 },
    { user_id: 12345, login: 'invalid/path' }
  ]) {
    const { adapter } = fixture(() => Response.json(payload));
    await assert.rejects(adapter.whoami());
  }
  const { adapter, calls } = fixture(url => Response.json(new URL(url).pathname === '/api/users/me.json' ? {
    user_id: 12345, login: 'mxpilot-test', username: 'Research Account',
    email: 'private@example.invalid', phone: 'private-phone', access_token: credential,
    password: credential, nested: { token: credential }
  } : { user_id: 12345, login: 'mxpilot-test', profile_completed: true, email: 'private@example.invalid', access_token: credential }));
  const result = await adapter.whoami();
  assert.equal(new URL(calls[0].url).pathname, '/api/users/me.json');
  assert.equal(new URL(calls[1].url).pathname, '/api/users/get_user_info.json');
  assert.deepEqual(result, { login: 'mxpilot-test', user_id: 12345, display_name: 'Research Account', profile_completed: true });
  assert.doesNotMatch(JSON.stringify(result), /private@example|private-phone|test-only-gitlink-credential|password|access_token/);
});

test('GitLink whoami 严格要求官方 user_id，不凭未经核实的 id 别名认证', async () => {
  const { adapter } = fixture(() => Response.json({ id: 12345, login: 'mxpilot-test', username: 'Research Account', profile_completed: true }));
  await assert.rejects(adapter.whoami(), errorIs(401, 'GITLINK_AUTH_FAILED'));
});

test('GitLink 两次身份查询必须一致，资料状态来自同一用户的 profile', async () => {
  for (const profile of [
    { login: 'another-user', user_id: 12345, profile_completed: true },
    { login: 'mxpilot-test', user_id: 999, profile_completed: true },
    { login: '', user_id: 2, profile_completed: false }
  ]) {
    const { adapter } = fixture((url, options, index) => Response.json(index === 1 ? { login: 'mxpilot-test', user_id: 12345 } : profile));
    await assert.rejects(adapter.whoami(), errorIs(401, 'GITLINK_ACCOUNT_CHANGED'));
  }
  const { adapter } = fixture((url, options, index) => Response.json(index === 1 ? {
    login: 'mxpilot-test', user_id: 12345, profile_completed: true
  } : { login: 'mxpilot-test', user_id: 12345, profile_completed: false }));
  assert.equal((await adapter.whoami()).profile_completed, false);
});

test('GitLink detail 项目 status:1 是正常实体状态，身份通过后仅返回受控官方 URL', async () => {
  const { adapter, calls } = fixture(() => Response.json(repository({
    status: 1, clone_url: 'https://attacker.invalid/steal', ssh_url: 'ssh://attacker.invalid/repo',
    access_token: credential, invite_code: 'private-invite-code', author: { email: 'private@example.invalid' }
  })));
  const result = await adapter.getRepository('mxpilot-test', 'research-run');
  assert.equal(new URL(calls[0].url).pathname, '/api/mxpilot-test/research-run/detail.json');
  assert.deepEqual(result, {
    id: 42, name: 'research-run', owner: 'mxpilot-test', visibility: 'private',
    url: `${GITLINK_ORIGIN}/mxpilot-test/research-run`, clone_url: 'https://gitlink.org.cn/mxpilot-test/research-run.git',
    default_branch: 'master', description: '', empty: false
  });
  assert.doesNotMatch(JSON.stringify(result), /attacker|private-invite|private@example|test-only-gitlink-credential/);
});

test('GitLink 仓库查询拒绝身份、ID 或可见性缺失，并验证名称再发请求', async () => {
  for (const change of [
    { full_name: 'another-owner/research-run' }, { full_name: 'mxpilot-test/other-repository' },
    { project_id: 0 }, { project_id: '42' }, { private: 'true' }, { private: undefined }
  ]) {
    const { adapter } = fixture(() => Response.json(repository(change)));
    await assert.rejects(adapter.getRepository('mxpilot-test', 'research-run'), errorIs(502, 'GITLINK_REPOSITORY_INVALID'));
  }
  for (const [owner, name] of [['bad/owner', 'repo'], ['owner', '../repo'], ['owner', 'repo?token=secret']]) {
    const { adapter, calls } = fixture(() => Response.json(repository()));
    await assert.rejects(adapter.getRepository(owner, name), errorIs(422, 'GITLINK_NAME_INVALID'));
    assert.equal(calls.length, 0);
  }
  const { adapter } = fixture(() => Response.json(repository({ full_name: 'MXPilot-Test/Research-Run', private: false })));
  assert.equal((await adapter.getRepository('mxpilot-test', 'research-run')).visibility, 'public');
  const malformedBranch = fixture(() => Response.json(repository({ default_branch: { token: credential } })));
  const result = await malformedBranch.adapter.getRepository('mxpilot-test', 'research-run');
  assert.equal(result.default_branch, null);
  assert.doesNotMatch(JSON.stringify(result), /test-only-gitlink-credential/);
  const description = fixture(() => Response.json(repository({ description: 'x'.repeat(300) })));
  assert.equal((await description.adapter.getRepository('mxpilot-test', 'research-run')).description.length, 200);
});

test('GitLink 私有建仓发送官方顶层 POST 字段，之后查询身份与私有性', async () => {
  const creationMarker = 'MXPilot creation marker: test-run-12345';
  const { adapter, calls } = fixture((url, options, index) => {
    if (index === 1) {
      assert.equal(new URL(url).pathname, '/api/projects.json'); assert.equal(options.method, 'POST');
      assert.equal(options.headers['Content-Type'], 'application/json');
      const body = JSON.parse(options.body);
      assert.equal(body.user_id, account.user_id); assert.equal(body.name, 'research-run');
      assert.equal(body.repository_name, 'research-run'); assert.equal(body.private, true);
      assert.equal(body.description, creationMarker); assert.doesNotMatch(options.body, /test-only-gitlink-credential/);
      assert.equal(body.project, undefined); assert.equal(body.access_token, undefined);
      return Response.json({ id: 42, identifier: 'research-run', login: account.login, name: 'research-run' });
    }
    assert.equal(options.method, 'GET');
    return Response.json(repository());
  });
  const result = await adapter.createRepository(account, 'research-run', 'private', creationMarker);
  assert.equal(result.visibility, 'private'); assert.equal(calls.length, 2);
});

test('GitLink 建仓可见性不一致立即失败，POST 被拒绝后不查询或再创建', async () => {
  const { adapter, calls } = fixture((url, options, index) => Response.json(index === 1 ? { id: 42 } : repository({ private: false })));
  await assert.rejects(adapter.createRepository(account, 'research-run', 'private'), errorIs(409, 'GITLINK_VISIBILITY_MISMATCH'));
  assert.equal(calls.filter(c => c.options.method === 'POST').length, 1);
  const denied = fixture(() => Response.json({ status: 403, message: credential }));
  await assert.rejects(denied.adapter.createRepository(account, 'research-run', 'private'), errorIs(403, 'GITLINK_ACCESS_DENIED'));
  assert.equal(denied.calls.length, 1);
  const invalid = fixture(() => Response.json({}));
  await assert.rejects(invalid.adapter.createRepository(account, 'research-run', 'unknown'), errorIs(422, 'GITLINK_VISIBILITY_INVALID'));
  assert.equal(invalid.calls.length, 0);
  const incomplete = fixture(() => Response.json({}));
  await assert.rejects(incomplete.adapter.createRepository({ ...account, profile_completed: false }, 'research-run', 'private'), errorIs(409, 'GITLINK_PROFILE_REQUIRED'));
  assert.equal(incomplete.calls.length, 0);
});

test('GitLink 建仓负业务错误码不能被后续已存在仓库查询掩盖', async () => {
  const { adapter, calls } = fixture((url, options, index) => Response.json(index === 1 ? { status: -1, message: credential } : repository()));
  await assert.rejects(adapter.createRepository(account, 'research-run', 'private'), errorIs(502, 'GITLINK_API_REJECTED'));
  assert.equal(calls.length, 1);
});
