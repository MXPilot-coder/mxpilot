import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const DEFAULT_WATCHDOG_POLICY = Object.freeze({
  inspection_interval_seconds: 900,
  heartbeat_stale_after_seconds: 60,
  progress_stale_after_seconds: 1800,
  max_clock_skew_seconds: 30,
  recovery_min_lease_validity_seconds: 30,
  max_restarts: 2
});

export class WatchdogError extends Error {
  constructor(code, message) { super(message); this.name = 'WatchdogError'; this.code = code; }
}

const fail = (code, message) => { throw new WatchdogError(code, message); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const opaque = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value);
const directoryId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(value);
const digest = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const activeExecutionStates = new Set(['running', 'provisioning', 'preparing', 'building', 'smoke_testing', 'validating', 'benchmarking']);
const blockedExecutionStates = new Set(['waiting_decision', 'waiting_approval', 'paused', 'queued', 'retry_wait', 'cancelling']);
const terminalExecutionStates = new Set(['completed', 'failed', 'cancelled', 'idle']);
const sha256 = value => 'sha256:' + createHash('sha256').update(value).digest('hex');
const canonical = value => JSON.stringify(value, (_, item) => object(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const timestamp = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 19) === value.slice(0, 19) ? parsed : null;
};
const getNow = value => {
  const parsed = value === undefined ? Date.now() : value instanceof Date ? value.valueOf() : typeof value === 'number' ? value : timestamp(value);
  if (!Number.isFinite(parsed) || parsed < 0) fail('INVALID_TIME', 'Watchdog time must be a valid UTC timestamp or epoch milliseconds.');
  return parsed;
};
function getPolicy(overrides = {}) {
  if (!object(overrides)) fail('INVALID_POLICY', 'Watchdog policy must be an object.');
  for (const key of Object.keys(overrides)) if (!(key in DEFAULT_WATCHDOG_POLICY)) fail('INVALID_POLICY', 'Unknown watchdog policy field.');
  const policy = { ...DEFAULT_WATCHDOG_POLICY, ...overrides };
  for (const [key, value] of Object.entries(policy)) {
    if (!Number.isInteger(value) || value < (['max_restarts', 'max_clock_skew_seconds'].includes(key) ? 0 : 1) || value > 604800) fail('INVALID_POLICY', 'Watchdog policy limits must be bounded integers.');
  }
  if (policy.max_restarts > 5) fail('INVALID_POLICY', 'Automatic restart proposals are limited to five.');
  return policy;
}

/** Host-supplied observations only. This does not poll, send a heartbeat, or restart a process. */
export function assessAgentHealth(snapshot = {}, { now, policy: overrides } = {}) {
  const at = getNow(now), policy = getPolicy(overrides);
  if (!object(snapshot)) fail('INVALID_SNAPSHOT', 'Watchdog snapshot must be an object.');
  const heartbeatAt = timestamp(snapshot.last_heartbeat_at), progressAt = timestamp(snapshot.last_progress_at);
  const age = atMs => atMs === null ? null : Math.max(0, Math.floor((at - atMs) / 1000));
  const result = {
    status: 'unknown', process_alive: typeof snapshot.process_alive === 'boolean' ? snapshot.process_alive : null,
    heartbeat_age_seconds: age(heartbeatAt), progress_age_seconds: age(progressAt),
    checked_at: new Date(at).toISOString(), next_inspection_at: new Date(at + policy.inspection_interval_seconds * 1000).toISOString(),
    inspection_interval_seconds: policy.inspection_interval_seconds, reason_codes: [], recommended_action: 'verify_observations'
  };
  const finish = (status, reason, action) => ({ ...result, status, reason_codes: [reason], recommended_action: action });
  if (!activeExecutionStates.has(snapshot.execution_state) && !blockedExecutionStates.has(snapshot.execution_state) && !terminalExecutionStates.has(snapshot.execution_state)) return finish('unknown', 'EXECUTION_STATE_UNRECOGNIZED', 'verify_observations');
  if (terminalExecutionStates.has(snapshot.execution_state)) return finish('terminal', 'NO_ACTIVE_EXECUTION', 'none');
  if ([heartbeatAt, progressAt].some(value => value !== null && value > at + policy.max_clock_skew_seconds * 1000)) return finish('unknown', 'CLOCK_SKEW', 'verify_observations');
  // An intentional wait must not be mistaken for a hung agent and restarted into a restricted action.
  if (blockedExecutionStates.has(snapshot.execution_state)) return finish('blocked', 'INTENTIONAL_WAIT', 'preserve_checkpoint_and_wait');
  if (result.process_alive === false) return finish('lost', 'PROCESS_EXITED', 'reconcile_writer_before_recovery');
  if (heartbeatAt === null) return finish('unknown', 'HEARTBEAT_UNOBSERVED', 'verify_observations');
  if (result.heartbeat_age_seconds > policy.heartbeat_stale_after_seconds) return finish('lost', 'HEARTBEAT_STALE', 'reconcile_writer_before_recovery');
  if (result.process_alive === null) return finish('unknown', 'PROCESS_UNOBSERVED', 'verify_observations');
  if (progressAt === null) return finish('unknown', 'PROGRESS_UNOBSERVED', 'verify_observations');
  if (result.progress_age_seconds > policy.progress_stale_after_seconds) {
    const deadline = timestamp(snapshot.progress_deadline_at);
    if (snapshot.progress_deadline_at != null && deadline === null) return finish('unknown', 'INVALID_PROGRESS_DEADLINE', 'verify_observations');
    if (deadline !== null && deadline > at) return finish('healthy', 'BOUNDED_OPERATION_IN_PROGRESS', 'observe_until_deadline');
    return finish('stalled', 'PROGRESS_STALE', 'reconcile_writer_before_recovery');
  }
  return finish('healthy', 'HEARTBEAT_AND_PROGRESS_FRESH', 'observe');
}

