import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { createSshBatchQueue } from '../backend/ssh-batch.mjs';
import { manifestDigest } from '../backend/publish-bundle.mjs';
import { prepareMacaTask, readMacaWiki } from '../backend/maca-wiki.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const plans=['one','two'].map(id=>({id,title:'Plan '+id,status:'frozen',source_url:'https://github.com/example/'+id,
  source_commit:'a'.repeat(40),criteria:'Run the fixed acceptance suite.'}));
const environment={device:'MetaX C500',maca_version:'3.3.0.15',framework_version:'2.8.0+metax3.3.0.2',
  family:'inference-engine',signals:['kv-cache']};

function manifest(task,passed=true) {
  const framework=task.source_url.endsWith('/llama.cpp') ? 'llama.cpp-b6000'
    : task.source_url.endsWith('/whisper.cpp') ? 'whisper.cpp-v1.7.6' : environment.framework_version;
  const patch='diff --git a/inference.py b/inference.py\n';
  const files=[
    ['migration.patch','source_diff',patch],
    ['self-review.json','report',JSON.stringify({decision:'pass',patch_sha256:sha(patch)})],
    ['evaluation.json','correctness_report',JSON.stringify({passed,patch_sha256:sha(patch),checks:{gpu:{passed}},
      visible_vram_bytes:64*1024**3,device:environment.device,maca_version:environment.maca_version,framework})],
    ['REPORT.md','report','Bounded inference test.\n'],
    ['LICENSE','license','MIT\n'],
    ...(framework===environment.framework_version?[]:[
      ['ggml/src/ggml-blas/CMakeLists.txt','environment','add_library(blas)\n'],
      ['ggml/src/ggml-blas/ggml-blas.cpp','source_code','#include "ggml-blas-maca.h"\n'],
      ['ggml/src/ggml-blas/ggml-blas-maca.h','source_code','void maca_mul();\n'],
    ]),
  ].map(([path,kind,content])=>({path,kind,content,sha256:sha(content),size_bytes:Buffer.byteLength(content)}));
  return {schema_version:1,run_id:task.id,source:{repository_url:task.source_url,commit:task.source_commit,license:task.license},
    evidence:{status:'measured',outcome:'passed',execution:'direct_ssh',device:environment.device,maca_version:environment.maca_version,
      framework_version:framework,recipe_sha256:task.recipe.sha256},files};
}

