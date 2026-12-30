import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createPublisher } from '../backend/publisher.mjs';

const TOKEN = 'publisher-test-token-never-real';
const ACCOUNT = { user_id: 12345, login: 'mxpilot-test', username: 'MX Pilot', profile_completed: true };
const sha = value => createHash('sha256').update(value, 'utf8').digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const removeFixture = async directory => {
  assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
  assert.match(path.basename(directory), /^mxpilot-publisher-/);
  await rm(directory, { recursive: true, force: true });
};
const waitFor = async (fn, timeout = 2500) => {
  const started = Date.now();
  while (Date.now() - started < timeout) { const value = await fn(); if (value) return value; await sleep(15); }
  throw new Error('timed out waiting for publisher');
};

function manifest({ runId = 'run-publisher-1', content = 'print("maca")\n', evidence = { status: 'measured', outcome: 'passed' } } = {}) {
  return {
    schema_version: 1, run_id: runId,
    source: { repository_url: 'https://github.com/example/cuda-project', commit: 'a'.repeat(40), license: 'Apache-2.0' }, evidence,
    files: [{ path: 'migration.py', kind: 'source_code', content, sha256: sha(content), size_bytes: Buffer.byteLength(content) }]
  };
}

function fakeGitlink({ repository = null, createCount = { value: 0 }, failDetail = false, failCreateAfterSuccess = false, rejectCreateOnce = false, visibility = 'private' } = {}) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    const parsed = new URL(url); requests.push({ path: parsed.pathname, options });
    assert.equal(options.headers.Authorization, `Bearer ${TOKEN}`);
    assert.equal(options.redirect, 'error');
    if (parsed.pathname === '/api/users/me.json') return Response.json({ user_id: ACCOUNT.user_id, login: ACCOUNT.login, username: ACCOUNT.username });
    if (parsed.pathname === '/api/users/get_user_info.json') return Response.json(ACCOUNT);
    if (parsed.pathname === '/api/projects.json' && options.method === 'POST') {
      if (rejectCreateOnce) { rejectCreateOnce = false; return Response.json({ status: -1, message: TOKEN }); }
      createCount.value++;
      const body = JSON.parse(options.body); assert.equal(body.private, visibility === 'private'); assert.equal(body.user_id, ACCOUNT.user_id);
      repository = { project_id: 900 + createCount.value, full_name: `${ACCOUNT.login}/${body.repository_name}`, private: body.private, default_branch: 'master', empty: false, description: body.description };
      if (failCreateAfterSuccess) { failCreateAfterSuccess = false; throw new Error('connection dropped after remote create'); }
      return Response.json({ status: 0, id: repository.project_id, name: body.name, identifier: body.repository_name, login: ACCOUNT.login });
    }
    if (/^\/api\/mxpilot-test\/.+\/detail\.json$/.test(parsed.pathname)) {
      if (failDetail) return Response.json({ status: 404, message: 'not found' });
      if (!repository) return Response.json({ status: 404, message: 'not found' });
      return Response.json(repository);
    }
    if (/^\/api\/v1\/mxpilot-test\/.+\/branches\/update_default_branch\.json$/.test(parsed.pathname)) {
      assert.equal(options.method,'PATCH');
      repository.default_branch=JSON.parse(options.body).name;
      return Response.json({status:0});
    }
    throw new Error(`unexpected GitLink route ${parsed.pathname}`);
  };
  return { fetchImpl, requests, createCount, get repository() { return repository; } };
}

function vault() {
  return { configured: async () => true, get: async () => TOKEN, set: async () => ({ configured: true }) };
}

async function publisherFixture(options = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'mxpilot-publisher-'));
  const calls = [];
  const fake = options.gitlink?.fetchImpl ? options.gitlink : fakeGitlink(options.gitlink);
  const publisher = await createPublisher({ dataDir, vault: options.vault || vault(), fetchImpl: fake.fetchImpl, gitPush: async input => {
    calls.push(input);
    const result=options.gitPush ? await options.gitPush(input,calls.length) : {commit:'b'.repeat(40),remote_verified:true};
    if (options.skipDefaultCheck) return result;
    await input.selectDefaultBranch();
    return {...result,default_branch_verified:true,default_branch:input.branch,reviewed_files_verified:input.reviewedFiles.length};
  } });
  return { dataDir, publisher, fake, calls, cleanup: async () => { publisher.close(); await removeFixture(dataDir); } };
}

