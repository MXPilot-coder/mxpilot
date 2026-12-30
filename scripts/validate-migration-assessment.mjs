import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { minimumDimensionScore, minimumValueScore, valueWeights } from './migration-value-policy.mjs';

const baselineIds = ['B1', 'B2', 'B3', 'B4'];
const caseKinds = ['core', 'workload', 'negative', 'performance'];
const sha256 = /^[0-9a-f]{64}$/;
const hash = data => createHash('sha256').update(data).digest('hex');
const parseJson = data => JSON.parse(data.toString('utf8').replace(/^\uFEFF/, ''));

function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

function requireText(value, name) {
  requireThat(typeof value === 'string' && value.trim(), name + ' must be nonempty text');
}

function verifyArtifact(ref, name, root) {
  requireText(ref?.path, name + '.path');
  requireThat(!path.isAbsolute(ref.path) && sha256.test(ref.sha256), name + ' must have a relative path and a SHA-256');
  const file = realpathSync(path.resolve(root, ref.path));
  const relative = path.relative(root, file);
  requireThat(relative && !path.isAbsolute(relative) && relative !== '..' &&
    !relative.startsWith('..' + path.sep), name + ' must be inside the assessment directory');
  const bytes = readFileSync(file);
  requireThat(hash(bytes) === ref.sha256, name + ' SHA-256 mismatch');
  return bytes;
}

function assessValue(dimensions) {
  let score = 0;
  let lowest = 4;
  for (const [id, weight] of Object.entries(valueWeights)) {
    const item = dimensions?.[id];
    requireThat(Number.isInteger(item?.score) && item.score >= 0 && item.score <= 4, 'Invalid value score ' + id);
    requireText(item.evidence, 'value evidence for ' + id);
    score += item.score * weight / 4;
    lowest = Math.min(lowest, item.score);
  }
  return { value_score: score, value_gate_pass: score >= minimumValueScore && lowest >= minimumDimensionScore };
}

function evaluate(file) {
  const root = realpathSync(path.dirname(path.resolve(file)));
  const record = parseJson(readFileSync(file));
  requireThat(record?.schema_version === 1 && record.plan, 'Expected schema_version 1 with plan');
  const { plan, result } = record;
  for (const field of ['project_id', 'upstream_url', 'license', 'user_workload', 'maca_gap', 'delta', 'environment', 'command']) {
    requireText(plan[field], 'plan.' + field);
  }
  requireThat(/^https:\/\//i.test(plan.upstream_url) && /^[0-9a-f]{40}$/i.test(plan.upstream_commit) &&
    !/^0+$/.test(plan.upstream_commit), 'Pin a real HTTPS upstream and full Git commit');
  requireThat(['migration', 'integration', 'deployment', 'verification'].includes(plan.category), 'Invalid category');
  requireThat(typeof plan.performance_claim === 'boolean', 'Missing performance_claim');
  const fixture = parseJson(verifyArtifact(plan.fixture, 'plan.fixture', root));
  requireThat(fixture?.schema_version === 1 && fixture.source?.repository_url === plan.upstream_url &&
    fixture.source?.commit === plan.upstream_commit, 'Test suite must match the frozen upstream URL and commit');
  for (const id of baselineIds) requireText(plan.baselines?.[id], 'plan.baselines.' + id);

  const plannedValue = assessValue(plan.value);
  requireThat(Array.isArray(plan.cases) && plan.cases.length > 0, 'Plan must list test cases');
  const caseIds = new Set();
  for (const item of plan.cases) {
    requireText(item.id, 'case.id');
    requireText(item.criterion, 'criterion for ' + item.id);
    requireThat(!caseIds.has(item.id) && caseKinds.includes(item.kind) &&
      typeof item.required === 'boolean', 'Invalid or duplicate case ' + item.id);
    caseIds.add(item.id);
  }
  requireThat(Array.isArray(fixture.cases) && fixture.cases.length === caseIds.size &&
    new Set(fixture.cases.map(item => item?.id)).size === caseIds.size &&
    fixture.cases.every(item => caseIds.has(item?.id)), 'Test suite and plan must list the same unique case IDs');
  const required = plan.cases.filter(item => item.required);
  for (const kind of ['core', 'workload', 'negative']) {
    requireThat(required.some(item => item.kind === kind), 'Missing required ' + kind + ' case');
  }
  if (plan.performance_claim) requireThat(required.some(item => item.kind === 'performance'), 'Missing required performance case');

  const planDigest = hash(JSON.stringify(plan));
  const summary = {
    project_id: plan.project_id, category: plan.category, plan_sha256: planDigest,
    ...plannedValue, value_stage: 'planned', candidate_evidence_level: 'E0',
    required_cases: required.length, passed_required_cases: 0, migration_count_candidate: false,
    verification_status: 'independent_review_required',
  };
  if (result === null) return summary;
  requireThat(result?.plan_sha256 === planDigest, 'Result does not bind this plan');
  Object.assign(summary, assessValue(result.value), { value_stage: 'submitted' });
  requireThat(result.execution === 'direct_ssh', 'Result must be collected from real SSH execution');
  requireText(result.identity, 'result.identity (real job ID or run receipt)');
  verifyArtifact(result.raw, 'result.raw', root);
  requireThat(Array.isArray(result.cases) && result.cases.length === caseIds.size, 'Result must list every planned case');
  const outcomes = new Map();
  for (const item of result.cases) {
    requireThat(caseIds.has(item.id) && !outcomes.has(item.id) &&
      ['passed', 'failed', 'not_run'].includes(item.status), 'Invalid case outcome ' + item.id);
    requireText(item.record, 'raw record locator or skip reason for ' + item.id);
    outcomes.set(item.id, item.status);
  }
  for (const id of baselineIds) {
    const baseline = result.baselines?.[id];
    requireThat(['measured', 'blocked', 'not_run', 'not_applicable'].includes(baseline?.status), 'Invalid baseline ' + id);
    if (baseline.status === 'measured') verifyArtifact(baseline.evidence, 'baseline ' + id, root);
    else requireText(baseline.reason, 'baseline reason for ' + id);
  }
  for (const field of ['independent_receipt', 'delivery', 'comparison']) {
    if (result[field] != null) verifyArtifact(result[field], 'result.' + field, root);
  }
  summary.passed_required_cases = required.filter(item => outcomes.get(item.id) === 'passed').length;
  const functionalBaseline = ['B1', 'B2', 'B3'].some(id => result.baselines[id].status === 'measured');
  const meetsStructuralGate = summary.passed_required_cases === required.length &&
    functionalBaseline && result.independent_receipt && result.delivery;
  const performanceComparison = result.baselines.B1.status === 'measured' &&
    ['measured', 'not_applicable'].includes(result.baselines.B2.status) &&
    required.some(item => item.kind === 'performance') && result.comparison;
  summary.candidate_evidence_level = meetsStructuralGate ? (performanceComparison ? 'E3' : 'E2') : 'E1';
  summary.migration_count_candidate = Boolean(meetsStructuralGate && summary.value_gate_pass && plan.category === 'migration');
  return summary;
}

try {
  requireThat(process.argv.length === 3, 'Usage: node scripts/validate-migration-assessment.mjs <assessment.json>');
  console.log(JSON.stringify(evaluate(process.argv[2]), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
