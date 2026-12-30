import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import http from 'node:http';
import { createBridge } from '../backend/bridge.mjs';
import { importDiscoveryArchive } from '../backend/discovery-archive.mjs';
import { validateTarget, LegacyControlPlaneAdapter, V1ControlPlaneAdapter } from '../backend/adapters.mjs';

const mock = { async request() { return { status: 200, body: { contract_version: 'console-api-v1-draft', demo: true } }; }, subscribe() { return () => {}; }, eventsSince() { return []; }, demo(action) { return { action, demo: true }; } };
async function fixture(t, initial, mockPlane = mock) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'mxpilot-bridge-'));
  if (initial) await writeFile(path.join(dataDir, 'bridge-config.json'), JSON.stringify(initial));
  const bridge = await createBridge({ root: path.resolve('.'), dataDir, mock: mockPlane });
  bridge.server.listen(0, '127.0.0.1'); await once(bridge.server, 'listening');
  const url = `http://127.0.0.1:${bridge.server.address().port}`;
  t.after(async () => { bridge.server.closeAllConnections(); await new Promise(resolve => bridge.server.close(resolve)); await rm(dataDir, { recursive: true, force: true }); });
  const response = await fetch(url + '/local/v1/session');
  const cookie = response.headers.get('set-cookie').split(';')[0], session = await response.json();
  const call = (method, route, body, extra = {}) => fetch(url + route, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrf_token, 'Idempotency-Key': 'test-key-' + route, ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { url, call, cookie, session, bridge, dataDir };
}
test('Bridge 仅接受正确 Host / Origin / 会话与 CSRF', async t => {
  const { url, call } = await fixture(t);
  assert.equal((await fetch(url + '/api/v1/capabilities')).status, 401);
  const hostileHostStatus = await new Promise((resolve, reject) => { const req = http.get(url + '/local/v1/session', { headers: { Host: 'evil.example' } }, res => { res.resume(); resolve(res.statusCode); }); req.on('error', reject); });
  assert.equal(hostileHostStatus, 403);
  assert.equal((await call('GET', '/local/v1/capabilities', undefined, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('POST', '/local/v1/demo/actions', { action: 'advance' }, { 'X-CSRF-Token': 'wrong' })).status, 403);
  assert.equal((await call('POST', '/local/v1/demo/actions', { action: 'advance' }, { 'Idempotency-Key': '' })).status, 400);
  assert.equal((await call('GET', '/api/v1/capabilities')).status, 200);
  assert.equal((await call('GET', '/worker/v1/heartbeat')).status, 403);
});

test('本地研究计划可固定和导出，记录持久化且不授权派发', async t => {
  const { call, dataDir } = await fixture(t, {version:1,mode:'v1',target_url:'http://127.0.0.1:1'});
  const prefix = '/local/v1/research';
  const plan = {title:'推理引擎迁移',source_url:'https://github.com/example/project',criteria:'流式与非流式输出一致'};
  assert.equal((await call('POST', prefix+'/plans',plan,{'X-CSRF-Token':'bad'})).status,403);
  const created = await call('POST',prefix+'/plans',plan);
  assert.equal(created.status,201);
  const draft = await created.json();
  assert.equal(draft.dispatch_authorized,false);
  assert.deepEqual(await (await call('POST',prefix+'/plans',plan)).json(),draft);
  const route = prefix+'/plans/'+draft.id;
  assert.equal((await call('POST',route+'/freeze',{expected_version:1})).status,422);
  const updated = await call('POST',route,{...plan,source_commit:'a'.repeat(40),expected_version:1});
  assert.equal(updated.status,200);
  assert.equal((await call('POST',route,{...plan,expected_version:1},{'Idempotency-Key':'old-draft-version'})).status,409);
  const frozen = await (await call('POST',route+'/freeze',{expected_version:2})).json();
  assert.equal(frozen.status,'frozen');
  assert.equal(frozen.dispatch_authorized,false);
  assert.equal((await call('POST',route,{...plan,expected_version:3},{'Idempotency-Key':'try-frozen-change'})).status,409);
  const note = await call('POST',prefix+'/notes',{title:'模型观察',text:'等待独立评测。'});
  assert.equal(note.status,201);
  const savedNote = await note.json();
  assert.equal((await call('POST',prefix+'/notes/'+savedNote.id,{title:savedNote.title,text:'已核对',expected_version:1})).status,200);
  const model = {title:'Qwen',source_url:'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct'};
  assert.equal((await call('POST',prefix+'/models',{...model,revision:'main'})).status,422);
  assert.equal((await call('POST',prefix+'/models',{...model,revision:'b'.repeat(40)})).status,201);
  const result = await (await call('GET',prefix)).json();
  assert.equal(result.scope,'local_research');
  assert.deepEqual(result.plans,[frozen]);
  assert.equal(result.notes[0].text,'已核对');
  assert.equal(result.models[0].revision,'b'.repeat(40));
  const stored = JSON.parse(await readFile(path.join(dataDir,'bridge-config.json'),'utf8'));
  assert.deepEqual(stored.local_research.plans,[frozen]);
  assert.equal(stored.target_url,'http://127.0.0.1:1');
  const guides = await (await call('POST',prefix+'/search',{query:'MACA'})).json();
  assert.ok(guides.items.some(row=>row.path==='/docs/MIGRATION_ENVIRONMENT.md'));

  const wiki = await (await call('GET','/local/v1/maca-wiki')).json();
  assert.ok(wiki.items.some(card=>card.id==='llama-cpp-maca-20261126:observe-ggml-blas-dispatch'));
  const preparation = {plan_id:frozen.id,family:'inference-engine',device:'MetaX C500',
    maca_version:'3.3.0.15',framework_version:'2.8.0+metax3.3.0.2',signals:['kv-cache']};
  assert.equal((await call('POST','/local/v1/maca-wiki/prepare',preparation,{'X-CSRF-Token':'bad'})).status,403);
  const task = await (await call('POST','/local/v1/maca-wiki/prepare',preparation)).json();
  assert.equal(task.plan_id,frozen.id);
  assert.equal(task.dispatch_authorized,false);
  assert.equal(task.suggestion_ids.length,2);
  assert.ok(task.prompt.includes(frozen.criteria) && task.prompt.includes('maca-experience.json'));
});

test('执行保障接口延续会话与 CSRF 边界，缺少观测不伪造存活', async t => {
  const { url, call } = await fixture(t);
  assert.equal((await fetch(url + '/local/v1/readiness')).status, 401);
  const readiness = await (await call('GET', '/local/v1/readiness')).json();
  assert.equal(readiness.agent.status, 'unknown'); assert.equal(readiness.environment, null);
  assert.equal(readiness.heartbeat.interval_seconds, 900); assert.equal(readiness.heartbeat.registration, null);
  assert.equal(readiness.heartbeat.scope, 'remote_task'); assert.equal(readiness.heartbeat.activation, 'task_lifecycle');
  assert.equal(readiness.heartbeat.local_heartbeat, 'disabled'); assert.equal(readiness.heartbeat.scheduler, 'remote_runner');
  assert.equal(readiness.heartbeat.remote_watchdog, 'not_connected'); assert.equal(readiness.heartbeat.os_supervisor, 'not_installed');
  assert.equal((await call('POST', '/local/v1/images/check', { project: {}, image: {}, worker: {} }, { 'X-CSRF-Token': 'wrong' })).status, 403);
  assert.equal((await call('POST', '/local/v1/images/check', { project: {}, image: {}, worker: {} }, { 'Idempotency-Key': '' })).status, 400);
});

test('本地检索档案在 Legacy 离线时可读，会话与同源受保护，不修改配置或 Mock', async t => {
  const { url, call, dataDir, bridge } = await fixture(t, { version: 1, mode: 'legacy', target_url: 'http://127.0.0.1:1', connections: [] });
  await importDiscoveryArchive({ root: path.resolve('.'), dataDir });
  const mockFile = path.join(dataDir, 'mock-state.json');
  await writeFile(mockFile, JSON.stringify({ existing_records: true }));
  const configBefore = await readFile(path.join(dataDir, 'bridge-config.json'), 'utf8');
  assert.equal((await fetch(url + '/local/v1/discovery/archive')).status, 401);
  assert.equal((await call('GET', '/local/v1/discovery/archive', undefined, { Origin: 'https://evil.example' })).status, 403);
  const response = await call('GET', '/local/v1/discovery/archive');
  assert.equal(response.status, 200);
  const archive = await response.json();
  assert.equal(archive.available, true); assert.equal(archive.candidate_count, 74);
  assert.equal(archive.summary.repositories, 59); assert.equal(archive.summary.papers, 15);
  assert.equal(archive.read_only, true); assert.equal(archive.execution_authorized, false); assert.equal(archive.demo, false);
  assert.equal(bridge.settings().mode, 'legacy');
  assert.equal(await readFile(path.join(dataDir, 'bridge-config.json'), 'utf8'), configBefore);
  assert.deepEqual(JSON.parse(await readFile(mockFile, 'utf8')), { existing_records: true });
  assert.equal((await call('POST', '/local/v1/discovery/archive', {})).status, 404);
});

test('检索档案缺失与损坏分别处理，不清空已保存记录', async t => {
  const { call, dataDir } = await fixture(t);
  const missing = await (await call('GET', '/local/v1/discovery/archive')).json();
  assert.equal(missing.available, false); assert.deepEqual(missing.items, []);
  const file = path.join(dataDir, 'discovery-archive.json');
  await writeFile(file, '{incomplete archive');
  const broken = await call('GET', '/local/v1/discovery/archive');
  assert.equal(broken.status, 503); assert.equal((await broken.json()).error.code, 'DISCOVERY_ARCHIVE_INVALID');
  assert.equal(await readFile(file, 'utf8'), '{incomplete archive');
});

test('执行保障忽略旧本地 ACTIVE 登记，只报告远端任务策略与白名单环境', async t => {
  const { call, dataDir } = await fixture(t);
  await writeFile(path.join(dataDir, 'heartbeat-registration.json'), JSON.stringify({ automation_id: 'mxpilot-codex', interval_seconds: 900, status: 'ACTIVE', registered_at: '2026-11-17T10:00:00Z', token: 'secret-registration' }));
  await writeFile(path.join(dataDir, 'environment-probe.json'), JSON.stringify({ captured_at: '2026-11-17T10:00:00Z', os: 'linux', architecture: 'x86_64', maca_version: '3.3.0.15', driver_version: '3.8.30', packages: { torch: '2.8.0+metax3.3.0.2', token: 'secret-package' }, image: { reference: 'https://user:secret@example.com/image', digest: 'not-a-digest' }, password: 'secret-environment', devices: [{ name: 'MetaX C500', memory_gib: 15.25, secret: 'secret-device' }] }));
  const value = await (await call('GET', '/local/v1/readiness')).json();
  assert.equal(value.heartbeat.registration, null); assert.equal(value.heartbeat.local_heartbeat, 'disabled');
  assert.equal(value.heartbeat.scope, 'remote_task'); assert.equal(value.heartbeat.scheduler, 'remote_runner');
  assert.equal(value.heartbeat.scheduler_live_status, 'not_connected'); assert.equal(value.agent.status, 'unknown');
  assert.equal(value.environment.packages.torch, '2.8.0+metax3.3.0.2'); assert.equal(value.environment.image.reference, null); assert.equal(value.environment.image.digest, null);
  assert.doesNotMatch(JSON.stringify(value), /secret-|user:secret|password|token/);
});

test('镜像预检拒绝畸形结构，合成数据不能派发且不保存输入或改变配置', async t => {
  let mockCalls = 0;
  const mockPlane = { ...mock, async request() { mockCalls++; throw new Error('预检不能访问控制面'); } };
  const initial = { version: 1, mode: 'legacy', target_url: 'http://127.0.0.1:1', connections: [] };
  const { call, dataDir, bridge } = await fixture(t, initial, mockPlane);
  const configBefore = await readFile(path.join(dataDir, 'bridge-config.json'), 'utf8');
  for (const body of [null, [], {}, { project: [], image: {}, worker: {} }, { project: {}, image: {}, worker: {}, compatibility_rules: {} }]) {
    const response = await call('POST', '/local/v1/images/check', body);
    assert.equal(response.status, 422); assert.equal((await response.json()).error.code, 'IMAGE_CHECK_INPUT_INVALID');
  }
  const example = JSON.parse(await readFile('docs/image-compatibility.example.json', 'utf8'));
  const response = await call('POST', '/local/v1/images/check', example);
  assert.equal(response.status, 200); const result = await response.json();
  assert.equal(result.synthetic, true); assert.equal(result.execution_allowed, false); assert.equal(result.dispatch_authorized, false);
  assert.equal(result.evidence_scope, 'supplied_metadata_only'); assert.equal(mockCalls, 0);
  assert.equal(bridge.settings().mode, 'legacy'); assert.equal(bridge.settings().version, 1);
  assert.equal(await readFile(path.join(dataDir, 'bridge-config.json'), 'utf8'), configBefore);
});
test('配置保存检查版本、幂等与秘密输入，重复请求不再次修改版本', async t => {
  const { call } = await fixture(t);
  const body = { mode: 'mock', target_url: '', expected_version: 1 };
  const a = await call('POST', '/local/v1/settings', body); assert.equal(a.status, 200); assert.equal((await a.json()).version, 2);
  const b = await call('POST', '/local/v1/settings', body); assert.equal(b.status, 200); assert.equal((await b.json()).version, 2);
  assert.equal((await call('POST', '/local/v1/settings', { ...body, mode: 'legacy' })).status, 409);
  assert.equal((await call('POST', '/local/v1/settings', body, { 'Idempotency-Key': 'different-old-version' })).status, 409);
  const secret = await call('POST', '/local/v1/connections', { transport: 'ssh', host: 'example.com', username: 'user', password: 'do-not-store' });
  assert.equal(secret.status, 422); assert.equal((await secret.json()).error.code, 'SECRET_INPUT_UNSUPPORTED');
});
test('SSH 连接未核实指纹时不能连接，也不能凭空信任指纹', async t => {
  const { call } = await fixture(t);
  const response = await call('POST', '/local/v1/connections', { transport: 'ssh', host: 'example.com', username: 'root+vm-test', port: 22 });
  assert.equal(response.status, 201); const item = await response.json();
  const connected = await call('POST', `/local/v1/connections/${item.id}/connect`, { expected_version: item.version });
  assert.equal(connected.status, 409); assert.equal((await connected.json()).error.code, 'HOST_KEY_UNVERIFIED');
  assert.equal((await call('POST', `/local/v1/connections/${item.id}/trust`, { expected_version: item.version, observed_fingerprint: 'fake', verification_note: 'fake' })).status, 422);
});
test('控制面地址拒绝URL凭据、远程明文与重定向；HTML 200不是 API 成功', async () => {
  assert.throws(() => validateTarget('https://user:secret@example.com'));
  assert.throws(() => validateTarget('http://example.com'));
  assert.throws(() => validateTarget('file:///etc/passwd'));
  assert.equal(validateTarget('http://127.0.0.1:8000'), 'http://127.0.0.1:8000');
  const adapter = new V1ControlPlaneAdapter('https://example.com', { fetchImpl: async () => new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }) });
  await assert.rejects(adapter.request({ path: '/api/v1/capabilities' }), e => e.code === 'UPSTREAM_PROTOCOL_ERROR');
});
test('SSH 仅将当前明确核实的指纹写入专用 known_hosts；转发目标拒绝任意主机与命令', async t => {
  const initial = { version: 1, mode: 'mock', target_url: '', connections: [{ id: 'test-pinned-host', version: 2, transport: 'ssh', label: 'test', host: 'example.com', port: 2222, username: 'test', status: 'blocked_host_key_changed', trust_status: 'changed', observed_fingerprint: 'SHA256:CURRENT', trusted_fingerprint: 'SHA256:OLD', observed_key: 'ssh-ed25519 QUJDREVGR0g=', control_plane_target: '127.0.0.1:8000' }] };
  const { call, dataDir } = await fixture(t, initial);
  const trusted = await call('POST', '/local/v1/connections/test-pinned-host/trust', { expected_version: 2, observed_fingerprint: 'SHA256:CURRENT', verification_note: '测试中通过独立管理员渠道核实' });
  assert.equal(trusted.status, 200); const value = await trusted.json(); assert.equal(value.trusted_fingerprint, 'SHA256:CURRENT'); assert.equal(value.trusted_key, undefined);
  assert.equal(await readFile(path.join(dataDir, 'test-pinned-host.known_hosts'), 'utf8'), '[example.com]:2222 ssh-ed25519 QUJDREVGR0g=\n');
  for (const target of ['example.org:8000', 'localhost:65536', '127.0.0.1:8000;whoami']) {
    const response = await call('POST', '/local/v1/connections', { transport: 'ssh', host: 'example.com', username: 'test', control_plane_target: target }, { 'Idempotency-Key': 'unsafe-target-' + target }); assert.equal(response.status, 422);
  }
});
test('Legacy 显式映射旧候选，并将云/发布/消息授权能力设为不可用', async () => {
  const paths = [];
  const adapter = new LegacyControlPlaneAdapter('https://example.com', { fetchImpl: async url => { paths.push(url); return Response.json({ candidates: [{ id: 'candidate-1', repo_url: 'https://github.com/a/b', title: 'b', score: 75 }] }); } });
  const caps = (await adapter.request({ path: '/api/v1/capabilities' })).body;
  assert.equal(caps.capabilities.cloud_power.status, 'unavailable'); assert.equal(caps.capabilities.gitlink_push.status, 'unavailable'); assert.equal(caps.event_transport, 'polling');
  const projects = (await adapter.request({ path: '/api/v1/projects' })).body.items;
  assert.equal(projects[0].execution_support, 'plan_only'); assert.equal(projects[0].repository_url, 'https://github.com/a/b'); assert.match(paths[0], /\/api\/discovery$/);
  await assert.rejects(adapter.request({ method: 'POST', path: '/api/v1/publications', body: {} }), e => e.code === 'LEGACY_CAPABILITY_UNAVAILABLE');
});

