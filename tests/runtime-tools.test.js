import test from 'node:test';
import assert from 'node:assert/strict';
import {createImagePreflightDraft,applyImagePreflightFields,renderImagePreflightForm,renderPreflightNodeNote,renderImageCheck,renderRuntimeTools} from '../src/runtime-tools.js';
import {assessImageCompatibility} from '../backend/image-compatibility.mjs';

const now=Date.parse('2026-11-19T12:00:00Z');
const project={id:'actual-project',name:'Kernel project',resolved_commit:'a'.repeat(40)};
const connection={id:'ssh-current',transport:'ssh',host:'gpu.example',port:22,username:'runner',observation:{observed_at:new Date(now).toISOString(),gpu_name:'MetaX C500',memory_total_mib:65536,memory_used_mib:1000,maca_version:'3.3.0.15',driver_version:'3.8.30',source:'ssh_read_only_probe'}};

test('guided preflight uses the selected node identity without turning physical hardware into trusted container or image facts',()=>{
  const before=JSON.stringify({project,connection}),draft=createImagePreflightDraft(project,connection);
  assert.equal(draft.project.source_commit,project.resolved_commit);
  assert.equal(draft.worker.connection_id,'ssh-current');
  assert.equal(draft.worker.gpus[0].model,'MetaX C500');
  assert.equal(draft.worker.gpus[0].visible_quota_gib,null);
  assert.equal(draft.worker.gpus[0].available_gib,null);
  assert.equal(draft.worker.driver_version,'3.8.30');
  assert.equal(draft.worker.evidence.verified,false);
  assert.equal(draft.image.maca_sdk,null);
  assert.equal(draft.image.digest,null);
  assert.equal(draft.image.source.verified,false);
  assert.deepEqual(draft.compatibility_rules,[]);
  const result=assessImageCompatibility(draft,{now});
  assert.equal(result.status,'unknown');
  assert.equal(result.execution_allowed,false);
  assert.equal(result.dispatch_authorized,false);
  assert.equal(JSON.stringify({project,connection}),before);
});

test('entering a fixed image reference and host-like versions cannot manufacture provenance or authorize execution',()=>{
  const draft=createImagePreflightDraft(project,connection),digest='sha256:'+'b'.repeat(64);
  const filled=applyImagePreflightFields(draft,{source_commit:project.resolved_commit,image_reference:'registry.example/team/maca@'+digest,image_backend:'maca',required_sdk:'3.3.0.15',required_os:'linux',required_architecture:'amd64',image_sdk:'3.3.0.15',image_os:'linux',image_architecture:'amd64',minimum_memory:'16',gpu_count:'1'});
  assert.equal(filled.image.digest,digest);
  assert.equal(filled.image.source.verified,false);
  assert.equal(filled.image.source.subject_digest,null);
  assert.equal(filled.worker.gpus[0].visible_quota_gib,null);
  assert.deepEqual(filled.compatibility_rules,[]);
  assert.equal(assessImageCompatibility(filled,{now}).execution_allowed,false);
  assert.equal(draft.image.digest,null);
  const empty=applyImagePreflightFields(draft,{});
  assert.equal(empty.project.requirements.minimum_visible_memory_gib,null);
  assert.equal(empty.project.requirements.minimum_gpu_count,null);
});

test('missing selected-node observations remain unknown and an old 16 GiB historical probe stays reference-only',()=>{
  const draft=createImagePreflightDraft(project,{id:'ssh-new',transport:'ssh'});
  assert.equal(draft.worker.captured_at,null);
  assert.deepEqual(draft.worker.gpus,[]);
  assert.match(renderPreflightNodeNote(null,{now}),/不.*采用历史 16 GiB/);
  const old={...connection,observation:{...connection.observation,observed_at:'2026-11-17T13:01:17Z'}};
  assert.match(renderPreflightNodeNote(old,{now}),/采样已过期/);
  const html=renderRuntimeTools({heartbeat:{remote_watchdog:'not_connected'},environment:{captured_at:'2026-11-17T13:01:17Z',maca_version:'3.3.0.15',devices:[{memory_gib:15.25}]}},null,null);
  assert.match(html,/历史环境参考（不自动作为当前目标）/);
  assert.match(html,/选择项目与目标节点/);
});

test('preflight form and actionable result escape imported text and label unknown as a completed gap check',()=>{
  const malicious='<img src=x onerror=alert(1)>',draft=createImagePreflightDraft(project,connection);
  const html=renderImagePreflightForm({projects:[{...project,name:malicious}],connections:[{...connection,label:malicious}],projectId:project.id,connectionId:connection.id,draft});
  assert.equal(html.includes(malicious),false);
  assert.ok(html.includes('&lt;img'));
  assert.match(html,/name="use_image_json"/);
  assert.match(html,/name="preflight_connection"/);
  const result=renderImageCheck({status:'unknown',summary:'资料不足',checks:[{id:'image.digest',status:'unknown',code:'IMAGE_NOT_PINNED',message:malicious,next_step:'提供固定镜像 digest'},{id:'schema',status:'compatible',code:'SCHEMA_VERSION_SUPPORTED',message:'已提供输入版本'}]});
  assert.match(result,/预检已完成：1 项待处理，1 项元数据检查通过/);
  assert.match(result,/下一步：提供固定镜像 digest/);
  assert.equal(result.includes(malicious),false);
  assert.match(result,/<details class="row-details"><summary>已通过/);
});
