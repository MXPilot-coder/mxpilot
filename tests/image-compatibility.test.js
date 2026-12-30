import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assessImageCompatibility } from '../backend/image-compatibility.mjs';

const now = Date.parse('2026-11-17T12:00:00Z');
const digest = 'sha256:' + 'a'.repeat(64);
function inventory() {
  return {
    schema_version: 1,
    project: { id: 'fixture-project', source_commit: 'b'.repeat(40), target_backend: 'maca', baseline_required: false,
      adapter: { id: 'rmsnorm', version: '0.1.0', scope: 'fp32-forward' },
      requirements: { os: ['linux'], architecture: ['amd64'], maca_sdk: ['3.3.0.15'], python: ['3.10.10'], frameworks: { torch: ['2.8.0+metax3.3.0.2'] }, dependencies: { cmake: ['3.28.1'] }, device_models: ['MetaX C500'], minimum_visible_memory_gib: 8, minimum_gpu_count: 1 } },
    image: { reference: 'registry.example/mxpilot/maca@' + digest, digest, backend: 'maca', source: { verified: true, evidence_id: 'fixture-image-evidence', subject_digest: digest },
      os: 'linux', architecture: 'amd64', maca_sdk: '3.3.0.15', python: '3.10.10', frameworks: { torch: '2.8.0+metax3.3.0.2' }, dependencies: { cmake: '3.28.1' },
      adapters: [{ id: 'rmsnorm', version: '0.1.0', project_ids: ['fixture-project'], scopes: ['fp32-forward'] }] },
    worker: { backend: 'maca', os: 'linux', architecture: 'x86_64', driver_version: '3.8.30', captured_at: new Date(now - 10_000).toISOString(), environment_fingerprint: 'fixture-env',
      evidence: { verified: true, evidence_id: 'fixture-probe', environment_fingerprint: 'fixture-env' },
      gpus: [{ id: 'slice-0', model: 'MetaX C500', backend: 'maca', visible_quota_gib: 15.625, available_gib: 15.25, total_gib: 64 }] },
    compatibility_rules: [{ maca_sdk: '3.3.0.15', driver_versions: ['3.8.30'], os: 'linux', architecture: 'amd64', device_models: ['MetaX C500'], status: 'supported', source: { verified: true, evidence_id: 'fixture-matrix' } }]
  };
}
const assess = input => assessImageCompatibility(input, { now });
const check = (result, id) => result.checks.find(v => v.id === id);

test('image preflight matches exact metadata without demanding an NVIDIA baseline or granting dispatch authority', () => {
  const input = inventory(), before = JSON.stringify(input), result = assess(input);
  assert.equal(result.status, 'compatible');
  assert.equal(result.execution_allowed, true);
  assert.equal(result.dispatch_authorized, false);
  assert.equal(result.runtime_probe_required, true);
  assert.equal(result.evidence_scope, 'supplied_metadata_only');
  assert.equal(check(result, 'baseline').code, 'CUDA_BASELINE_NOT_REQUIRED');
  assert.deepEqual(result.eligible_device_ids, ['slice-0']);
  assert.equal(JSON.stringify(input), before);
  input.project.baseline_required = true;
  assert.equal(assess(input).status, 'compatible');
  assert.equal(check(assess(input), 'baseline').code, 'BASELINE_SEPARATE_ENVIRONMENT');
});

test('image preflight blocks mutable tags, mismatched digest and unbound provenance', () => {
  for (const mutate of [v => { v.image.reference = 'registry.example/maca:latest'; }, v => { v.image.reference = 'registry.example/maca@sha256:' + 'c'.repeat(64); }, v => { v.image.reference = 'user:secret@registry.example/maca@' + digest; }, v => { v.image.source.subject_digest = 'sha256:' + 'c'.repeat(64); }, v => { v.image.source.verified = false; }]) {
    const input = inventory(); mutate(input);
    const result = assess(input);
    assert.equal(result.status, 'unknown'); assert.equal(result.execution_allowed, false);
  }
});

test('SDK/driver compatibility needs evidence for an exact platform and device pair; newer versions are not assumed compatible', () => {
  for (const mutate of [v => { v.worker.driver_version = '9.9.9'; }, v => { v.compatibility_rules = []; }, v => { v.compatibility_rules[0].source.verified = false; }, v => { v.compatibility_rules[0].architecture = 'arm64'; }, v => { v.compatibility_rules[0].device_models = ['Other GPU']; }, v => { v.compatibility_rules[0].image_digest = 'sha256:' + 'c'.repeat(64); }]) {
    const input = inventory(); mutate(input);
    const result = assess(input);
    assert.equal(check(result, 'sdk.driver').status, 'unknown'); assert.equal(result.execution_allowed, false);
  }
  const unsupported = inventory(); unsupported.compatibility_rules[0].status = 'unsupported';
  assert.equal(check(assess(unsupported), 'sdk.driver').status, 'incompatible');
  const conflict = inventory(); conflict.compatibility_rules.push({ ...structuredClone(conflict.compatibility_rules[0]), status: 'unsupported' });
  assert.equal(check(assess(conflict), 'sdk.driver').code, 'COMPATIBILITY_RULE_CONFLICT');
});