const checkpointFields = new Set(['schema_version', 'checkpoint_id', 'revision', 'task_id', 'attempt_id', 'task_digest', 'source_commit', 'image_digest', 'environment_fingerprint', 'policy_version', 'strategy_version', 'created_at', 'execution_state', 'stage', 'progress_id', 'completed_step_ids', 'artifact_ids']);
function validateCheckpoint(value) {
  if (!object(value) || Object.keys(value).some(key => !checkpointFields.has(key))) fail('INVALID_CHECKPOINT', 'Checkpoint fields must match agent-checkpoint-1; logs, commands and credentials are not accepted.');
  if (value.schema_version !== 'agent-checkpoint-1' || !opaque(value.checkpoint_id) || !directoryId(value.task_id) || !directoryId(value.attempt_id) || !Number.isSafeInteger(value.revision) || value.revision < 1) fail('INVALID_CHECKPOINT', 'Checkpoint identity or revision is invalid.');
  if (!digest(value.task_digest) || !digest(value.image_digest) || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(value.source_commit || '') || !opaque(value.environment_fingerprint)) fail('INVALID_CHECKPOINT', 'Checkpoint must freeze task, source, image and environment identities.');
  if (!Number.isSafeInteger(value.policy_version) || value.policy_version < 1 || !(value.strategy_version === null || opaque(value.strategy_version)) || timestamp(value.created_at) === null) fail('INVALID_CHECKPOINT', 'Checkpoint policy, strategy or time is invalid.');
  if (!['running', 'waiting_decision', 'paused', 'interrupted'].includes(value.execution_state) || !opaque(value.stage) || !opaque(value.progress_id)) fail('INVALID_CHECKPOINT', 'Checkpoint execution state is invalid.');
  for (const key of ['completed_step_ids', 'artifact_ids']) if (!Array.isArray(value[key]) || value[key].length > 100 || value[key].some(item => !opaque(item)) || new Set(value[key]).size !== value[key].length) fail('INVALID_CHECKPOINT', 'Checkpoint references must be unique bounded opaque IDs.');
  return structuredClone(value);
}

