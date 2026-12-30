import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMockControlPlane, actionDigest } from '../backend/mock.mjs';

const get = async (api, path) => (await api.request({ method: 'GET', path: `/api/v1${path}`, query: new URLSearchParams() })).body;
const write = (api, method, path, body, key = randomUUID()) => api.request({ method, path: `/api/v1${path}`, body, idempotencyKey: key });
const pending = async api => (await get(api, '/decisions')).items.find(d => d.status === 'pending');
const resolution = d => ({ expected_version: d.version, action_digest: d.action_digest, client_message_id: randomUUID(), option_id: 'approve_once' });

test('v1 Mock: estimates choose actual available memory rather than nominal 16 GiB', async () => {
  const api = await createMockControlPlane();
  const estimates = (await get(api, '/estimates')).items;
  assert.equal(estimates.find(e => e.project_id === 'project_rmsnorm').recommended_tier_gib, 16);
  const prompt = estimates.find(e => e.project_id === 'project_prompt');
  assert.equal(prompt.memory_gib.required_with_headroom, 15.3);
  assert.equal(prompt.recommended_tier_gib, 32);
  assert.equal(prompt.candidates.find(c => c.tier_gib === 16).decision, 'insufficient');
  assert.equal(prompt.candidates.find(c => c.tier_gib === 64).decision, 'unavailable');
});

test('v1 Mock: canonical plan constraints honor selected tiers and Worker, with legacy input compatibility', async () => {
  const api = await createMockControlPlane();
  const estimates = (await get(api, '/estimates')).items;
  const rms = estimates.find(e => e.project_id === 'project_rmsnorm');
  const base = { project_id: rms.project_id, estimate_id: rms.id, policy_version: 3, adapter: { id: 'rmsnorm_maca_v1', version: 'demo-1' }, benchmark_profile: 'independent-v1' };
  const plan = (await write(api, 'POST', '/plans', { ...base, resource_constraints: { allowed_tiers_gib: [32], max_gpus: 1, preferred_worker_id: 'worker_32', prefer_existing: true, max_cost: { currency: 'CNY', amount_minor: 2500 } } })).body;
  assert.equal(plan.resource_constraints.tier_gib, 32); assert.equal(plan.worker_id, 'worker_32'); assert.equal(plan.selected_worker_id, 'worker_32');
  assert.deepEqual(plan.adapter, base.adapter); assert.equal(plan.budget.amount_minor, 2500);
  const smallest = (await write(api, 'POST', '/plans', { ...base, resource_constraints: { allowed_tiers_gib: [32, 16], max_gpus: 1 } })).body;
  assert.equal(smallest.resource_constraints.tier_gib, 16);
  const legacy = (await write(api, 'POST', '/plans', { ...base, adapter: 'rmsnorm_maca_v1', resource_constraints: { tier_gib: 32 } })).body;
  assert.equal(legacy.resource_constraints.tier_gib, 32); assert.deepEqual(legacy.adapter, base.adapter);
  const count = (await get(api, '/plans')).items.length;
  for (const change of [
    { resource_constraints: { allowed_tiers_gib: [32], preferred_worker_id: 'worker_16' } },
    { resource_constraints: { allowed_tiers_gib: [16], tier_gib: 32 } },
    { resource_constraints: { allowed_tiers_gib: [16], max_gpus: 2 } },
    { resource_constraints: { allowed_tiers_gib: [16], max_cost: { currency: 'CNY', amount_minor: 500 } } },
    { adapter: { id: 'rmsnorm_maca_v1', version: 'unknown' } }
  ]) await assert.rejects(write(api, 'POST', '/plans', { ...base, ...change }), e => e.status === 422);
  const prompt = estimates.find(e => e.project_id === 'project_prompt');
  await assert.rejects(write(api, 'POST', '/plans', { project_id: prompt.project_id, estimate_id: prompt.id, policy_version: 3, resource_constraints: { allowed_tiers_gib: [16] } }), e => e.code === 'RESOURCE_INSUFFICIENT');
  assert.equal((await get(api, '/plans')).items.length, count, 'invalid constraints never leave partial frozen plans');
});

test('v1 Mock: evidence uses canonical accelerated outcome and retry cannot overreserve daily budget', async () => {
  const api = await createMockControlPlane();
  assert.equal((await get(api, '/runs/run_rmsnorm')).result.outcome, 'accelerated');
  const queued = await get(api, '/runs/run_queued');
  await write(api, 'POST', `/runs/${queued.id}/actions`, { expected_version: queued.version, action: 'cancel' });
  const cancelled = await get(api, `/runs/${queued.id}`);
  const policy = await get(api, '/policies/active');
  await write(api, 'PUT', '/policies/active', { ...policy, expected_version: policy.version, budget: { ...policy.budget, per_run_minor: 1200, daily_minor: 1200 } });
  await assert.rejects(write(api, 'POST', `/runs/${queued.id}/actions`, { expected_version: cancelled.version, action: 'retry' }), e => e.code === 'DAILY_BUDGET_EXCEEDED');
  assert.deepEqual(await get(api, `/runs/${queued.id}`), cancelled);
});

