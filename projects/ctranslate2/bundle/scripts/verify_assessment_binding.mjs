import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const assessmentPath = path.resolve(root, process.argv[2] || 'assessment.json');
const outputPath = process.argv[3] ? path.resolve(root, process.argv[3]) : null;

function insideRoot(file) {
  const relative = path.relative(root, file);
  return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

function readBoundArtifact(reference, label) {
  if (typeof reference?.path !== 'string' || !/^[a-f0-9]{64}$/.test(reference.sha256 || '')) {
    throw new Error(`${label} must include a relative path and SHA-256`);
  }
  const file = path.resolve(root, reference.path);
  if (!insideRoot(file)) throw new Error(`${label} escapes the trial directory`);
  return readFile(file).then(bytes => {
    const actual = sha256(bytes);
    if (actual !== reference.sha256) throw new Error(`${label} SHA-256 differs from the frozen assessment`);
    return { path: reference.path, sha256: actual, bytes };
  });
}

async function main() {
  const assessmentBytes = await readFile(assessmentPath);
  const assessment = JSON.parse(assessmentBytes.toString('utf8'));
  const plan = assessment.plan;
  const planSha = sha256(Buffer.from(JSON.stringify(plan), 'utf8'));
  const resultPlanMatches = assessment.result?.plan_sha256 === planSha;
  const fixture = await readBoundArtifact(plan.fixture, 'plan.fixture');
  const runtimePlan = await readBoundArtifact(plan.runtime_plan, 'plan.runtime_plan');
  const testSuite = JSON.parse(fixture.bytes.toString('utf8'));
  const runtime = JSON.parse(runtimePlan.bytes.toString('utf8'));
  const plannedIds = plan.cases.map(item => item.id).sort();
  const fixtureIds = (testSuite.cases || []).map(item => item.id).sort();
  const checks = {
    assessment_plan_digest_matches_result: resultPlanMatches,
    fixture_bytes_match_declared_sha256: sha256(fixture.bytes) === plan.fixture.sha256,
    fixture_matches_pinned_upstream: testSuite.source?.repository_url === plan.upstream_url &&
      testSuite.source?.commit === plan.upstream_commit,
    fixture_case_ids_match_plan: JSON.stringify(fixtureIds) === JSON.stringify(plannedIds),
    runtime_plan_bytes_match_declared_sha256: sha256(runtimePlan.bytes) === plan.runtime_plan.sha256,
    runtime_plan_matches_pinned_upstream: runtime.upstream_commit === plan.upstream_commit,
  };
  const record = {
    schema_version: 1,
    assessment_plan_sha256: planSha,
    declared_assessment_plan_sha256: assessment.result?.plan_sha256 ?? null,
    fixture,
    runtime_plan: { path: runtimePlan.path, sha256: runtimePlan.sha256 },
    checks,
    passed: Object.values(checks).every(Boolean),
  };
  delete record.fixture.bytes;
  const output = JSON.stringify(record, null, 2) + '\n';
  if (outputPath) await writeFile(outputPath, output, { encoding: 'utf8', flag: 'w' });
  process.stdout.write(output);
  if (!record.passed) process.exitCode = 1;
}

main().catch(error => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
});