/** Recovery is a proposal, never an execution permission or a substitute for acquiring a writer lease. */
export function assessRecovery(input = {}, { now, policy: overrides } = {}) {
  const at = getNow(now), policy = getPolicy(overrides), reasons = [];
  if (!object(input)) fail('INVALID_RECOVERY_INPUT', 'Recovery input must be an object.');
  const { health, task, authorization, lease, writer, retry } = input;
  const response = (status, codes, key = null) => ({ status, reason_codes: codes, recovery_key: key, execute: false });
  if (!object(health)) return response('needs_decision', ['HEALTH_UNVERIFIED']);
  if (['healthy', 'blocked', 'terminal'].includes(health.status)) return response('not_required', ['RECOVERY_NOT_REQUIRED']);
  if (!['lost', 'stalled'].includes(health.status)) return response('needs_decision', ['HEALTH_UNVERIFIED']);
  const healthAt = timestamp(health.checked_at);
  if (healthAt === null || healthAt > at + policy.max_clock_skew_seconds * 1000 || at - healthAt > policy.inspection_interval_seconds * 1000) reasons.push('HEALTH_OBSERVATION_STALE');
  let checkpoint;
  try {
    checkpoint = validateCheckpoint(input.checkpoint?.checkpoint);
    if (input.checkpoint?.verified !== true || sha256(canonical(checkpoint)) !== input.checkpoint.sha256) reasons.push('CHECKPOINT_INTEGRITY_UNVERIFIED');
  } catch { return response('needs_decision', ['CHECKPOINT_INVALID']); }
  if (['waiting_decision', 'paused'].includes(checkpoint.execution_state)) return response('not_required', ['CHECKPOINT_WAITING']);
  if (!object(task)) return response('needs_decision', ['TASK_UNVERIFIED']);
  if (task.recovery_pending !== true) reasons.push('TASK_NOT_PENDING_RECOVERY');
  if (timestamp(checkpoint.created_at) > at + policy.max_clock_skew_seconds * 1000) reasons.push('CHECKPOINT_TIME_UNVERIFIED');
  for (const key of ['task_id', 'task_digest', 'source_commit', 'image_digest', 'environment_fingerprint', 'policy_version', 'strategy_version']) {
    if (task[key] !== checkpoint[key]) reasons.push('FROZEN_INPUT_MISMATCH:' + key);
  }
  if (!directoryId(task.attempt_id) || task.attempt_id === checkpoint.attempt_id || task.previous_attempt_id !== checkpoint.attempt_id) reasons.push('NEW_ATTEMPT_REQUIRED');
  if (!object(authorization) || authorization.resume_allowed !== true || authorization.execution_allowed !== true || authorization.task_digest !== task.task_digest || authorization.policy_version !== task.policy_version || (timestamp(authorization.expires_at) ?? -1) <= at) reasons.push('RESUME_AUTHORIZATION_REQUIRED');
  if (!object(authorization) || typeof authorization.budget_remaining !== 'number' || !Number.isFinite(authorization.budget_remaining) || authorization.budget_remaining <= 0) reasons.push('BUDGET_UNAVAILABLE');
  if (!object(writer) || writer.stopped !== true || writer.previous_attempt_id !== checkpoint.attempt_id || !Number.isSafeInteger(writer.fencing_token) || writer.fencing_token < 1) reasons.push('OLD_WRITER_NOT_RECONCILED');
  if (!object(lease) || !opaque(lease.lease_id) || lease.state !== 'active' || lease.cancel_requested !== false || lease.task_id !== task.task_id || lease.attempt_id !== task.attempt_id || lease.task_digest !== task.task_digest || !Number.isSafeInteger(lease.fencing_token) || lease.fencing_token <= (writer?.fencing_token ?? Infinity) || (timestamp(lease.expires_at) ?? -1) <= at + policy.recovery_min_lease_validity_seconds * 1000) reasons.push('VALID_NEW_LEASE_REQUIRED');
  if (!object(retry) || !Number.isSafeInteger(retry.restarts_used) || retry.restarts_used < 0 || retry.restarts_used >= policy.max_restarts || !Number.isSafeInteger(retry.attempts_used) || retry.attempts_used < 1 || !Number.isSafeInteger(task.max_attempts) || retry.attempts_used >= task.max_attempts) reasons.push('RETRY_LIMIT_REACHED_OR_UNKNOWN');
  if (retry?.not_before != null && (timestamp(retry.not_before) === null || timestamp(retry.not_before) > at)) reasons.push('RETRY_BACKOFF_ACTIVE');
  if (reasons.length) return response('needs_decision', reasons);
  return response('resume_eligible', [], sha256(canonical({ task_digest: task.task_digest, checkpoint_sha256: input.checkpoint.sha256, attempt_id: task.attempt_id, lease_id: lease.lease_id, fencing_token: lease.fencing_token })));
}

