const base = '/docs/trials/vectoradd-20261117/';
const resultHash = 'f032b435d9f96b656d883be5edf2a713ac7d7a29cd03a533908578733365ec56';
const environmentHash = 'ed055e0f47e80304ce97a087d94c7b4caca08a68a45b252ebbac85e86804c1fb';
const inputs = ['vectorAdd.upstream.cu', 'vectorAdd.maca.cpp', 'evaluator.cpp'];
const steps = ['compile_sample', 'run_sample', 'compile_evaluator', 'run_evaluator'];
const publicArtifacts = ['manifest.json', ...inputs, ...steps.flatMap(name => [name + '.stdout.log', name + '.stderr.log'])];
const filenames = ['result.json', 'environment.json', 'verification.json', ...publicArtifacts];
const inferenceBase = '/docs/trials/transformers-maca-20261120/attempt-20261120-02/';
const inferenceResultHash = 'c91f41f449fb0b201ce41f4fff9726850556319f504c0c4a988dd5a74b3384f2';
const inferenceArtifacts = ['evaluation.json', 'service.log', 'evaluation.log'];
const nanochatBase = '/docs/trials/nanochat-maca-20261123/';
const nanochatHashes = {
  'summary.json': '8bf4a5c2db93844230d5dcdc2463db7ea0a472bef6e488aa34859cfd0a8df7dc',
  'evaluation.json': '7c7bf9f4d4c0bef54aa65ab58b8dbef4eefcd766f32e9bf91c0a09581898452e',
};
const invalid = () => Object.assign(new Error('真实试跑证据读取或校验失败，请查看原始报告；未将其计为已验证成果。'), {code:'TRIAL_EVIDENCE_INVALID'});
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');

// Read the saved trial only. No control-plane writes, remote execution or publication.
export async function loadVerifiedTrial({fetchImpl = fetch} = {}) {
  try {
    const documents = Object.fromEntries(await Promise.all(filenames.map(async name => {
      const response = await fetchImpl(base + name, {credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw invalid();
      return [name, new Uint8Array(await response.arrayBuffer())];
    })));
    const text = name => new TextDecoder().decode(documents[name]);
    const json = name => JSON.parse(text(name));
    if (await hash(documents['result.json']) !== resultHash || await hash(documents['environment.json']) !== environmentHash) throw invalid();
    const result = json('result.json'), manifest = json('manifest.json'), environment = json('environment.json'), verification = json('verification.json');
    for (const name of publicArtifacts) {
      const expected = result.artifacts?.[name];
      if (!expected || documents[name].length !== expected.size_bytes || await hash(documents[name]) !== expected.sha256) throw invalid();
    }
    for (const name of inputs) {
      const expected = manifest.files?.[name];
      if (!expected || expected.sha256 !== result.artifacts[name].sha256 || expected.size_bytes !== documents[name].length) throw invalid();
    }
    if (manifest.source_repository !== 'https://github.com/NVIDIA/cuda-samples' || manifest.source_commit !== result.source_commit || result.status !== 'passed' || result.automated_agent !== false || manifest.automated_agent !== false || result.performance !== 'not_measured' || result.cuda_baseline !== 'not_available' || manifest.container_digest !== null || manifest.publication !== 'not_requested') throw invalid();
    if (result.steps?.length !== steps.length || result.steps.some((step, i) => step.name !== steps[i] || step.exit_code !== 0 || step.timed_out !== false || step.stdout !== text(step.name + '.stdout.log') || step.stderr !== text(step.name + '.stderr.log'))) throw invalid();
    const evaluator_stdout = text('run_evaluator.stdout.log');
    const line = evaluator_stdout.split('\n').find(value => value.startsWith('MXPILOT_EVALUATOR '));
    const correctness = JSON.parse(line?.slice('MXPILOT_EVALUATOR '.length));
    const expected = result.correctness;
    if (!expected || ['cases_passed','cases_total','elements_checked','max_abs_error','device_count'].some(key => correctness[key] !== expected[key]) || correctness.cases_passed !== manifest.limits.cases.length || correctness.cases_total !== correctness.cases_passed || correctness.elements_checked !== manifest.limits.cases.reduce((a,b) => a+b,0) || !Number.isFinite(correctness.max_abs_error) || correctness.max_abs_error > manifest.limits.max_abs_error || correctness.device_count < 1) throw invalid();
    if (verification.result_sha256 !== resultHash || verification.environment_sha256 !== environmentHash || verification.source_blob_verified !== true || verification.all_artifact_hashes_match !== true || verification.automated_agent !== false || verification.performance !== 'not_measured') throw invalid();
    return {manifest,result,verification,environment,evaluator_stdout,checked_at:new Date().toISOString(),integrity:{public_artifacts_verified:publicArtifacts.length,document_hashes_verified:publicArtifacts.length+2,recorded_artifacts:Object.keys(result.artifacts).length,binaries_verified:false}};
  } catch { throw invalid(); }
}

export async function loadInferenceTrial({fetchImpl = fetch} = {}) {
  try {
    const files = Object.fromEntries(await Promise.all(['result.json', ...inferenceArtifacts].map(async name => {
      const response = await fetchImpl(inferenceBase + name, {credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw invalid();
      return [name, new Uint8Array(await response.arrayBuffer())];
    })));
    if (await hash(files['result.json']) !== inferenceResultHash) throw invalid();
    const decode = name => JSON.parse(new TextDecoder().decode(files[name]));
    const result = decode('result.json');
    for (const name of inferenceArtifacts) {
      const expected = result.artifacts[name];
      if (files[name].length !== expected.bytes || await hash(files[name]) !== expected.sha256) throw invalid();
    }
    const evaluation = decode('evaluation.json');
    if (result.outcome !== 'success' || evaluation.passed !== true || result.provenance !== 'direct_ssh' ||
        result.performance?.status !== 'not_measured' || result.image_digest !== null) throw invalid();
    return {result, evaluation, checked_at:new Date().toISOString()};
  } catch { throw invalid(); }
}

export async function loadNanochatTrial({fetchImpl = fetch} = {}) {
  try {
    const documents = await Promise.all(Object.entries(nanochatHashes).map(async ([name, expected]) => {
      const response = await fetchImpl(nanochatBase + name, {
        credentials:'same-origin', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(12000),
      });
      if (!response.ok) throw invalid();
      const bytes = await response.arrayBuffer();
      if (await hash(bytes) !== expected) throw invalid();
      return JSON.parse(new TextDecoder().decode(bytes));
    }));
    const [summary, evaluation] = documents;
    const checks = evaluation.cases;
    const decode = checks.find(item => item.name === 'chunk_and_single_token_decode');
    if (summary.execution !== 'direct_ssh' || summary.evaluation_exit !== 0 ||
        evaluation.cases_passed !== checks.length || !Number.isFinite(decode?.max_abs_error)) throw invalid();
    return { summary, evaluation, decode };
  } catch { throw invalid(); }
}
