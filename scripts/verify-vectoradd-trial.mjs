import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const base = path.resolve('.data/migration-trial');
const readback = path.join(base, 'readback/vectoradd-20261117-hb1');
const output = path.resolve('docs/trials/vectoradd-20261117');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const original = JSON.parse(await fs.readFile(path.join(base, 'manifest.json'), 'utf8'));
const manifest = JSON.parse(await fs.readFile(path.join(readback, 'manifest.json'), 'utf8'));
const resultBytes = await fs.readFile(path.join(readback, 'result.json'));
const result = JSON.parse(resultBytes);
assert.deepEqual(manifest, original, 'Frozen manifest changed');
for (const [name, record] of Object.entries(result.artifacts)) {
  assert.equal(path.basename(name), name, 'Unsafe artifact path');
  const bytes = await fs.readFile(path.join(readback, name));
  assert.equal(bytes.length, record.size_bytes, name);
  assert.equal(sha(bytes), record.sha256, name);
}
for (const [name, record] of Object.entries(original.files)) {
  const bytes = await fs.readFile(path.join(readback, name));
  assert.equal(bytes.length, record.size_bytes, name);
  assert.equal(sha(bytes), record.sha256, name);
}
const source = await fs.readFile(path.join(readback, 'vectorAdd.upstream.cu'));
assert.equal(createHash('sha1').update(`blob ${source.length}\0`).update(source).digest('hex'), original.source_git_blob);
assert.deepEqual(result.steps.map(step => step.name), ['compile_sample', 'run_sample', 'compile_evaluator', 'run_evaluator']);
for (const step of result.steps) { assert.equal(step.exit_code, 0, step.name); assert.equal(step.timed_out, false, step.name); }
const stdout = await fs.readFile(path.join(readback, 'run_evaluator.stdout.log'), 'utf8');
const line = stdout.split('\n').find(line => line.startsWith('MXPILOT_EVALUATOR '));
assert.ok(line, 'Missing evaluator output');
const correctness = JSON.parse(line.slice('MXPILOT_EVALUATOR '.length));
assert.deepEqual(correctness, result.correctness);
assert.equal(correctness.cases_passed, 6); assert.equal(correctness.cases_total, 6);
assert.equal(correctness.elements_checked, original.limits.cases.reduce((a, b) => a + b, 0));
assert.ok(Number.isFinite(correctness.max_abs_error) && correctness.max_abs_error <= original.limits.max_abs_error);
assert.ok(correctness.device_count >= 1);
assert.equal(result.performance, 'not_measured'); assert.equal(result.cuda_baseline, 'not_available');
const environmentBytes = await fs.readFile(path.join(readback, 'environment.json'));
const environment = JSON.parse(environmentBytes);
await fs.mkdir(output, { recursive: true });
const deliverables = [...Object.keys(original.files), 'manifest.json', 'result.json', 'environment.json', ...result.steps.flatMap(step => [step.name + '.stdout.log', step.name + '.stderr.log'])];
for (const name of deliverables) await fs.copyFile(path.join(readback, name), path.join(output, name));
await fs.copyFile(path.join(readback, 'environment.json'), path.resolve('.data/environment-probe.json'));
const verification = { checked_at: new Date().toISOString(), source_blob_verified: true, frozen_manifest_equal: true, artifact_count: Object.keys(result.artifacts).length, all_artifact_hashes_match: true, evaluator_matches_frozen_bytes: true, result_sha256: sha(resultBytes), environment_sha256: sha(environmentBytes), correctness, scope: 'bounded_vectoradd_maca_gpu_trial', automated_agent: false, image_identity_verified: false, performance: 'not_measured', cuda_baseline: 'not_available' };
await fs.writeFile(path.join(output, 'verification.json'), JSON.stringify(verification, null, 2));
console.log(JSON.stringify({ ...verification, environment: { python: environment.python, maca_version: environment.maca_version, driver_version: environment.driver_version, devices: environment.devices } }));