async function fixture(t) {
  const dataDir=await mkdtemp(path.join(os.tmpdir(),'mxpilot-ssh-batch-'));
  const submissions=[],calls=[],bundles=[],publications=[],tasks=new Map();
  let connected=true,pass=true,loseReply=false;
  const publisherSettings={policy:{version:2,enabled:true,reviewed_only:true,namespace:'research',visibility:'public'},
    credential:{configured:true},account:{login:'research'}};
  const publisher={
    async snapshot(){return structuredClone({...publisherSettings,bundles,publications});},
    async request(input){
      calls.push(input);
      if(input.pathname.endsWith('/approve')){
        const b=bundles.find(row=>input.pathname.includes(row.id));
        b.review={content_reviewed:true,license_confirmed:true,manifest_sha256:b.manifest_sha256};
        b.status='reviewed';
        publications.push({status:'queued',bundle_id:b.id,run_id:b.run_id,manifest_sha256:b.manifest_sha256});
        await writeFile(path.join(dataDir,'publisher-state.json'),JSON.stringify({bundles}));
        return {body:b};
      }
      const value=input.body.manifest;
      const b={id:'bundle-'+value.run_id,run_id:value.run_id,manifest_sha256:manifestDigest(value),
        manifest:value,status:'pending_review',version:1};
      bundles.push(b);
      return {body:b};
    },
  };
  const node={
    async batchRequest(request){
      calls.push(request);
      if(request.action==='install_recipe'){
        const script=request.files['recipe.py.gz']
          ? gunzipSync(Buffer.from(request.files['recipe.py.gz'],'base64'))
          : Buffer.from(request.files['recipe.py'],'base64');
        assert.equal(sha(script),request.recipe.sha256);
        assert.ok(Buffer.byteLength(JSON.stringify(request))<=32000);
        return {...request.recipe,installed:true};
      }
      if(request.action==='submit'){
        assert.ok((await readFile(path.join(dataDir,'ssh-batches.json'),'utf8')).includes(request.task.id));
        const prior=tasks.get(request.task.id);
        if(prior)assert.deepEqual(prior,request.task);
        else {
          submissions.push(request.task.id);
          tasks.set(request.task.id,request.task);
        }
        if(loseReply){loseReply=false;throw new Error('Disconnected before receiving submit receipt');}
        return {id:request.task.id,stage:'migrating',updated_at:new Date().toISOString(),progress:{step:'compiling', ignored:'private-data'}};
      }
      if(request.action==='status') {
        const at=new Date().toISOString();
        return {id:request.id,stage:'passed',updated_at:at,events:['migrating','self_review','acceptance','passed'].map(stage=>({stage,at}))};
      }
      return {id:request.id,manifest:manifest(tasks.get(request.id),pass)};
    },
  };
  const create=()=>createSshBatchQueue({root:path.resolve('.'),dataDir,publisher,getPlan:id=>plans.find(p=>p.id===id),
    transport:id=>['node','second-node'].includes(id)&&connected?node:null,tickMs:15});
  let queue=await create();
  const get=async()=>(await queue.request({method:'GET',pathname:'/local/v1/ssh-batches'})).body.items;
  const close=async()=>{queue.close();await get();};
  t.after(async()=>{
    await close();
    assert.equal(path.dirname(path.resolve(dataDir)),path.resolve(os.tmpdir()));
    assert.match(path.basename(dataDir),/^mxpilot-ssh-batch-/);
    await rm(dataDir,{recursive:true,force:true});
  });
  const submit=(auto=true)=>queue.request({method:'POST',pathname:'/local/v1/ssh-batches',key:'test-create-batch',
    body:{title:'test',connection_id:'node',auto_publish:auto,policy_version:2,
      jobs:plans.map(plan=>({plan_id:plan.id,recipe_id:'recipe',recipe_sha256:'b'.repeat(64),license:'MIT',timeout_seconds:60,environment}))}});
  const presets=()=>queue.request({method:'POST',pathname:'/local/v1/ssh-batches',key:'test-presets',
    body:{title:'GGML',connection_id:'node',auto_publish:true,policy_version:2,
      jobs:[{preset:'llama.cpp'},{preset:'whisper.cpp'}]}});
  const modelPreset=()=>queue.request({method:'POST',pathname:'/local/v1/ssh-batches',key:'test-model-preset',
    body:{title:'Single GPU models',connection_id:'node',auto_publish:true,policy_version:2,
      jobs:[{preset:'qwen2.5-1.5b-instruct'}]}});
  const lane=(preset,connection_id='node')=>queue.request({method:'POST',pathname:'/local/v1/ssh-batches',
    key:'lane-'+preset+'-'+connection_id,body:{title:preset,connection_id,jobs:[{preset}],auto_publish:false}});
  return {get,submit,presets,modelPreset,lane,calls,submissions,bundles,publications,publisherSettings,
    wiki:()=>readMacaWiki({root:path.resolve('.'),dataDir}),
    stopConnection(){connected=false;},restoreConnection(){connected=true;},breakAcceptance(){pass=false;},
    async restart(){await close();queue=await create();},loseSubmitResponse(){loseReply=true;}};
}

test('parallel preparation on one node and an independent node all submit real job IDs',async t=>{
  const f=await fixture(t);
  const lanes=await Promise.all([f.lane('lm-format-enforcer-c500'),f.lane('outlines-c500'),
    f.lane('transformers-c500'),f.lane('llama.cpp','second-node')]);
  await eventually(()=>f.submissions.length===lanes.length);
  assert.deepEqual(new Set(f.submissions),new Set(lanes.map(lane=>lane.body.jobs[0].id)));
  assert.ok(lanes.slice(0,3).every(lane=>lane.body.jobs[0].parallel_preparation));
});

async function eventually(fn) {
  for(let attempt=0;attempt<100;attempt++){
    const value=await fn();
    if(value)return value;
    await new Promise(resolve=>setTimeout(resolve,15));
  }
  assert.fail('SSH batch did not reach the expected stage');
}

test('a model preset freezes the model revision and refuses to publish incomplete source artifacts',async t=>{
  const f=await fixture(t);
  const {body:batch}=await f.modelPreset();
  const job=batch.jobs[0];
  assert.equal(job.plan.source_url,'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct');
  assert.match(job.plan.source_commit,/^[a-f0-9]{40}$/);
  await eventually(async()=>{
    const stored=(await f.get()).find(row=>row.id===batch.id);
    return stored.status==='blocked' && stored.jobs[0].error==='SSH_BATCH_MODEL_DELIVERY_INVALID';
  });
  assert.deepEqual(f.submissions,[job.id]);
  assert.equal(f.bundles.length,0);
  assert.equal(f.publications.length,0);
});

