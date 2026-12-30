import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadInferenceTrial,loadNanochatTrial,loadVerifiedTrial} from '../src/verified-trial.js';
import {renderInferenceTrial,renderNanochatTrial,renderVerifiedTrial} from '../src/verified-trial-ui.js';

function fixtureFetch(transform = (_url,bytes) => bytes) {
  return async (url,options) => {
    assert.equal(options.credentials,'same-origin');
    assert.equal(options.redirect,'error');
    assert.match(url,/^\/docs\/trials\/vectoradd-20261117\/[\w.-]+$/);
    const bytes = await readFile(new URL('..'+url,import.meta.url));
    return new Response(transform(url,bytes));
  };
}

test('saved real GPU trial loads without SSH and preserves the limits of its evidence',async () => {
  const trial = await loadVerifiedTrial({fetchImpl:fixtureFetch()});
  assert.equal(trial.result.correctness.cases_passed,6);
  assert.equal(trial.result.correctness.elements_checked,67330);
  assert.equal(trial.result.correctness.max_abs_error,0);
  assert.equal(trial.result.automated_agent,false);
  assert.equal(trial.result.performance,'not_measured');
  assert.equal(trial.integrity.public_artifacts_verified,12);
  assert.equal(trial.integrity.binaries_verified,false);
  const html=renderVerifiedTrial(trial,null);
  for (const text of ['6 / 6','67,330','性能未测','未公开发布','本地 Codex 经 SSH 编排','非实时远程状态','二进制未在浏览器复核','run_evaluator.stdout.log','vectorAdd.maca.cpp']) assert.ok(html.includes(text),text);
  assert.doesNotMatch(html,/data-action="(?:run-action|create-batch|publication|demo)"/);
  assert.match(renderVerifiedTrial(trial,null,{compact:true}),/href="#runs"/);
});

test('missing, modified result, source, environment or logs cannot display verified success',async () => {
  for (const filename of ['result.json','vectorAdd.maca.cpp','evaluator.cpp','environment.json','run_evaluator.stdout.log']) {
    await assert.rejects(loadVerifiedTrial({fetchImpl:fixtureFetch((url,bytes)=>url.endsWith('/'+filename)?Buffer.concat([bytes,Buffer.from('edited')]):bytes)}),error=>error.code==='TRIAL_EVIDENCE_INVALID');
  }
  await assert.rejects(loadVerifiedTrial({fetchImpl:async()=>new Response('missing',{status:404})}),error=>error.code==='TRIAL_EVIDENCE_INVALID');
  const html=renderVerifiedTrial(null,'校验失败 <script>');
  assert.match(html,/校验失败 &lt;script&gt;/);
  assert.doesNotMatch(html,/GPU 正确性通过|6 \/ 6|67,330|摘要核对通过/);
});

test('Transformers 试跑保留 HTTP 验收结果，摘要不匹配时不展示通过',async () => {
  const fetchTrial=change=>async url=>{
    assert.match(url,/^\/docs\/trials\/transformers-maca-20261120\/attempt-20261120-02\/[\w.-]+$/);
    const bytes=await readFile(new URL('..'+url,import.meta.url));
    return new Response(change&&url.endsWith('/service.log')?Buffer.concat([bytes,Buffer.from('edited')]):bytes);
  };
  const trial=await loadInferenceTrial({fetchImpl:fetchTrial(false)});
  assert.equal(trial.result.provenance,'direct_ssh');
  assert.equal(trial.result.performance.status,'not_measured');
  const html=renderInferenceTrial(trial);
  assert.match(html,/7 \/ 7/);
  assert.match(html,/性能基线未测/);
  await assert.rejects(loadInferenceTrial({fetchImpl:fetchTrial(true)}),{code:'TRIAL_EVIDENCE_INVALID'});
});

test('NanoChat 历史验收从本地文件重载，发布接口离线时仍可显示',async () => {
  const fetchTrial=change=>async url=>{
    assert.match(url,/^\/docs\/trials\/nanochat-maca-20261123\/(summary|evaluation)\.json$/);
    const bytes=await readFile(new URL('..'+url,import.meta.url));
    return new Response(url.endsWith('/evaluation.json')&&change?Buffer.concat([bytes,Buffer.from(' ')]):bytes);
  };
  const trial=await loadNanochatTrial({fetchImpl:fetchTrial(false)});
  const html=renderNanochatTrial(trial,undefined);
  assert.match(html,/3 \/ 3/);
  assert.match(html,/SSH 历史试跑/);
  assert.match(html,/本机证据摘要一致/);
  assert.doesNotMatch(html,/Gitlink 提交已核验/);
  assert.match(renderNanochatTrial(trial,{publications:[{run_id:'nanochat-maca-20261123-reviewed',
    status:'completed',remote_verified:true,repository_url:'https://www.gitlink.org.cn/MXPilot/repo',branch:'mxpilot/commit/run'}]}),
  /Gitlink 提交已核验/);
  await assert.rejects(loadNanochatTrial({fetchImpl:fetchTrial(true)}),{code:'TRIAL_EVIDENCE_INVALID'});
});
