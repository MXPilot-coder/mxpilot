import { access, readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { minimumDimensionScore, minimumValueScore, valueWeights } from './migration-value-policy.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const data = path.join(root,'.data');
const read = async file => JSON.parse(await readFile(file,'utf8'));
const args = process.argv.slice(2);
if (args.length && (args.length!==1 || !['--snapshot','--export-public'].includes(args[0]))) {
  throw new Error('Usage: node scripts/migration-goal-status.mjs [--snapshot | --export-public]');
}
const state = args[0]==='--snapshot' ? null : await read(path.join(data,'publisher-state.json')).catch(error=>{
  if (error.code==='ENOENT' && args[0]!=='--export-public') return null;
  throw error;
});
if (state===null) {
  const snapshot = await read(path.join(root,'docs/migration-goal/public-status.json'));
  console.log(JSON.stringify(snapshot,null,2));
  process.exit(0);
}
const reviews = await read(path.join(root,'docs/migration-goal/project-review.json'));
const {target:poolTarget,minimum_value_score:poolMinimum} = reviews.project_pool;
const selection = await read(path.join(root,'docs/migration-goal/selection.json'));
const selectionIds = new Set();
const preselection = [];
for (const row of selection.candidates) {
  if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(row.project) ||
      !/^[a-f0-9]{40}$/.test(row.upstream_commit) ||
      selectionIds.has(row.project) ||
      !/^(?:trials|migration-goal)\/(?:[\w-]+\/)*[\w-]+\.md$/.test(row.evidence) ||
      row.scores?.length!==Object.keys(valueWeights).length ||
      !row.scores.every(score=>Number.isInteger(score) && score>=0 && score<=4)) {
    throw new Error('Invalid selection record: '+row.project);
  }
  selectionIds.add(row.project);
  await access(path.join(root,'docs',row.evidence));
  const estimated_score=Object.values(valueWeights).reduce((sum,weight,index)=>sum+weight*row.scores[index]/4,0);
  preselection.push({...row,estimated_score,
    eligible_for_preflight:estimated_score>=poolMinimum && Math.min(...row.scores)>=selection.minimum_dimension});
}
const aliases = {'metax-maca/vllm-metax':'vllm-project/vllm','metax-maca/sglang':'sgl-project/sglang',
  'metax-maca/lmcache':'lmcache/lmcache','metax-maca/mooncake':'kvcache-ai/mooncake'};
const canonical = value => {
  const url = new URL(value);
  if (url.hostname!=='github.com') return null;
  const base = url.pathname.replace(/^\/+|\/+$/g,'').toLowerCase().replace(/\.git$/,'');
  if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(base)) return null;
  return aliases[base] ?? base;
};