test('本机验证并绑定令牌，只把明文交给凭据库', async t => {
  let setCalls = 0;
  const f = await publisherFixture({ vault: { ...vault(), async set(value) { assert.equal(value,TOKEN);setCalls++; } } });
  t.after(f.cleanup);
  const input = {method:'POST',pathname:'/local/v1/publisher/credential',key:'bind-credential-01',publisherToken:TOKEN};
  await assert.rejects(f.publisher.request({...input,publisherToken:42}),{code:'GITLINK_CREDENTIAL_INVALID'});
  const result = await f.publisher.request(input);
  assert.equal(result.body.account.login,ACCOUNT.login);
  assert.deepEqual(await f.publisher.request(input),result);
  assert.equal(setCalls,1);
  assert.equal(f.fake.createCount.value,0);
  assert.doesNotMatch(JSON.stringify(await f.publisher.snapshot()),/publisher-test-token-never-real/);
  assert.doesNotMatch(await readFile(path.join(f.dataDir,'publisher-state.json'),'utf8'),/publisher-test-token-never-real/);
});

test('未绑定发布账号时仍可在本机导入并审核交付物', async t => {
  const f = await publisherFixture({ vault: {
    configured: async () => false,
    async get() { throw Object.assign(new Error('no credential'),{code:'GITLINK_CREDENTIAL_REQUIRED'}); },
  } });
  t.after(f.cleanup);
  const {body:bundle} = await f.publisher.request({
    method:'POST',pathname:'/local/v1/publisher/bundles',key:'offline-bundle',body:{manifest:manifest()},
  });
  await f.publisher.request({
    method:'POST',pathname:'/local/v1/publisher/bundles/'+bundle.id+'/approve',key:'offline-review',
    body:{expected_version:bundle.version,manifest_sha256:bundle.manifest_sha256,policy_version:1,content_reviewed:true,license_confirmed:true},
  });
  const state = await f.publisher.snapshot();
  assert.equal(state.bundles[0].status,'reviewed');
  assert.equal(state.publications.length,0);
  assert.equal(f.fake.requests.length,0);
});

async function configure(publisher, { visibility = 'private', enabled = true, publicReviewed = true } = {}) {
  await publisher.request({ method: 'POST', pathname: '/local/v1/publisher/test', body: {}, key: 'test-account' });
  return publisher.request({ method: 'PUT', pathname: '/local/v1/publisher/policy', key: `policy-${visibility}-${enabled}`,
    body: { expected_version: 1, enabled, namespace: ACCOUNT.login, visibility, repo_prefix: 'maca-', public_reviewed_only: publicReviewed } });
}

async function ingestApprove(publisher, body = manifest(), keys = ['bundle-1', 'approve-1']) {
  const created = await publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles', body: { manifest: body }, key: keys[0] });
  const approved = await publisher.request({ method: 'POST', pathname: `/local/v1/publisher/bundles/${created.body.id}/approve`, body: {
    expected_version: created.body.version, manifest_sha256: created.body.manifest_sha256, policy_version: (await publisher.snapshot()).policy.version, license_confirmed: true, content_reviewed: true
  }, key: keys[1] });
  return { created: created.body, approved: approved.body };
}