test('Legacy 保留来源证据与运行关联，不把排队/未知阶段改成构建成功', async () => {
  const payloads = {
    '/api/discovery': { candidates: [{ candidate_id: 'c-7', title: 'RMSNorm', repository: 'upstream/rmsnorm', url: 'https://example.com/upstream/rmsnorm', commit: 'abc123', observed_at: '2026-11-16T01:00:00Z', screening: { score: 81, reasons: ['limited operator scope'], category: 'operator' }, resources: { estimated_tier_gib: 16 } }] },
    '/api/state': { runs: [{ id: 'r-1', candidate_id: 'c-7', status: 'queued' }, { id: 'r-2', status: 'running', stage: 'benchmarking', result: { note: 'historical report' } }, { id: 'r-3', status: 'unknown_old_state' }] },
    '/api/runs/r-1': { run: { id: 'r-1', candidate_id: 'c-7', status: 'queued' }, events: [{ at: '2026-11-16T01:00:00Z', stage: 'queued', message: 'queued in legacy slot', seq: 9 }] },
    '/api/assets': { assets: [{ asset_id: 'a-1', name: 'small-model', hash: 'abcd' }] },
    '/api/knowledge/search': { results: [{ title: 'MACA', snippet: 'source text', commit: 'abc123' }] }
  };
  const urls = [];
  const adapter = new LegacyControlPlaneAdapter('https://example.com', { fetchImpl: async (value, opts) => { const url = new URL(value); urls.push(url); assert.equal(opts.method, 'GET'); return Response.json(payloads[url.pathname]); } });
  const project = (await adapter.request({ path: '/api/v1/projects' })).body.items[0];
  assert.equal(project.id, 'c-7'); assert.equal(project.source_observed_at, '2026-11-16T01:00:00Z');
  assert.equal(project.category, 'operator'); assert.equal(project.score, 81); assert.deepEqual(project.score_reasons, ['limited operator scope']);
  assert.equal(project.resource_hints.estimated_tier_gib, 16); assert.equal(project.provenance[0].kind, 'source_reported'); assert.equal(project.demo, false);
  const runs = (await adapter.request({ path: '/api/v1/runs' })).body.items;
  assert.equal(runs[0].status, 'queued'); assert.equal(runs[0].project_id, 'c-7');
  assert.equal(runs[1].status, 'benchmarking'); assert.equal(runs[1].result.note, 'historical report');
  assert.equal(runs[2].status, 'unknown_old_state'); assert.equal(runs[1].evidence_source, 'legacy_report_not_revalidated');
  const detail = (await adapter.request({ path: '/api/v1/runs/r-1' })).body;
  assert.equal(detail.project_id, 'c-7'); assert.equal(detail.logs[0].message, 'queued in legacy slot'); assert.equal(detail.logs[0].sequence, 9);
  const artifacts = (await adapter.request({ path: '/api/v1/runs/r-1/artifacts' })).body;
  assert.equal(artifacts.unavailable, true); assert.deepEqual(artifacts.items, []); assert.match(artifacts.reason, /ZIP/);
  const model = (await adapter.request({ path: '/api/v1/models' })).body.items[0]; assert.equal(model.id, 'a-1'); assert.equal(model.sha256, 'abcd'); assert.equal(model.revision, null);
  const knowledge = (await adapter.request({ path: '/api/v1/knowledge/search', query: new URLSearchParams({ q: 'RMSNorm + MACA' }) })).body;
  assert.equal(knowledge.results[0].title, 'MACA'); assert.equal(knowledge.items[0].excerpt, 'source text'); assert.equal(knowledge.items[0].version, 'abc123'); assert.equal(urls.at(-1).searchParams.get('q'), 'RMSNorm + MACA');
});