const buckets = new Map();
for (const [decision, names] of Object.entries(reviews.tracks)) {
  for (const [name, reason] of Object.entries(names)) {
    if (buckets.has(name)) throw new Error('Duplicate decision: '+name);
    buckets.set(name,{decision,reason});
  }
}
const valueScores = new Map(Object.entries(reviews.value_scores));
for (const [project, score] of valueScores) {
  if (!buckets.has(project) || !Number.isFinite(score) || score < 0 || score > 100) {
    throw new Error('Invalid recorded value score: '+project);
  }
}
const measured = new Map();
const manifests = new Map(state.bundles.map(row=>[row.id,row.manifest]));
const assessments = new Map();
for (const publication of state.publications) {
  if (publication.status!=='completed' || publication.visibility!=='public' || !publication.remote_verified || !publication.default_branch_verified) continue;
  const bundle = manifests.get(publication.bundle_id);
  const evidence = bundle?.evidence;
  if (evidence?.execution!=='direct_ssh' || evidence.status!=='measured' || !['passed','bounded_inference_passed'].includes(evidence.outcome)) continue;
  const project = canonical(bundle.source.repository_url);
  if (project && !measured.has(project)) {
    measured.set(project,{repository:publication.repository_url, commit:publication.commit,
      run_id:publication.run_id, manifest_sha256:publication.manifest_sha256,evidence_level:evidence.evidence_level ?? 'E1'});
    const assessment = bundle.files?.find(file=>file.path==='assessment.json');
    if (assessment) assessments.set(project,JSON.parse(assessment.content));
  }
}
const independentlyAccepted = new Map();
for (const review of reviews.independent_v1_reviews) {
  const publication = measured.get(review.project);
  const assessment = assessments.get(review.project);
  const sha256 = createHash('sha256').update(JSON.stringify(assessment?.plan ?? null)).digest('hex');
  if (!/^trials\/(?:[\w-]+\/)+[\w-]+\.(?:json|txt)$/.test(review.review_receipt ?? '')) {
    throw new Error('Independent review receipt path is invalid: '+review.project);
  }
  const reportBytes = await readFile(path.join(root,'docs',review.review_receipt));
  const report = JSON.parse(reportBytes);
  const dimensionScores = Object.keys(valueWeights).map(name=>report.dimensions?.[name]?.score);
  const value = Object.values(valueWeights).reduce((sum,weight,i)=>sum+weight*dimensionScores[i]/4,0);
  if (!publication || publication.commit!==review.published_commit || publication.manifest_sha256!==review.manifest_sha256 ||
      review.decision!=='pass' || !['E2','E3'].includes(review.evidence_level) || review.category!=='migration' ||
      !(typeof review.value_score==='number' && review.value_score>=minimumValueScore && review.value_score<=100 &&
        Number.isInteger(review.min_dimension) && review.min_dimension>=minimumDimensionScore && review.min_dimension<=4) ||
      assessment?.plan?.category!=='migration' || canonical(assessment.plan.upstream_url)!==review.project ||
      assessment.result?.plan_sha256!==sha256 || review.plan_sha256!==sha256 ||
      report.published_commit!==review.published_commit || report.manifest_sha256!==review.manifest_sha256 ||
      report.plan_sha256!==sha256 || report.decision!==review.decision || report.category!==review.category ||
      report.evidence_level!==review.evidence_level || report.value_score!==review.value_score || value!==review.value_score ||
      !dimensionScores.every(score=>Number.isInteger(score) && score>=minimumDimensionScore && score<=4) ||
      Math.min(...dimensionScores)!==review.min_dimension || report.min_dimension!==review.min_dimension ||
      !Array.isArray(report.blockers) || report.blockers.length ||
      createHash('sha256').update(reportBytes).digest('hex')!==review.review_sha256 ||
      !review.reviewer || !review.review_run_id || !review.evidence_url || !review.evidence_path ||
      !/^[a-f0-9]{40}$/.test(review.evidence_commit ?? '') || !review.reviewed_at || independentlyAccepted.has(review.project)) {
    throw new Error('Independent review does not bind the published package: '+review.project);
  }
  independentlyAccepted.set(review.project,review);
}

const usageDir = path.join(data,'migration-goal-usage');
const usage = new Map();
const runIds = new Set();
const eventDigests = new Set();
const fields = ['input_tokens','cached_input_tokens','cache_creation_input_tokens','output_tokens','total_tokens'];
for (const entry of await readdir(usageDir,{withFileTypes:true}).catch(error=>{
  if (error.code==='ENOENT') return [];
  throw error;
})) {
  if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
  const row = await read(path.join(usageDir,entry.name));
  if (row.schema_version!==1 || !/^github\.com\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(row.project) ||
      !['codex','claude'].includes(row.provider) || !['development','repair','review'].includes(row.phase) ||
      !['complete','partial','unknown'].includes(row.counts_status) || !row.run_id || runIds.has(row.run_id) ||
      (row.usage_events>0 && eventDigests.has(row.source_sha256)) ||
      fields.some(key=>row.tokens?.[key]!==null && !(Number.isSafeInteger(row.tokens?.[key]) && row.tokens[key]>=0))) {
    throw new Error('Invalid or duplicate usage receipt: '+entry.name);
  }
  runIds.add(row.run_id);
  if (row.usage_events>0) eventDigests.add(row.source_sha256);
  const project = row.project.slice('github.com/'.length);
  if (!usage.has(project)) usage.set(project,[]);
  usage.get(project).push(row);
}