test('发布 bundle 必须通过显式 SHA256/结构校验，且 Mock/未审核产物不能发布', async t => {
  const f = await publisherFixture(); t.after(f.cleanup);
  const invalid = manifest(); invalid.files[0].sha256 = '0'.repeat(64);
  await assert.rejects(f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles', body: { manifest: invalid }, key: 'invalid' }), /SHA256|不匹配/);
  const mock = manifest({ evidence: { status: 'demo', outcome: 'passed' } });
  await assert.rejects(f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles', body: { manifest: mock }, key: 'mock' }), /模拟|Mock/);
  await assert.rejects(f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles', body: { manifest: manifest({ content: TOKEN }) }, key: 'secret' }), error => error.code === 'BUNDLE_SECRET_DETECTED' && !error.message.includes(TOKEN));
  const localPath = manifest(); localPath.files[0].sourcePath = 'C:/private/config';
  await assert.rejects(f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles', body: { manifest: localPath }, key: 'local-path' }), error => error.code === 'BROWSER_FILE_PATH_REJECTED');
  await configure(f.publisher);
  const created = await f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles', body: { manifest: manifest() }, key: 'awaiting' });
  await assert.rejects(f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/publications', body: { bundle_id: created.body.id, policy_version: 2 }, key: 'unreviewed-publication' }), /审核/);
});

test('审核通过后自动建私有仓库并推送，bundle重复 ingest 不重复建仓', async t => {
  const f = await publisherFixture({ gitlink: fakeGitlink() }); t.after(f.cleanup);
  await configure(f.publisher);
  const first = await ingestApprove(f.publisher);
  assert.doesNotMatch(JSON.stringify(first), /publisher-test-token-never-real/);
  const completed = await waitFor(async () => (await f.publisher.snapshot()).publications.find(p => p.bundle_id === first.created.id && p.status === 'completed'));
  assert.equal(completed.visibility, 'private'); assert.equal(completed.repository_id, 901); assert.equal(f.fake.createCount.value, 1); assert.equal(f.calls.length, 1);
  assert.equal(completed.default_branch_verified,true);
  assert.equal(f.fake.repository.default_branch,completed.branch);
  const duplicate = await f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles', body: { manifest: manifest() }, key: 'bundle-duplicate' });
  assert.equal(duplicate.body.id, first.created.id); assert.equal(f.fake.createCount.value, 1);
  assert.equal((await f.publisher.snapshot()).publications.length, 1);
  const replay = await f.publisher.request({ method: 'POST', pathname: `/local/v1/publisher/bundles/${first.created.id}/approve`, body: {
    expected_version: first.created.version, manifest_sha256: first.created.manifest_sha256, policy_version: 2, license_confirmed: true, content_reviewed: true
  }, key: 'approve-1' });
  assert.equal(replay.body.id, first.created.id); assert.equal(f.fake.createCount.value, 1); assert.equal(f.calls.length, 1);
  const state = await readFile(path.join(f.dataDir, 'publisher-state.json'), 'utf8');
  assert.doesNotMatch(state, /publisher-test-token-never-real/); assert.doesNotMatch(JSON.stringify(await f.publisher.snapshot()), /publisher-test-token-never-real/);
});

test('公开自动发布要求 public_reviewed_only=true，并且不把策略字段静默放宽', async t => {
  const f = await publisherFixture(); t.after(f.cleanup);
  await f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/test', body: {}, key: 'public-account' });
  await assert.rejects(f.publisher.request({ method: 'PUT', pathname: '/local/v1/publisher/policy', body: {
    expected_version: 1, enabled: true, namespace: ACCOUNT.login, visibility: 'public', repo_prefix: 'maca-', public_reviewed_only: false
  }, key: 'public-policy-rejected' }), /公开|审核/);
  const accepted = await configure(f.publisher, { visibility: 'public', publicReviewed: true });
  assert.equal(accepted.body.visibility, 'public'); assert.equal(accepted.body.reviewed_only, true);
});

test('a revised approved bundle preserves the run ID and uses a new branch in the same repository', async t => {
  const f = await publisherFixture();
  t.after(f.cleanup);
  await configure(f.publisher);
  const first = await ingestApprove(f.publisher);
  const firstRelease = await waitFor(async () => (await f.publisher.snapshot()).publications.find(
    row => row.bundle_id === first.created.id && row.status === 'completed'
  ));
  const edited = manifest({content:'print("revised evaluation")\n'});
  const second = await ingestApprove(f.publisher, edited, ['bundle-revision', 'approve-revision']);
  const secondRelease = await waitFor(async () => (await f.publisher.snapshot()).publications.find(
    row => row.bundle_id === second.created.id && row.status === 'completed'
  ));
  assert.equal(firstRelease.run_id,secondRelease.run_id);
  assert.equal(firstRelease.repository_id,secondRelease.repository_id);
  assert.notEqual(firstRelease.manifest_sha256,secondRelease.manifest_sha256);
  assert.notEqual(firstRelease.branch,secondRelease.branch);
  assert.equal(f.fake.createCount.value,1);
  assert.equal(f.fake.repository.default_branch,secondRelease.branch);
});

test('SSH 批次自动发布绑定任务、命名空间和可见性，并保留待推送的原始文件', async t => {
  const content = 'diff --git a/migration.py b/migration.py\n@@ -1 +1 @@\n-old()\n+new()\n';
  const f = await publisherFixture({ gitlink: { visibility: 'public' }, gitPush: async ({ directory }) => {
    assert.equal(await readFile(path.join(directory, 'migration.patch'), 'utf8'), content);
    return { commit: 'c'.repeat(40), remote_verified: true };
  } });
  t.after(f.cleanup);
  const { body: policy } = await configure(f.publisher, { visibility: 'public' });
  const artifact = manifest({ runId: 'ssh-batch-test' });
  artifact.files = [{ path: 'migration.patch', kind: 'source_diff', content, sha256: sha(content), size_bytes: Buffer.byteLength(content) }];
  const textFile=(path,kind,content)=>({path,kind,content,sha256:sha(content),size_bytes:Buffer.byteLength(content)});
  for(const path of ['README.md','README.zh-CN.md','EVALUATION.md','EVALUATION.zh-CN.md']) {
    artifact.files.push(textFile(path,'documentation',path.includes('zh-CN')?'# 迁移与评测\n':'# Migration and evaluation\n'));
  }
  artifact.files.push(textFile('evaluate.py','source_code','print("result")\n'),
    textFile('evaluation.json','correctness_report',JSON.stringify({checks:{gpu:{passed:true}}})),
    textFile('test-suite.json','manifest',JSON.stringify({schema_version:1,source:artifact.source,evaluator:'evaluate.py',result:'evaluation.json',
      command:'python evaluate.py',fixtures:[{type:'fixed-input'}],cases:[{id:'gpu',en:'GPU check',zh:'GPU 验收'}]})));
  const { body: bundle } = await f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles',
    key: 'ssh-batch-bundle', body: { manifest: artifact } });
  const review = { batch_id: 'batch-test', run_id: bundle.run_id, namespace: ACCOUNT.login, visibility: 'public' };
  const approval = { method: 'POST', pathname: `/local/v1/publisher/bundles/${bundle.id}/approve`, key: 'ssh-batch-approval',
    body: { expected_version: bundle.version, manifest_sha256: bundle.manifest_sha256, policy_version: policy.version,
      content_reviewed: true, license_confirmed: true } };
  for (const [field, value] of Object.entries({ run_id: 'other-task', namespace: 'other-account', visibility: 'private' })) {
    await assert.rejects(f.publisher.request({ ...approval, sshBatchReview: { ...review, [field]: value } }), { code: 'PUBLISH_POLICY_CHANGED' });
  }
  assert.equal((await f.publisher.snapshot()).publications.length, 0);
  const { body: approved } = await f.publisher.request({ ...approval, sshBatchReview: review });
  assert.equal(approved.review.reviewer, 'ssh_batch_verified');
  assert.equal(approved.review.batch_id, review.batch_id);
  const release = await waitFor(async () => (await f.publisher.snapshot()).publications.find(row => row.status === 'completed'));
  assert.equal(release.run_id, bundle.run_id);
  assert.equal(release.manifest_sha256, bundle.manifest_sha256);
  assert.equal(release.remote_verified, true);
  assert.equal(release.commit, 'c'.repeat(40));
});

test('README-only bundles cannot be published, and a research branch alone cannot complete a release',async t=>{
  const f=await publisherFixture({skipDefaultCheck:true});
  t.after(f.cleanup);
  await configure(f.publisher);
  const report=manifest();
  report.files[0]={...report.files[0],path:'README.md',kind:'documentation'};
  await assert.rejects(ingestApprove(f.publisher,report,['report','approve-report']),{code:'PUBLISH_SOURCE_REQUIRED'});
  const migration=manifest({runId:'incomplete-migration',evidence:{status:'measured',outcome:'passed',execution:'direct_ssh'}});
  await assert.rejects(ingestApprove(f.publisher,migration,['incomplete','approve-incomplete']),{code:'PUBLISH_EVALUATION_REQUIRED'});
  assert.equal((await f.publisher.snapshot()).publications.length,0);
  await ingestApprove(f.publisher);
  const failed=await waitFor(async()=>(await f.publisher.snapshot()).publications.find(row=>row.status==='failed'));
  assert.equal(failed.error.code,'PUBLISH_DEFAULT_NOT_VERIFIED');
});

test('Gitlink 建仓后断线的推送失败可重试，同一映射不再次建仓', async t => {
  let offline = true;
  const gitlink = fakeGitlink();
  const f = await publisherFixture({ gitlink, gitPush: async input => { if (offline) { offline = false; throw new Error('connection failed with ' + TOKEN); } return { commit: 'c'.repeat(40), remote_verified: true }; } }); t.after(f.cleanup);
  await configure(f.publisher); const first = await ingestApprove(f.publisher);
  const failed = await waitFor(async () => (await f.publisher.snapshot()).publications.find(p => p.bundle_id === first.created.id && p.status === 'failed'));
  assert.equal(failed.stage, 'push_failed'); assert.equal(gitlink.createCount.value, 1);
  assert.doesNotMatch(JSON.stringify(failed.error), /publisher-test-token-never-real/);
  const retried = await f.publisher.request({ method: 'POST', pathname: `/local/v1/publisher/publications/${failed.id}/retry`, body: { expected_version: failed.version }, key: 'retry-1' });
  assert.equal(retried.status, 202);
  const completed = await waitFor(async () => (await f.publisher.snapshot()).publications.find(p => p.id === failed.id && p.status === 'completed'));
  assert.equal(completed.commit, 'c'.repeat(40)); assert.equal(gitlink.createCount.value, 1); assert.equal(f.calls.length, 2);
});

test('建仓已在远端完成但响应断线时，重试先验证标记并复用同一仓库', async t => {
  const f = await publisherFixture({ gitlink: { failCreateAfterSuccess: true } }); t.after(f.cleanup);
  await configure(f.publisher); const first = await ingestApprove(f.publisher);
  const failed = await waitFor(async () => (await f.publisher.snapshot()).publications.find(p => p.bundle_id === first.created.id && p.status === 'failed'));
  assert.equal(failed.error.code, 'GITLINK_UNREACHABLE'); assert.equal(f.fake.createCount.value, 1); assert.equal(f.calls.length, 0);
  await f.publisher.request({ method: 'POST', pathname: `/local/v1/publisher/publications/${failed.id}/retry`, body: { expected_version: failed.version }, key: 'create-response-retry' });
  const completed = await waitFor(async () => (await f.publisher.snapshot()).publications.find(p => p.id === failed.id && p.status === 'completed'));
  assert.equal(completed.repository_id, 901); assert.equal(f.fake.createCount.value, 1); assert.equal(f.calls.length, 1);
});

test('建仓业务拒绝不继续推送，重试只生成一个成功仓库并保留同一发布记录', async t => {
  const f = await publisherFixture({ gitlink: { rejectCreateOnce: true } }); t.after(f.cleanup);
  await configure(f.publisher); const first = await ingestApprove(f.publisher);
  const failed = await waitFor(async () => (await f.publisher.snapshot()).publications.find(p => p.bundle_id === first.created.id && p.status === 'failed'));
  assert.equal(failed.error.code, 'GITLINK_API_REJECTED'); assert.equal(f.fake.createCount.value, 0); assert.equal(f.calls.length, 0);
  assert.doesNotMatch(JSON.stringify(failed.error), /publisher-test-token-never-real/);
  await f.publisher.request({ method: 'POST', pathname: `/local/v1/publisher/publications/${failed.id}/retry`, body: { expected_version: failed.version }, key: 'business-error-retry' });
  const completed = await waitFor(async () => (await f.publisher.snapshot()).publications.find(p => p.id === failed.id && p.status === 'completed'));
  assert.equal(completed.id, failed.id); assert.equal(f.fake.createCount.value, 1); assert.equal(f.calls.length, 1);
  assert.equal((await f.publisher.snapshot()).publications.length, 1);
});

test('审核必须绑定当前版本、摘要与明确确认，幂等键不能用于不同请求', async t => {
  const f = await publisherFixture(); t.after(f.cleanup);
  await configure(f.publisher);
  const created = await f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles', body: { manifest: manifest() }, key: 'review-bundle' });
  const route = `/local/v1/publisher/bundles/${created.body.id}/approve`;
  const approval = { expected_version: created.body.version, manifest_sha256: created.body.manifest_sha256, policy_version: 2, license_confirmed: true, content_reviewed: true };
  for (const [suffix, changes, code] of [
    ['version', { expected_version: 999 }, 'BUNDLE_VERSION_CHANGED'], ['digest', { manifest_sha256: '0'.repeat(64) }, 'BUNDLE_VERSION_CHANGED'],
    ['policy', { policy_version: undefined }, 'PUBLISH_POLICY_CHANGED'],
    ['license', { license_confirmed: false }, 'PUBLISH_REVIEW_REQUIRED'], ['content', { content_reviewed: false }, 'PUBLISH_REVIEW_REQUIRED']
  ]) await assert.rejects(f.publisher.request({ method: 'POST', pathname: route, body: { ...approval, ...changes }, key: `review-${suffix}` }), error => error.code === code);
  assert.equal((await f.publisher.snapshot()).publications.length, 0);
  await assert.rejects(f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles', body: { manifest: manifest({ runId: 'different-run' }) }, key: 'review-bundle' }), error => error.code === 'IDEMPOTENCY_CONFLICT');
});

test('重试使用新 checkout 隔离旧目录篡改与额外文件，固定时间及研究分支', async t => {
  const f = await publisherFixture({ gitPush: async (input, attempt) => {
    if (attempt === 1) throw new Error('simulated disconnected push');
    assert.equal(await readFile(path.join(input.directory, 'migration.py'), 'utf8'), 'print("maca")\n');
    await assert.rejects(access(path.join(input.directory, 'extra.txt')), error => error.code === 'ENOENT');
    return { commit: 'd'.repeat(40), remote_verified: true };
  } }); t.after(f.cleanup);
  await configure(f.publisher); const first = await ingestApprove(f.publisher);
  const failed = structuredClone(await waitFor(async () => (await f.publisher.snapshot()).publications.find(p => p.bundle_id === first.created.id && p.status === 'failed')));
  const oldDirectory = f.calls[0].directory;
  await writeFile(path.join(oldDirectory, 'migration.py'), 'unreviewed modified content\n');
  await writeFile(path.join(oldDirectory, 'extra.txt'), 'unreviewed extra file\n');
  await f.publisher.request({ method: 'POST', pathname: `/local/v1/publisher/publications/${failed.id}/retry`, body: { expected_version: failed.version }, key: 'fresh-checkout-retry' });
  await waitFor(async () => (await f.publisher.snapshot()).publications.find(p => p.id === failed.id && p.status !== 'queued' && p.status !== 'running'));
  assert.equal(f.calls.length, 2);
  assert.notEqual(f.calls[1].directory, oldDirectory);
  assert.equal(f.calls[0].commitDate, failed.created_at); assert.equal(f.calls[1].commitDate, failed.created_at);
  assert.equal(f.calls[1].repositoryUrl, f.calls[0].repositoryUrl); assert.equal(f.calls[1].branch, f.calls[0].branch);
  const result = (await f.publisher.snapshot()).publications.find(p => p.id === failed.id);
  assert.equal(result.status, 'completed'); assert.equal(f.fake.createCount.value, 1);
});

test('策略版本变化后不能用旧发布授权重试，也不会继续推送', async t => {
  const f = await publisherFixture({ gitPush: async () => { throw new Error('simulated push failure'); } }); t.after(f.cleanup);
  await configure(f.publisher); const first = await ingestApprove(f.publisher);
  const failed = structuredClone(await waitFor(async () => (await f.publisher.snapshot()).publications.find(p => p.bundle_id === first.created.id && p.status === 'failed')));
  const changed = await f.publisher.request({ method: 'PUT', pathname: '/local/v1/publisher/policy', body: {
    expected_version: 2, enabled: true, namespace: ACCOUNT.login, visibility: 'private', repo_prefix: 'research-'
  }, key: 'changed-policy-v3' });
  assert.equal(changed.body.version, 3);
  await assert.rejects(f.publisher.request({ method: 'POST', pathname: `/local/v1/publisher/publications/${failed.id}/retry`, body: { expected_version: failed.version }, key: 'retry-old-policy' }), error => error.status === 409 && error.code === 'PUBLISH_POLICY_CHANGED');
  assert.equal(f.calls.length, 1); assert.equal(f.fake.createCount.value, 1);
  assert.equal((await f.publisher.snapshot()).publications.find(p => p.id === failed.id).status, 'failed');
});

test('bundle 详情返回待审核实际文本，审核请求绑定当前策略版本', async t => {
  const f = await publisherFixture(); t.after(f.cleanup);
  await configure(f.publisher);
  const created = await f.publisher.request({ method: 'POST', pathname: '/local/v1/publisher/bundles', body: { manifest: manifest() }, key: 'detail-bundle' });
  const detail = await f.publisher.request({ method: 'GET', pathname: `/local/v1/publisher/bundles/${created.body.id}` });
  assert.equal(detail.status, 200); assert.equal(detail.body.id, created.body.id); assert.equal(detail.body.version, 1);
  assert.equal(detail.body.manifest_sha256, created.body.manifest_sha256);
  assert.equal(detail.body.manifest.files[0].content, 'print("maca")\n');
  assert.doesNotMatch(JSON.stringify(detail.body), /publisher-test-token-never-real/);
  const body = { expected_version: created.body.version, manifest_sha256: created.body.manifest_sha256, policy_version: 2, license_confirmed: true, content_reviewed: true };
  await f.publisher.request({ method: 'PUT', pathname: '/local/v1/publisher/policy', body: {
    expected_version: 2, enabled: true, namespace: ACCOUNT.login, visibility: 'private', repo_prefix: 'new-'
  }, key: 'changed-policy-before-review' });
  await assert.rejects(f.publisher.request({ method: 'POST', pathname: `/local/v1/publisher/bundles/${created.body.id}/approve`, body, key: 'approve-stale-policy' }), error => error.status === 409 && error.code === 'PUBLISH_POLICY_CHANGED');
  assert.equal(f.calls.length, 0); assert.equal((await f.publisher.snapshot()).publications.length, 0);
  assert.equal((await f.publisher.snapshot()).bundles[0].status, 'awaiting_review');
});

test('服务重启会把 running 发布标记为 interrupted，而不是伪造完成', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'mxpilot-publisher-restart-')); t.after(() => removeFixture(dataDir));
  const state = { version: 1, account: ACCOUNT, policy: { version: 2, enabled: true, namespace: ACCOUNT.login, visibility: 'private', repo_prefix: 'maca-', auto_create_repo: true, auto_push_branch: true, reviewed_only: true }, bundles: [], mappings: {}, idempotency: {}, publications: [{ id: 'pub-running', version: 3, bundle_id: 'bundle-missing', status: 'running', stage: 'pushing_branch', policy_version: 2 }] };
  await writeFile(path.join(dataDir, 'publisher-state.json'), JSON.stringify(state));
  const p = await createPublisher({ dataDir, vault: vault(), fetchImpl: async () => { throw new Error('restart must not request remote'); }, gitPush: async () => { throw new Error('restart must not push'); } }); t.after(p.close);
  const snapshot = await p.snapshot(); assert.equal(snapshot.publications[0].status, 'failed'); assert.equal(snapshot.publications[0].stage, 'interrupted');
  assert.equal(snapshot.publications[0].error.code, 'PUBLISHER_INTERRUPTED');
  const persisted = JSON.parse(await readFile(path.join(dataDir, 'publisher-state.json'), 'utf8'));
  assert.equal(persisted.publications[0].status, 'failed'); assert.equal(persisted.publications[0].stage, 'interrupted');
});
