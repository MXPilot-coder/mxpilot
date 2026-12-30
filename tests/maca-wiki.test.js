import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { prepareMacaTask, readMacaWiki } from '../backend/maca-wiki.mjs';
import { createPublisher } from '../backend/publisher.mjs';

const root = path.resolve('.');
const plan = { id:'plan-one', status:'frozen', source_url:'https://github.com/jmaczan/tiny-vllm',
  source_commit:'a'.repeat(40), criteria:'Run the frozen inference evaluator.' };
const environment = { family:'inference-engine', device:'MetaX C500', maca_version:'3.3.0.15',
  framework_version:'2.8.0+metax3.3.0.2', signals:['kv-cache','rustbpe'] };

async function fixture(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'mxpilot-wiki-'));
  t.after(() => rm(dataDir, { recursive:true, force:true }));
  return {root, dataDir};
}

test('MacaWiki links historical evidence and only reuses cards with matching scope', async t => {
  const wiki = await readMacaWiki(await fixture(t));
  assert.ok(wiki.items.some(card=>card.id==='vllm-metax-qwen3-c500-20261127:verify-vllm-worker-and-http'));
  assert.ok(wiki.items.every(card => card.evidence.every(file=>file.sha256 && file.url.startsWith('/docs/trials/'))));
  const task = prepareMacaTask(plan,environment,wiki);
  assert.equal(task.dispatch_authorized,false);
  assert.ok(task.suggestion_ids.some(id=>id.endsWith(':chunked-kv-state')));
  assert.ok(task.suggestion_ids.some(id=>id.endsWith(':noninteractive-maca-runtime')));
  assert.ok(task.suggestion_ids.every(id=>!id.endsWith(':optional-tokenizer-import')));
  assert.ok(prepareMacaTask(plan,{...environment,signals:['vllm']},wiki)
    .suggestion_ids.some(id=>id.endsWith(':check-vllm-vendor-wheels')));
  assert.ok(prepareMacaTask({...plan,source_url:'https://github.com/karpathy/nanochat'},environment,wiki)
    .suggestion_ids.some(id=>id.endsWith(':optional-tokenizer-import')));
  assert.equal(prepareMacaTask(plan,{...environment,maca_version:'4.0.0'},wiki).suggestion_ids.length,0);
  assert.equal(prepareMacaTask(plan,{...environment,framework_version:null},wiki).suggestion_ids.length,0);
  assert.deepEqual(prepareMacaTask(plan,{...environment,framework_version:'llama.cpp-b6000'},wiki).suggestion_ids,
    ['nanochat-maca-20261123:chunked-kv-state']);
  assert.deepEqual(prepareMacaTask(plan,{...environment,framework_version:'whisper.cpp-v1.7.6',signals:['ggml-blas']},wiki).suggestion_ids,
    ['llama-cpp-maca-20261126:observe-ggml-blas-dispatch']);
  assert.equal(prepareMacaTask(plan,{...environment,family:'harness'},wiki).suggestion_ids.length,0);
  assert.throws(()=>prepareMacaTask({...plan,status:'draft'},environment,wiki),{code:'MACA_WIKI_TASK_INVALID'});
});

function manifest({ passed, device = 'MetaX C500' }) {
  const document = {
    schema_version:1, maca_version:environment.maca_version, device, framework_version:null,
    cards:[{key:'engine-startup-preflight',title:'检查推理适配环境',observation:'导入前需核对环境',
      suggestion:'运行版本与导入预检',limit:'此建议需要在匹配环境下确认',
      families:['inference-engine'],signals:[],scope:'matching_environment'}],
  };
  const evidence = { device:'MetaX C500', visible_vram_bytes:64*1024**3, maca_version:environment.maca_version,
    framework:environment.framework_version, passed, checks:{inference:{passed}} };
  const files = [ ['maca-experience.json','report',document], ['evaluation.json','correctness_report',evidence] ]
    .map(([path,kind,value])=>{
      const content=JSON.stringify(value);
      return {path,kind,content,size_bytes:Buffer.byteLength(content),sha256:createHash('sha256').update(content).digest('hex')};
    });
  return {schema_version:1,run_id:'run-'+passed+'-'+device,source:{repository_url:plan.source_url,commit:plan.source_commit,license:'MIT'},
    evidence:{execution:'direct_ssh',status:'measured',outcome:'passed'},files};
}

test('MacaWiki automatically indexes reviewed passing SSH results, and rejects failed, mismatched and edited records', async t => {
  const context = await fixture(t);
  const original = (await readMacaWiki(context)).items;
  const publisher = await createPublisher({dataDir:context.dataDir,vault:{get:async()=>null}});
  t.after(()=>publisher.close());
  const ingest = async (input,key) => (await publisher.request({
    method:'POST',pathname:'/local/v1/publisher/bundles',body:{manifest:input},key:'import-'+key,
  })).body;
  const review = async (bundle,key) => publisher.request({
    method:'POST',pathname:'/local/v1/publisher/bundles/'+bundle.id+'/approve',key:'review-'+key,
    body:{policy_version:1,expected_version:bundle.version,manifest_sha256:bundle.manifest_sha256,content_reviewed:true,license_confirmed:true},
  });
  const good = await ingest(manifest({passed:true}),'good');
  assert.deepEqual((await readMacaWiki(context)).items,original);
  await review(good,'good');
  await review(await ingest(manifest({passed:false}),'failed'),'failed');
  await review(await ingest(manifest({passed:true,device:'different GPU'}),'wrong'),'wrong');
  const wiki = await readMacaWiki(context);
  assert.equal(wiki.items.length,original.length+1);
  const learned = wiki.items.find(card=>card.id.startsWith(good.manifest_sha256));
  assert.equal(learned.environment.framework_version,environment.framework_version);
  assert.equal(learned.evidence[0].bundle_id,good.id);
  assert.ok(prepareMacaTask(plan,environment,wiki).suggestion_ids.includes(learned.id));
  const file = path.join(context.dataDir,'publisher-state.json');
  const state = JSON.parse(await readFile(file,'utf8'));
  state.bundles.find(bundle=>bundle.id===good.id).manifest.files[0].content += ' ';
  await writeFile(file, JSON.stringify(state));
  assert.deepEqual((await readMacaWiki(context)).items,original);
});