const benchmarkUsage = new Map();
const benchmarkIds = new Set();
const benchmarkDigests = new Set();
const benchmarks = await read(path.join(root,'docs/migration-goal/benchmark-usage.json'));
const benchmarkPath = /^trials\/(?:[\w-]+\/)+[\w-]+\.json$/;
async function benchmarkSource(source, sha256) {
  if (!benchmarkPath.test(source ?? '')) throw new Error('Invalid benchmark usage source: '+source);
  const bytes = await readFile(path.join(root,'docs',source));
  if (createHash('sha256').update(bytes).digest('hex')!==sha256) {
    throw new Error('Benchmark usage source digest differs: '+source);
  }
  return JSON.parse(bytes);
}
for (const row of benchmarks) {
  const source = row.source;
  const entryKey = JSON.stringify([row.project,row.run_id,row.mode ?? null]);
  const digestKey = JSON.stringify([row.sha256,row.execution?.sha256 ?? null,row.mode ?? null]);
  if (!buckets.has(row.project) || typeof row.run_id!=='string' || !row.run_id ||
      (row.mode!==undefined && !/^[a-z0-9_-]+$/.test(row.mode)) ||
      benchmarkIds.has(entryKey) || benchmarkDigests.has(digestKey)) {
    throw new Error('Invalid or duplicate benchmark usage record: '+source);
  }
  const raw = await benchmarkSource(source,row.sha256);
  if (row.execution) {
    const status = await benchmarkSource(row.execution.source,row.execution.sha256);
    if (!status.task_id || status.task_id!==raw.task_id || !status.started_at ||
        !status.plan_sha256 || status.plan_sha256!==raw.plan_sha256 ||
        (status.exit_code===0)!==raw.passed) {
      throw new Error('Benchmark execution receipt is not bound: '+source);
    }
  }
  const counters = row.mode ? raw.observed_inference_tokens?.[row.mode] : raw.observed_inference_tokens;
  const input = counters?.input_tokens ?? counters?.input ?? null;
  const evaluated = counters?.evaluated_input ?? null;
  const output = counters?.output_tokens ?? counters?.output ?? null;
  if ((input===null)===(evaluated===null) || output===null ||
      [input,evaluated,output].some(value=>value!==null && (!Number.isSafeInteger(value) || value<0)) ||
      typeof raw.passed!=='boolean') {
    throw new Error('Benchmark usage counters are missing or invalid: '+source);
  }
  benchmarkIds.add(entryKey);
  benchmarkDigests.add(digestKey);
  if (!benchmarkUsage.has(row.project)) benchmarkUsage.set(row.project,[]);
  benchmarkUsage.get(row.project).push({...row,passed:raw.passed,input_tokens:input,evaluated_input_tokens:evaluated,output_tokens:output});
}

const projects = [...new Set([...buckets.keys(),...measured.keys(),...usage.keys()])].sort().map(project=>{
  const invocations = usage.get(project) ?? [];
  const inferenceRuns = benchmarkUsage.get(project) ?? [];
  const acceptance = independentlyAccepted.get(project);
  const valueScore = acceptance?.value_score ?? valueScores.get(project) ?? null;
  if (acceptance && !invocations.some(run=>run.run_id===acceptance.review_run_id && run.phase==='review' &&
      run.outcome==='success')) throw new Error('Independent review invocation receipt is missing: '+project);
  const observed = invocations.filter(run=>run.tokens.total_tokens!==null);
  const knownTotals = Object.fromEntries(fields.map(key=>{
    const reported = invocations.map(run=>run.tokens[key]).filter(value=>value!==null);
    return [key,reported.length?reported.reduce((a,b)=>a+b,0):null];
  }));
  return {project,qualification:acceptance?'confirmed':buckets.get(project)?.decision ?? 'pending_review',
    value_score:valueScore,in_project_pool:valueScore!==null && valueScore>=poolMinimum,
    reason:buckets.get(project)?.reason??null,publication:measured.get(project)??null,acceptance:acceptance??null,usage:{
      recorded_invocations:invocations.length, reported_tokens:knownTotals,
      failed_invocations:invocations.filter(run=>run.outcome==='failed').length,
      missing_or_partial_invocations:invocations.filter(run=>run.counts_status!=='complete').length,
      usage_coverage:observed.length?'reported_subset':'unknown',history_coverage:'not_reconciled',
      invocations:invocations.map(({project:_,...receipt})=>receipt),
    },benchmark_usage:{
      coverage:inferenceRuns.length?'reported_subset':'unknown',
      runs:inferenceRuns.map(({project:_,...receipt})=>receipt),
    }};
});
const pool = projects.filter(row=>row.in_project_pool).sort((a,b)=>b.value_score-a.value_score);
const status = {target:reviews.target,confirmed:independentlyAccepted.size,published_measured:measured.size,
  value_gate:{minimum_value_score:minimumValueScore,minimum_dimension:minimumDimensionScore},
  preselection:{minimum_value_score:poolMinimum,minimum_dimension:selection.minimum_dimension,candidates:preselection},
  project_pool:{target:poolTarget,minimum_value_score:poolMinimum,count:pool.length,
    confirmed:pool.filter(row=>row.acceptance).length,projects:pool.map(row=>row.project)},
  track_counts:Object.fromEntries(Object.keys(reviews.tracks).map(track=>[track,projects.filter(row=>row.qualification===track).length])),projects};
if (args[0]==='--export-public') {
  status.projects = projects.map(({project,value_score,in_project_pool,qualification,publication})=>({
    project,value_score,in_project_pool,qualification,
    publication: publication ? {repository:publication.repository,commit:publication.commit,evidence_level:publication.evidence_level} : null,
  }));
  delete status.preselection;
  console.log(JSON.stringify({schema_version:1,scope:'dated_public_snapshot',as_of:new Date().toISOString().slice(0,10),...status},null,2));
} else {
  console.log(JSON.stringify(status,null,2));
}