test('Legacy 健康接口只暴露白名单环境快照，显存不映射为 Worker 实时容量', async () => {
  const payloads = {
    '/api/health': { ok: false, version: '0.1.0', token: 'secret-health-token' },
    '/api/state': { model: 'gpt-6.1', executor: 'Codex CLI', agent_status: 'error', password: 'secret-state-password', environment: {
      python: '3.10.10', os: 'Linux', packages: { torch: '2.8.0+metax3.3.0.2', triton: '3.0.0+metax3.3.0.2', private_index_token: 'secret-package-token' },
      captured_at: '2026-11-16T08:44:17.441173+00:00', maca: '3.3.0.15', driver: '3.8.30', codex_installed: true, fingerprint: '85068273314e343a', is_metax: true,
      devices: [{ index: 0, name: 'MetaX C500', memory_gib: 15.25, capability: [8, 0], available_gib: 15, total_gib: 64, api_key: 'secret-device-key' }],
      ssh_password: 'secret-environment-password'
    } }
  };
  const adapter = new LegacyControlPlaneAdapter('https://example.com', { fetchImpl: async (value, options) => { assert.equal(options.method, 'GET'); return Response.json(payloads[new URL(value).pathname]); } });
  const health = (await adapter.request({ path: '/api/v1/health' })).body, env = health.legacy_environment;
  assert.equal(health.ok, false); assert.equal(health.version, '0.1.0');
  assert.equal(env.source, '/api/state.environment'); assert.equal(env.captured_at, '2026-11-16T08:44:17.441Z');
  assert.equal(env.model, 'gpt-6.1'); assert.equal(env.executor, 'Codex CLI'); assert.equal(env.agent_status, 'error');
  assert.deepEqual(env.devices, [{ index: 0, name: 'MetaX C500', memory_gib: 15.25, capability: [8, 0] }]);
  assert.equal(env.packages.torch, '2.8.0+metax3.3.0.2'); assert.equal(env.codex_installed, true);
  assert.doesNotMatch(JSON.stringify(health), /secret-|available_gib|total_gib|ssh_password/);
  assert.deepEqual((await adapter.request({ path: '/api/v1/workers' })).body.items, []);
});