test('GPU matching uses visible and available per-device capacity, never total physical or summed GPU memory', () => {
  const input = inventory(); input.project.requirements.minimum_visible_memory_gib = 16;
  assert.equal(check(assess(input), 'resources.gpu').code, 'VISIBLE_CAPACITY_INSUFFICIENT');
  input.worker.gpus.push({ ...input.worker.gpus[0], id: 'slice-1' });
  assert.equal(check(assess(input), 'resources.gpu').status, 'incompatible');
  delete input.worker.gpus[0].visible_quota_gib; delete input.worker.gpus[1].visible_quota_gib;
  assert.equal(check(assess(input), 'resources.gpu').status, 'unknown');
  const busy = inventory(); busy.worker.gpus[0].available_gib = 0;
  assert.equal(check(assess(busy), 'resources.gpu').status, 'incompatible');
  const invalid = inventory(); invalid.worker.gpus[0].available_gib = 65;
  assert.equal(check(assess(invalid), 'resources.gpu').status, 'unknown');
  const duplicate = inventory(); duplicate.project.requirements.minimum_gpu_count = 2; duplicate.worker.gpus.push({ ...duplicate.worker.gpus[0] });
  assert.equal(check(assess(duplicate), 'resources.gpu').code, 'GPU_IDENTITY_INVALID');
});

test('worker inventory must be verified, recent and bound to the exact environment fingerprint', () => {
  for (const mutate of [v => { v.worker.evidence.verified = false; }, v => { v.worker.captured_at = new Date(now - 301_000).toISOString(); }, v => { v.worker.captured_at = new Date(now + 61_000).toISOString(); }, v => { v.worker.evidence.environment_fingerprint = 'old-env'; }, v => { v.worker.captured_at = 'not-a-date'; }]) {
    const input = inventory(); mutate(input);
    assert.equal(check(assess(input), 'node.evidence').status, 'unknown'); assert.equal(assess(input).execution_allowed, false);
  }
});

test('project framework build, CPU architecture, backend and adapter task scope must match', () => {
  for (const [field, mutate] of [
    ['image.frameworks.torch', v => { v.image.frameworks.torch = '2.8.0+cpu'; }],
    ['image.architecture', v => { v.image.architecture = 'arm64'; }],
    ['backend', v => { v.image.backend = 'cuda'; }],
    ['adapter', v => { v.image.adapters[0].scopes = ['backward-fp16']; }],
    ['adapter', v => { v.image.adapters[0].project_ids = ['another-project']; }],
    ['adapter', v => { v.image.adapters[0].version = '0.2.0'; }]
  ]) {
    const input = inventory(); mutate(input);
    assert.equal(check(assess(input), field).status, 'incompatible'); assert.equal(assess(input).execution_allowed, false);
  }
  const noPython = inventory(); delete noPython.project.requirements.python; delete noPython.image.python;
  assert.equal(assess(noPython).status, 'compatible');
  const range = inventory(); range.project.requirements.python = ['>=3.10']; range.image.python = '>=3.10';
  assert.equal(check(assess(range), 'image.python').status, 'unknown');
});

test('malformed or oversized metadata is bounded and never exposes unrecognized objects', () => {
  for (const value of [null, [], 'invalid', { schema_version: { password: 'do-not-reflect' }, project: { target_backend: { password: 'do-not-reflect' } }, image: {}, worker: {} }]) {
    const result = assess(value);
    assert.equal(result.execution_allowed, false);
    assert.ok(result.checks.length < 30);
    assert.equal(JSON.stringify(result).includes('do-not-reflect'), false);
  }
  const huge = inventory(); huge.image.dependencies = { ignored: { secret: 'do-not-reflect' } }; huge.project.requirements.dependencies = Object.fromEntries(Array.from({ length: 101 }, (_, n) => ['pkg-' + n, ['1.0']])); huge.worker.gpus = Array.from({ length: 101 }, () => ({ id: 'not-reflected' }));
  const result = assess(huge);
  assert.equal(result.execution_allowed, false); assert.ok(result.checks.length < 30);
  assert.equal(JSON.stringify(result).includes('do-not-reflect'), false);
  assert.equal(assessImageCompatibility(inventory(), { now: Number.MAX_VALUE }).execution_allowed, false);
});

test('published synthetic example remains ineligible even if its declared evidence is toggled verified', async () => {
  const example = JSON.parse(await readFile(new URL('../docs/image-compatibility.example.json', import.meta.url), 'utf8'));
  example.worker.captured_at = new Date(now).toISOString();
  example.image.source.verified = true; example.worker.evidence.verified = true; example.compatibility_rules[0].source.verified = true;
  const result = assess(example);
  assert.equal(result.synthetic, true); assert.equal(result.status, 'unknown'); assert.equal(result.execution_allowed, false); assert.equal(result.dispatch_authorized, false);
  for (const location of ['image', 'worker', 'rule']) {
    const input = inventory();
    if (location === 'image') input.image.source.synthetic = true;
    if (location === 'worker') input.worker.evidence.synthetic = true;
    if (location === 'rule') input.compatibility_rules[0].source.synthetic = true;
    assert.equal(assess(input).execution_allowed, false);
    assert.equal(assess(input).synthetic, true);
  }
});