test('v1 Mock: downloaded artifact bytes match frozen digests, and altered or legacy content is rejected', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mxpilot-artifact-test-'));
  try {
    const stateFile = path.join(directory, 'state.json');
    let api = await createMockControlPlane({ stateFile });
    const artifacts = (await get(api, '/runs/run_rmsnorm/artifacts')).items;
    assert.equal(artifacts.length, 5);
    for (const artifact of artifacts) {
      const ticket = (await write(api, 'POST', `/artifacts/${artifact.id}/download-ticket`, {})).body;
      assert.match(ticket.content, /Mock/);
      assert.equal(createHash('sha256').update(ticket.content, 'utf8').digest('hex'), artifact.sha256);
      assert.equal(Buffer.byteLength(ticket.content, 'utf8'), artifact.size_bytes);
      assert.equal(ticket.content, artifact.content);
    }
    const manifest = artifacts.find(a => a.kind === 'manifest');
    assert.equal((await get(api, '/runs/run_rmsnorm')).artifact_manifest_digest, manifest.sha256);
    const manifestData = JSON.parse(manifest.content);
    assert.equal(manifestData.artifacts.length, 4);
    for (const entry of manifestData.artifacts) assert.equal(entry.sha256, artifacts.find(a => a.id === entry.id).sha256);
    const persisted = JSON.parse(await readFile(stateFile, 'utf8'));
    const changed = persisted.artifacts.find(a => a.id === artifacts[0].id);
    changed.content += 'tampered';
    const legacy = persisted.artifacts.find(a => a.id === artifacts[1].id), historicalDigest = legacy.sha256;
    delete legacy.content;
    await writeFile(stateFile, JSON.stringify(persisted));
    api = await createMockControlPlane({ stateFile });
    await assert.rejects(write(api, 'POST', `/artifacts/${changed.id}/download-ticket`, {}), e => e.status === 409 && e.code === 'ARTIFACT_DIGEST_MISMATCH');
    await assert.rejects(write(api, 'POST', `/artifacts/${legacy.id}/download-ticket`, {}), e => e.status === 409 && e.code === 'LEGACY_ARTIFACT_CONTENT_UNAVAILABLE');
    assert.equal((await get(api, '/runs/run_rmsnorm/artifacts')).items.find(a => a.id === legacy.id).sha256, historicalDigest);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('v1 Mock: completed runs retain the dispatched environment after GPU lease release', async () => {
  const api = await createMockControlPlane();
  const worker = (await get(api, '/workers')).items.find(w => w.id === 'worker_16');
  await api.demo('advance');
  const dispatched = await get(api, '/runs/run_queued');
  assert.equal(dispatched.worker_id, 'worker_16');
  assert.equal(dispatched.environment.worker_id, worker.id);
  assert.equal(dispatched.environment.name, worker.name);
  assert.equal(dispatched.environment.maca_version, worker.maca_version);
  assert.equal(dispatched.environment.environment_fingerprint, worker.environment_fingerprint);
  assert.deepEqual(dispatched.environment.gpus, worker.gpus);
  for (let i = 0; i < 6; i++) await api.demo('advance');
  const completed = await get(api, '/runs/run_queued');
  assert.equal(completed.status, 'completed'); assert.equal(completed.worker_id, null); assert.equal(completed.lease_id, null);
  assert.deepEqual(completed.environment, dispatched.environment);
  const benchmark = (await get(api, '/runs/run_queued/artifacts')).items.find(a => a.kind === 'benchmark');
  assert.deepEqual(JSON.parse(benchmark.content).environment, completed.environment);
});

test('v1 Mock: idempotency is durable, changed payload conflicts, and rejects missing keys', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mxpilot-mock-test-'));
  try {
    const stateFile = path.join(directory, 'state.json');
    let api = await createMockControlPlane({ stateFile });
    const body = { queries: ['rmsnorm'], providers: ['github'], execution_site: 'control_plane' };
    const original = await write(api, 'POST', '/discovery/scans', body, 'stable-scan-key');
    api = await createMockControlPlane({ stateFile });
    assert.deepEqual(await write(api, 'POST', '/discovery/scans', body, 'stable-scan-key'), original);
    assert.equal((await get(api, '/discovery/scans')).items.length, 1);
    await assert.rejects(write(api, 'POST', '/discovery/scans', { ...body, queries: ['different'] }, 'stable-scan-key'), e => e.status === 409 && e.code === 'IDEMPOTENCY_CONFLICT');
    await assert.rejects(api.request({ method: 'POST', path: '/api/v1/discovery/scans', body }), e => e.status === 400);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('v1 Mock: free text cannot authorize; digest, version and expiry are enforced', async () => {
  const api = await createMockControlPlane();
  const d = await pending(api);
  assert.match(d.action_digest, /^[0-9a-f]{64}$/);
  assert.equal(d.action_digest, actionDigest(d.action));
  await write(api, 'POST', `/threads/${d.thread_id}/messages`, { client_message_id: randomUUID(), text: '好的，请继续', attachments: [] });
  assert.equal((await pending(api)).status, 'pending');
  assert.equal((await get(api, `/runs/${d.run_id}`)).status, 'waiting_decision');
  await assert.rejects(write(api, 'POST', `/decisions/${d.id}/resolve`, { ...resolution(d), action_digest: 'fake' }), e => e.status === 409 && e.code === 'ACTION_CHANGED');
  await write(api, 'POST', `/decisions/${d.id}/resolve`, { ...resolution(d), option_id: 'defer' });
  const deferred = await pending(api);
  assert.equal(deferred.status, 'pending');
  assert.equal(deferred.version, d.version + 1);
  await assert.rejects(write(api, 'POST', `/decisions/${d.id}/resolve`, resolution(d)), e => e.status === 409);
  await api.demo('expire_decision');
  const expired = await pending(api);
  await assert.rejects(write(api, 'POST', `/decisions/${expired.id}/resolve`, resolution(expired)), e => e.status === 409 && e.code === 'DECISION_EXPIRED');
  assert.equal((await get(api, `/runs/${d.run_id}`)).status, 'waiting_decision');
});

test('v1 Mock: approve only once creates immutable new plan; reject releases the blocked run', async () => {
  const api = await createMockControlPlane();
  const d = await pending(api), before = await get(api, `/runs/${d.run_id}`), oldPlan = await get(api, `/plans/${before.plan_id}`);
  const body = resolution(d), first = await write(api, 'POST', `/decisions/${d.id}/resolve`, body, 'approve-once');
  assert.deepEqual(await write(api, 'POST', `/decisions/${d.id}/resolve`, body, 'approve-once'), first);
  const after = await get(api, `/runs/${d.run_id}`);
  assert.equal(after.status, 'queued');
  assert.notEqual(after.plan_id, oldPlan.id);
  assert.deepEqual(await get(api, `/plans/${oldPlan.id}`), oldPlan);
  assert.equal((await get(api, `/plans/${after.plan_id}`)).resource_constraints.tier_gib, 32);
  await assert.rejects(write(api, 'POST', `/decisions/${d.id}/resolve`, body), e => e.status === 409);
  const other = await createMockControlPlane(), rejected = await pending(other);
  await write(other, 'POST', `/decisions/${rejected.id}/resolve`, { ...resolution(rejected), option_id: 'reject' });
  const cancelled = await get(other, `/runs/${rejected.run_id}`);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.worker_id, null);
  assert.equal(cancelled.cost.reserved_minor, 0);
});

test('v1 Mock: quote changes invalidate old decisions and frozen plan dispatch', async () => {
  const api = await createMockControlPlane(), d = await pending(api);
  await api.demo('quote_changed');
  await assert.rejects(write(api, 'POST', `/decisions/${d.id}/resolve`, resolution(d)), e => e.status === 409);
  const current = await pending(api);
  assert.notEqual(current.action_digest, d.action_digest);
  assert.ok(current.version > d.version);
  const plans = (await get(api, '/plans')).items;
  const plan32 = plans.find(p => p.project_id === 'project_prompt');
  await assert.rejects(write(api, 'POST', '/batches', { plan_ids: [plan32.id], policy_version: 3, label: 'stale' }), e => e.status === 409);
});

test('v1 Mock: paused batch holds queued runs; cancellation waits for active lease acknowledgement', async () => {
  const api = await createMockControlPlane();
  const b = await get(api, '/batches/batch_queue');
  await write(api, 'POST', `/batches/${b.id}/actions`, { expected_version: b.version, action: 'pause' });
  await api.demo('advance');
  assert.equal((await get(api, '/runs/run_queued')).status, 'queued');
  const paused = await get(api, `/batches/${b.id}`);
  await write(api, 'POST', `/batches/${b.id}/actions`, { expected_version: paused.version, action: 'resume' });
  await api.demo('advance');
  const active = await get(api, '/runs/run_queued');
  assert.equal(active.status, 'provisioning');
  assert.equal(active.worker_id, 'worker_16');
  await write(api, 'POST', `/runs/${active.id}/actions`, { expected_version: active.version, action: 'cancel' });
  assert.equal((await get(api, `/runs/${active.id}`)).status, 'cancelling');
  await api.demo('advance');
  const final = await get(api, `/runs/${active.id}`);
  assert.equal(final.status, 'cancelled');
  assert.equal(final.lease_id, null);
  assert.equal(final.cost.reserved_minor, 0);
});

test('v1 Mock: lost workers preserve attempt history and duplicate/stale events cannot duplicate work', async () => {
  const api = await createMockControlPlane();
  await api.demo('advance');
  const before = await get(api, '/runs/run_queued');
  await api.demo('worker_lost');
  const lost = await get(api, '/runs/run_queued');
  assert.equal(lost.status, 'retry_wait');
  assert.equal(lost.attempts[0].attempt_id, before.attempt_id);
  assert.ok(lost.fencing_token > before.fencing_token);
  assert.notEqual(lost.attempt_id, before.attempt_id);
  const stale = await api.demo('stale_lease');
  assert.equal(stale.accepted, false);
  assert.deepEqual(await get(api, '/runs/run_queued'), lost);
  await api.demo('duplicate_event');
  const eventCount = api.eventsSince(0).length;
  assert.equal((await api.demo('duplicate_event')).duplicate_ignored, true);
  assert.equal(api.eventsSince(0).length, eventCount);
});

test('v1 Mock: publication retries reuse repository and freeze artifact digest', async () => {
  const api = await createMockControlPlane();
  const run = await get(api, '/runs/run_rmsnorm');
  const target = (await get(api, '/publish-targets')).items[0];
  const policy = await get(api, '/policies/active');
  const body = { run_id: run.id, target_id: target.id, artifact_manifest_digest: run.artifact_manifest_digest, policy_version: policy.version, mode: 'research_branch' };
  await assert.rejects(write(api, 'POST', '/publications', body), e => e.status === 403);
  const next = (await write(api, 'PUT', '/policies/active', { ...policy, expected_version: policy.version, publishing: { ...policy.publishing, enabled: true, target_id: target.id, auto_create_repo: true, auto_push_branch: true } })).body;
  await assert.rejects(write(api, 'POST', '/publications', { ...body, policy_version: next.version, artifact_manifest_digest: 'changed' }), e => e.status === 409);
  const created = await write(api, 'POST', '/publications', { ...body, policy_version: next.version });
  const pub = await get(api, `/publications/${created.body.resource_id}`);
  assert.equal(pub.repository_url, null);
  await api.demo('publish_failure');
  const failed = await get(api, `/publications/${pub.id}`);
  assert.equal(failed.stage, 'push_failed');
  await write(api, 'POST', `/publications/${pub.id}/retry`, { expected_version: failed.version });
  const recovered = await get(api, `/publications/${pub.id}`);
  assert.equal(recovered.repository_id, pub.repository_id);
  assert.equal(recovered.status, 'completed');
  assert.equal(recovered.artifact_manifest_digest, run.artifact_manifest_digest);
  assert.equal(recovered.repository_url, null, 'Mock must not fabricate a real published repository URL');
});

test('v1 Mock: unsupported repo execution and unsafe imports fail without partial mutation', async () => {
  const api = await createMockControlPlane();
  const count = (await get(api, '/projects')).items.length;
  await assert.rejects(write(api, 'POST', '/projects/import', { repository_url: 'https://github.com.evil.invalid/x/y' }), e => e.status === 422);
  await assert.rejects(write(api, 'POST', '/projects/import', { repository_url: 'https://secret@github.com/x/y' }), e => e.status === 422);
  assert.equal((await get(api, '/projects')).items.length, count);
  const project = (await get(api, '/projects')).items.find(p => p.id === 'project_flash');
  const estimateOp = await write(api, 'POST', '/estimates', { project_id: project.id, resolved_commit: project.resolved_commit });
  const plan = (await write(api, 'POST', '/plans', { project_id: project.id, estimate_id: estimateOp.body.resource_id, policy_version: 3 })).body;
  assert.equal(plan.status, 'analysis_only');
  const before = (await get(api, '/batches')).items.length;
  await assert.rejects(write(api, 'POST', '/batches', { plan_ids: [plan.id], policy_version: 3 }), e => e.status === 422 && e.code === 'ANALYSIS_ONLY');
  assert.equal((await get(api, '/batches')).items.length, before);
  await assert.rejects(write(api, 'POST', '/models/import', { local_path: '/data/models/demo' }), e => e.status === 422 && e.code === 'WORKER_REQUIRED');
});
