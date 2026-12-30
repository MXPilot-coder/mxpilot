import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createInfraDiscovery } from '../backend/infra-discovery.mjs';
import { loadSshPreset } from '../backend/ssh-preset.mjs';

test('Infra search dispatches only a matching frozen release and keeps candidates and deduplication receipts', async t => {
  const dataDir=await mkdtemp(path.join(os.tmpdir(),'mxpilot-infra-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const approved=await loadSshPreset('vllm-c500');
  const node={id:'connection_b596936c-27bf-4334-b464-27e72910af1b',can_run_ssh_batch:true,
    observation:{gpu_name:'MetaX C500',maca_version:'3.3.0.15',memory_total_mib:65536}};
  const queued=[];
  const urls=['https://github.com/vllm-project/vllm','https://github.com/MetaX-MACA/vLLM-MetaX',
    'https://huggingface.co/some/model'];
  const evidence={execution:'direct_ssh',status:'measured',outcome:'passed'};
  const publications=urls.map((url,index)=>({bundle_id:`bundle-${index}`,status:'completed',default_branch_verified:true,
    remote_verified:true,repository_url:`https://example.com/release-${index}`}));
  let submissions=0;
  const options={dataDir,connections:()=>[node],
    resolveRef:async url=>url===approved.plan.source_url?approved.plan.source_commit:'b'.repeat(40),
    sourceLibrary:{async searchRepositories(query){
      if(query.includes('harness'))throw Object.assign(new Error('temporary rate limit'),{code:'SOURCE_RATE_LIMIT'});
      return {items:[{repository:'sgl-project/sglang',url:'https://github.com/sgl-project/sglang',stars:5000}],incomplete:false};
    }},
    publisher:{async snapshot(){return {bundles:urls.map((repository_url,index)=>({id:`bundle-${index}`,
      source:{repository_url,commit:'a'.repeat(40)},evidence})),publications};}},
    sshBatches:{async request(input){
      if(input.method==='GET')return {body:{items:queued}};
      ++submissions;
      assert.deepEqual(input.body.jobs,[{preset:'vllm-c500'}]);
      assert.equal(input.body.policy_version,2);
      const batch={id:'batch-test',jobs:[{id:'ssh-test',status:'queued',preset:'vllm-c500',plan:approved.plan}]};
      queued.push(batch);
      return {body:batch};
    }},
  };
  const discovery=createInfraDiscovery(options);
  const preview=await discovery.run({dispatch:false},'preview-test');
  assert.equal(submissions,0);
  assert.equal(preview.items.find(row=>row.preset==='vllm-c500').status,'eligible');
  assert.equal(preview.items.find(row=>row.preset==='llama.cpp').status,'ref_changed');
  assert.equal(preview.items.find(row=>row.repository==='sgl-project/sglang').status,'needs_recipe');
  assert.equal(preview.warnings[0].code,'SOURCE_RATE_LIMIT');
  assert.equal(preview.progress.completed_projects,1);
  assert.equal(preview.progress.model_deployments,1);

  const input={dispatch:true,connection_id:node.id,auto_publish:true,policy_version:2};
  const first=await discovery.run(input,'dispatch-test');
  assert.equal(first.batch_id,'batch-test');
  assert.equal(first.items.find(row=>row.preset==='vllm-c500').job_id,'ssh-test');
  assert.deepEqual(await discovery.run(input,'dispatch-test'),first);
  assert.deepEqual(await createInfraDiscovery(options).latest(),first);
  const next=await discovery.run(input,'another-scan');
  assert.equal(next.items.find(row=>row.preset==='vllm-c500').status,'existing_job');
  assert.equal(submissions,1);
});