/** Cooperative single-writer persistence. A leftover lock requires host reconciliation, not automatic deletion. */
export class CheckpointStore {
  constructor({ directory, taskId, attemptId }) {
    if (typeof directory !== 'string' || !path.isAbsolute(directory) || !directoryId(taskId) || !directoryId(attemptId)) fail('INVALID_CHECKPOINT_PATH', 'Checkpoint root must be absolute and task/attempt IDs must be safe path components.');
    this.root = path.resolve(directory); this.directory = path.join(this.root, taskId, attemptId); this.taskId = taskId; this.attemptId = attemptId;
  }
  async prepare() {
    for (const target of [this.root, path.join(this.root, this.taskId), this.directory]) {
      try { await fs.mkdir(target, { recursive: target === this.root }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      const stat = await fs.lstat(target);
      if (stat.isSymbolicLink() || !stat.isDirectory()) fail('UNSAFE_CHECKPOINT_DIRECTORY', 'Checkpoint directories must be real directories.');
    }
  }
  async read() {
    await this.prepare();
    let raw;
    try {
      const target = path.join(this.directory, 'latest.json'), stat = await fs.lstat(target);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 2048) fail('CHECKPOINT_CORRUPT', 'Checkpoint pointer is unsafe or too large.');
      raw = await fs.readFile(target, 'utf8');
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    try {
      const pointer = JSON.parse(raw);
      if (!Number.isSafeInteger(pointer.revision) || pointer.revision < 1 || !digest(pointer.sha256)) fail('CHECKPOINT_CORRUPT', 'Invalid checkpoint pointer.');
      const target = path.join(this.directory, `checkpoint-${pointer.revision}.json`);
      const stat = await fs.lstat(target);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 65536) fail('CHECKPOINT_CORRUPT', 'Checkpoint file is unsafe or too large.');
      const bytes = await fs.readFile(target);
      if (sha256(bytes) !== pointer.sha256) fail('CHECKPOINT_CORRUPT', 'Checkpoint digest mismatch.');
      const checkpoint = validateCheckpoint(JSON.parse(bytes.toString('utf8')));
      if (checkpoint.revision !== pointer.revision || checkpoint.task_id !== this.taskId || checkpoint.attempt_id !== this.attemptId) fail('CHECKPOINT_CORRUPT', 'Checkpoint identity mismatch.');
      return { checkpoint, sha256: pointer.sha256, verified: true };
    } catch (error) { if (error instanceof WatchdogError) throw error; fail('CHECKPOINT_CORRUPT', 'Checkpoint pointer or content cannot be verified.'); }
  }
  async write(input) {
    const checkpoint = validateCheckpoint(input);
    if (checkpoint.task_id !== this.taskId || checkpoint.attempt_id !== this.attemptId) fail('CHECKPOINT_IDENTITY_MISMATCH', 'Checkpoint does not belong to this task and attempt.');
    await this.prepare();
    const lockPath = path.join(this.directory, '.writer.lock');
    let lock;
    try { lock = await fs.open(lockPath, 'wx', 0o600); } catch (error) { if (error.code === 'EEXIST') fail('CHECKPOINT_WRITER_BUSY', 'Another checkpoint writer exists; reconcile before retry.'); throw error; }
    const temporary = path.join(this.directory, `.latest-${randomUUID()}.tmp`);
    try {
      const previous = await this.read(), bytes = canonical(checkpoint), hash = sha256(bytes);
      if (previous && checkpoint.revision <= previous.checkpoint.revision) {
        if (checkpoint.revision === previous.checkpoint.revision && hash === previous.sha256) return previous;
        fail('CHECKPOINT_REVISION_CONFLICT', 'Checkpoint revisions must increase; a replay must have identical content.');
      }
      if (checkpoint.revision !== (previous?.checkpoint.revision ?? 0) + 1) fail('CHECKPOINT_REVISION_CONFLICT', 'Checkpoint revisions must be contiguous.');
      const target = path.join(this.directory, `checkpoint-${checkpoint.revision}.json`);
      let file;
      try { file = await fs.open(target, 'wx', 0o600); await file.writeFile(bytes); await file.sync(); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const orphanStat = await fs.lstat(target);
        if (orphanStat.isSymbolicLink() || !orphanStat.isFile() || orphanStat.size > 65536 || sha256(await fs.readFile(target)) !== hash) fail('CHECKPOINT_REVISION_CONFLICT', 'Unpublished checkpoint content conflicts with this revision.');
      } finally { await file?.close(); }
      const pointer = await fs.open(temporary, 'wx', 0o600);
      try { await pointer.writeFile(JSON.stringify({ revision: checkpoint.revision, sha256: hash })); await pointer.sync(); } finally { await pointer.close(); }
      await fs.rename(temporary, path.join(this.directory, 'latest.json'));
      return { checkpoint, sha256: hash, verified: true };
    } finally {
      await fs.rm(temporary, { force: true });
      await lock.close();
      await fs.rm(lockPath, { force: true });
    }
  }
}
