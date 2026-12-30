import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DEFAULT_WATCHDOG_POLICY, assessAgentHealth, assessRecovery, CheckpointStore } from '../backend/agent-watchdog.mjs';

const now = Date.parse('2026-11-17T12:00:00Z');
const ago = seconds => new Date(now - seconds * 1000).toISOString();
const later = seconds => new Date(now + seconds * 1000).toISOString();
const hash = digit => 'sha256:' + digit.repeat(64);
const snapshot = () => ({ execution_state: 'running', process_alive: true, last_heartbeat_at: ago(10), last_progress_at: ago(30) });
const checkpoint = () => ({ schema_version: 'agent-checkpoint-1', checkpoint_id: 'cp-1', revision: 1, task_id: 'task-1', attempt_id: 'attempt-1', task_digest: hash('a'), source_commit: 'c'.repeat(40), image_digest: hash('b'), environment_fingerprint: 'env-1', policy_version: 1, strategy_version: null, created_at: ago(60), execution_state: 'interrupted', stage: 'analyze', progress_id: 'step-1', completed_step_ids: ['read-task'], artifact_ids: ['artifact-1'] });
const canonical = value => JSON.stringify(value, (_, item) => item !== null && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
function recovery() {
  const cp = checkpoint();
  return {
    health: assessAgentHealth({ ...snapshot(), process_alive: false }, { now }),
    checkpoint: { checkpoint: cp, sha256: 'sha256:' + createHash('sha256').update(canonical(cp)).digest('hex'), verified: true },
    task: { ...cp, previous_attempt_id: 'attempt-1', attempt_id: 'attempt-2', max_attempts: 3, recovery_pending: true },
    authorization: { resume_allowed: true, execution_allowed: true, task_digest: cp.task_digest, policy_version: 1, expires_at: later(300), budget_remaining: 5 },
    writer: { stopped: true, previous_attempt_id: 'attempt-1', fencing_token: 1 },
    lease: { lease_id: 'lease-2', state: 'active', task_id: 'task-1', attempt_id: 'attempt-2', task_digest: cp.task_digest, fencing_token: 2, expires_at: later(90), cancel_requested: false },
    retry: { restarts_used: 0, attempts_used: 1 }
  };
}

test('15-minute inspections do not replace short worker heartbeats, and a live PID is not proof of progress', () => {
  assert.equal(DEFAULT_WATCHDOG_POLICY.inspection_interval_seconds, 900);
  const healthy = assessAgentHealth(snapshot(), { now });
  assert.equal(healthy.status, 'healthy');
  assert.equal(Date.parse(healthy.next_inspection_at) - now, 900000);
  assert.equal(assessAgentHealth({ ...snapshot(), last_heartbeat_at: ago(61) }, { now }).status, 'lost');
  const stalled = assessAgentHealth({ ...snapshot(), last_progress_at: ago(1801) }, { now });
  assert.equal(stalled.status, 'stalled'); assert.equal(stalled.process_alive, true);
  assert.equal(assessAgentHealth({ ...snapshot(), last_progress_at: null }, { now }).status, 'unknown');
  assert.equal(assessAgentHealth({}, { now }).status, 'unknown');
});

test('intentional waits and bounded long operations are not restarted as hangs', () => {
  for (const execution_state of ['waiting_decision', 'waiting_approval', 'paused', 'queued', 'retry_wait', 'cancelling']) assert.equal(assessAgentHealth({ execution_state, process_alive: false }, { now }).status, 'blocked');
  for (const execution_state of ['completed', 'failed', 'cancelled', 'idle']) assert.equal(assessAgentHealth({ execution_state }, { now }).status, 'terminal');
  assert.equal(assessAgentHealth({ ...snapshot(), last_progress_at: ago(3600), progress_deadline_at: later(600) }, { now }).status, 'healthy');
  assert.equal(assessAgentHealth({ ...snapshot(), last_progress_at: ago(3600), progress_deadline_at: ago(1) }, { now }).status, 'stalled');
  assert.equal(assessAgentHealth({ ...snapshot(), last_progress_at: ago(3600), progress_deadline_at: 'invalid' }, { now }).status, 'unknown');
  assert.equal(assessAgentHealth({ ...snapshot(), last_heartbeat_at: later(31) }, { now }).status, 'unknown');
  assert.equal(assessAgentHealth({ ...snapshot(), last_heartbeat_at: '2026-02-31T00:00:00Z' }, { now }).status, 'unknown');
});

test('missing or unknown execution states fail closed; legacy approval waits remain blocked despite fresh liveness', () => {
  for (const execution_state of [undefined, null, '', 'waiting_for_magic', 'interrupted', 17, {}]) {
    for (const process_alive of [true, false]) {
      const health = assessAgentHealth({ ...snapshot(), execution_state, process_alive }, { now });
      assert.equal(health.status, 'unknown');
      assert.deepEqual(health.reason_codes, ['EXECUTION_STATE_UNRECOGNIZED']);
      const proposal = assessRecovery({ ...recovery(), health }, { now });
      assert.equal(proposal.status, 'needs_decision'); assert.equal(proposal.recovery_key, null);
    }
  }
  for (const execution_state of ['running', 'provisioning', 'preparing', 'building', 'smoke_testing', 'validating', 'benchmarking']) {
    assert.equal(assessAgentHealth({ ...snapshot(), execution_state }, { now }).status, 'healthy');
  }
  const legacyWait = assessAgentHealth({ ...snapshot(), execution_state: 'waiting_approval' }, { now });
  assert.equal(legacyWait.status, 'blocked');
  assert.equal(assessRecovery({ ...recovery(), health: legacyWait }, { now }).status, 'not_required');
});

test('recovery requires a new fenced writer, frozen inputs, valid authorization and budget; proposal is idempotent and never executes', () => {
  const input = recovery(), result = assessRecovery(input, { now });
  assert.equal(result.status, 'resume_eligible'); assert.equal(result.execute, false);
  assert.match(result.recovery_key, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(assessRecovery(input, { now }), result);
  const mutate = [
    x => { x.writer.stopped = false; }, x => { delete x.writer.fencing_token; },
    x => { x.lease.fencing_token = 1; }, x => { x.lease.expires_at = later(30); },
    x => { delete x.lease.cancel_requested; }, x => { x.lease.attempt_id = 'attempt-1'; },
    x => { x.authorization.resume_allowed = false; }, x => { x.authorization.expires_at = ago(1); },
    x => { x.authorization.budget_remaining = null; }, x => { x.task.image_digest = hash('d'); },
    x => { x.task.source_commit = 'e'.repeat(40); }, x => { x.task.attempt_id = 'attempt-1'; },
    x => { x.checkpoint.verified = false; }, x => { x.checkpoint.checkpoint.stage = 'changed'; },
    x => { x.retry.restarts_used = 2; }, x => { x.retry.attempts_used = 3; },
    x => { x.retry.not_before = later(5); }, x => { x.health.status = 'unknown'; },
    x => { x.health.checked_at = ago(901); }, x => { x.task.recovery_pending = false; }
  ];
  for (const change of mutate) {
    const altered = structuredClone(input); change(altered);
    const rejected = assessRecovery(altered, { now });
    assert.equal(rejected.status, 'needs_decision'); assert.equal(rejected.execute, false); assert.equal(rejected.recovery_key, null);
  }
  assert.equal(assessRecovery({ health: { status: 'blocked' } }, { now }).status, 'not_required');
});

test('checkpoint store preserves immutable revisions, accepts exact replay and detects tampering', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mx-watchdog-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new CheckpointStore({ directory, taskId: 'task-1', attemptId: 'attempt-1' });
  assert.equal(await store.read(), null);
  const first = await store.write(checkpoint());
  assert.deepEqual(await store.read(), first); assert.deepEqual(await store.write(checkpoint()), first);
  await assert.rejects(store.write({ ...checkpoint(), stage: 'other' }), { code: 'CHECKPOINT_REVISION_CONFLICT' });
  await assert.rejects(store.write({ ...checkpoint(), revision: 3 }), { code: 'CHECKPOINT_REVISION_CONFLICT' });
  const second = await store.write({ ...checkpoint(), checkpoint_id: 'cp-2', revision: 2, progress_id: 'step-2' });
  assert.equal((await store.read()).sha256, second.sha256);
  assert.equal(JSON.parse(await fs.readFile(path.join(store.directory, 'checkpoint-1.json'), 'utf8')).progress_id, 'step-1');
  await fs.writeFile(path.join(store.directory, 'checkpoint-2.json'), '{}');
  await assert.rejects(store.read(), { code: 'CHECKPOINT_CORRUPT' });
});

test('checkpoint writer contention, leftover locks and identity mismatches fail closed', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mx-watchdog-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new CheckpointStore({ directory, taskId: 'task-1', attemptId: 'attempt-1' });
  await store.prepare();
  await fs.writeFile(path.join(store.directory, '.writer.lock'), 'host-reconciliation-required');
  await assert.rejects(store.write(checkpoint()), { code: 'CHECKPOINT_WRITER_BUSY' });
  assert.equal(await fs.readFile(path.join(store.directory, '.writer.lock'), 'utf8'), 'host-reconciliation-required');
  await assert.rejects(store.write({ ...checkpoint(), task_id: 'another-task' }), { code: 'CHECKPOINT_IDENTITY_MISMATCH' });
  await assert.rejects(store.write({ ...checkpoint(), command: 'not-accepted' }), { code: 'INVALID_CHECKPOINT' });
  assert.throws(() => new CheckpointStore({ directory, taskId: '../escape', attemptId: 'attempt-1' }), { code: 'INVALID_CHECKPOINT_PATH' });
});

test('checkpoint orphan publication can be retried only when immutable bytes match', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mx-watchdog-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new CheckpointStore({ directory, taskId: 'task-1', attemptId: 'attempt-1' });
  await store.prepare();
  await fs.writeFile(path.join(store.directory, 'checkpoint-1.json'), canonical(checkpoint()));
  assert.equal((await store.write(checkpoint())).verified, true);
  await fs.writeFile(path.join(store.directory, 'checkpoint-2.json'), '{}');
  await assert.rejects(store.write({ ...checkpoint(), revision: 2 }), { code: 'CHECKPOINT_REVISION_CONFLICT' });
});