test('Legacy 缺失或无效环境不伪造采集时间与容量，读取失败保留健康结果', async () => {
  let state = {}, fail = false;
  const adapter = new LegacyControlPlaneAdapter('https://example.com', { fetchImpl: async value => {
    if (new URL(value).pathname === '/api/health') return Response.json({ ok: true, version: '0.1.0' });
    return fail ? Response.json({ error: { message: 'secret-upstream-detail' } }, { status: 503 }) : Response.json(state);
  } });
  assert.equal((await adapter.request({ path: '/api/v1/health' })).body.legacy_environment, null);
  state = { environment: { captured_at: 'invalid', packages: { torch: { token: 'secret' } }, devices: [{ index: -1, memory_gib: -5, capability: [8, '0'] }, { memory_gib: '16' }] } };
  const env = (await adapter.request({ path: '/api/v1/health' })).body.legacy_environment;
  assert.equal(env.captured_at, null); assert.equal(env.packages.torch, null); assert.equal(env.devices[0].index, null);
  assert.equal(env.devices[0].memory_gib, null); assert.equal(env.devices[0].capability, null); assert.equal(env.devices[1].memory_gib, null);
  fail = true;
  const health = (await adapter.request({ path: '/api/v1/health' })).body;
  assert.equal(health.ok, true); assert.equal(health.legacy_environment, null); assert.equal(health.legacy_environment_error.code, 'LEGACY_ENVIRONMENT_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(health), /secret-upstream-detail/);
});