test('SSH batch replays an uncertain submit, persists after restart, and starts job 2 only after verified publication',async t=>{
  const f=await fixture(t);
  f.loseSubmitResponse();
  const initial=(await f.submit()).body;
  const replay=await f.submit();
  assert.equal(replay.body.id,initial.id);
  const one=initial.jobs[0].id,two=initial.jobs[1].id;
  await eventually(async()=>f.publications[0]);
  assert.equal(f.calls.filter(call=>call.action==='submit'&&call.task.id===one).length,2);
  assert.deepEqual(f.submissions,[one]);
  assert.equal(f.calls.find(call=>call.sshBatchReview).sshBatchReview.run_id,one);
  f.stopConnection();
  await f.restart();
  f.publications[0].status='completed';
  await eventually(async()=>(await f.get())[0].jobs[0].status==='publishing');
  assert.deepEqual(f.submissions,[one]);
  Object.assign(f.publications[0],{remote_verified:true,commit:'c'.repeat(40),repository_url:'https://example.com/repo',branch:'mxpilot/commit/run'});
  await eventually(async()=>(await f.get())[0].jobs[0].status==='publishing');
  assert.deepEqual(f.submissions,[one]);
  f.publications[0].default_branch_verified=true;
  await eventually(async()=>(await f.get())[0].jobs[1].sync_status==='ssh_disconnected');
  assert.deepEqual(f.submissions,[one]);
  f.restoreConnection();
  await eventually(async()=>f.submissions.includes(two));
  assert.equal((await f.get())[0].jobs[0].publication.commit,'c'.repeat(40));
});

test('Built-in GGML presets install pinned recipes, reuse MacaWiki, and persist remote phase receipts',async t=>{
  const f=await fixture(t);
  const {body:batch}=await f.presets();
  const [llama,whisper]=batch.jobs;
  await eventually(async()=>f.publications[0]);
  const initial=f.calls.filter(call=>['install_recipe','submit'].includes(call.action));
  assert.deepEqual(initial.map(call=>call.action),['install_recipe','submit']);
  assert.equal(initial[0].recipe.id,llama.recipe.id);
  assert.match(initial[1].task.prompt,/chunked-kv-state/);
  await f.restart();
  const restored=(await f.get())[0].jobs[0];
  assert.deepEqual(restored.remote_events.map(event=>event.stage),['migrating','self_review','acceptance','passed']);
  assert.ok(Date.parse(restored.remote_synced_at));
  assert.equal(restored.acceptance.checks_passed,1);
  assert.equal(restored.rsi.outcome,'accepted');
  const accepted = f.bundles[0].manifest.files;
  assert.equal(JSON.parse(accepted.find(file=>file.path==='maca-rsi.json').content).evaluation_sha256,
    accepted.find(file=>file.path==='evaluation.json').sha256);
  const wiki = await f.wiki();
  assert.ok(wiki.reviews.some(row=>row.job_id===llama.id && row.outcome==='accepted'));
  const next = prepareMacaTask(llama.plan,{...environment,framework_version:'llama.cpp-b6000',signals:['kv-cache']},wiki);
  assert.ok(next.suggestion_ids.some(id=>id.endsWith(':verified-regression-baseline')));
  assert.deepEqual(f.submissions,[llama.id]);
  Object.assign(f.publications[0],{status:'completed',remote_verified:true,default_branch_verified:true,commit:'d'.repeat(40)});
  await eventually(async()=>f.submissions.includes(whisper.id));
  const second=f.calls.find(call=>call.action==='submit'&&call.task.id===whisper.id);
  assert.match(second.task.prompt,/observe-ggml-blas-dispatch/);
  assert.ok(f.calls.find(call=>call.action==='install_recipe'&&call.recipe.id===whisper.recipe.id));
  await eventually(async()=>f.publications[1]);
});

test('SSH batch blocks a failed evaluator and preserves manual review when authorization changes',async t=>{
  const failed=await fixture(t);
  failed.breakAcceptance();
  await failed.submit();
  await eventually(async()=>(await failed.get())[0].status==='blocked');
  assert.equal(failed.bundles.length,0);
  assert.equal(failed.submissions.length,1);
  assert.ok((await failed.wiki()).reviews.some(row=>row.outcome==='failed' && row.failure_code==='SSH_BATCH_EVIDENCE_MISMATCH'));

  const changed=await fixture(t);
  await changed.submit();
  changed.publisherSettings.policy.version++;
  await eventually(async()=>changed.bundles.length===1);
  assert.equal((await changed.get())[0].jobs[0].status,'awaiting_review');
  assert.equal(changed.publications.length,0);
});
