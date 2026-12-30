import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,access} from 'node:fs/promises';
import {once} from 'node:events';
import os from 'node:os';
import path from 'node:path';
import {createBridge} from '../backend/bridge.mjs';

async function realBridge(t,{config,fetchImpl}={}) {
  const dataDir=await mkdtemp(path.join(os.tmpdir(),'mxpilot-real-only-'));
  if(config)await writeFile(path.join(dataDir,'bridge-config.json'),JSON.stringify(config));
  const archiveBytes='{"saved_mock_history":["retain-for-audit"]}\n';
  await writeFile(path.join(dataDir,'mock-state.json'),archiveBytes);
  const bridge=await createBridge({root:path.resolve('.'),dataDir,fetchImpl});
  bridge.server.listen(0,'127.0.0.1');await once(bridge.server,'listening');
  const origin=`http://127.0.0.1:${bridge.server.address().port}`;
  t.after(async()=>{bridge.server.closeAllConnections();await new Promise(resolve=>bridge.server.close(resolve));await rm(dataDir,{recursive:true,force:true});});
  const response=await fetch(origin+'/local/v1/session');
  const cookie=response.headers.get('set-cookie').split(';')[0],session=await response.json();
  let sequence=0;
  const call=(method,route,body,key='real-test-'+(++sequence))=>fetch(origin+route,{method,headers:{Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':session.csrf_token,'Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {bridge,session,call,dataDir,archiveBytes};
}

test('production Bridge starts as real and unconfigured without reading or altering Mock history',async t=>{
  let upstreamCalls=0;
  const f=await realBridge(t,{fetchImpl:async()=>{upstreamCalls++;throw new Error('unexpected external request');}});
  assert.equal(f.session.settings.mode,'legacy');assert.equal(f.session.settings.target_url,'');
  assert.equal(f.session.capabilities.mock_enabled,false);
  assert.deepEqual(f.session.capabilities.connection_modes,['v1','legacy']);
  const projects=await f.call('GET','/api/v1/projects');
  assert.equal(projects.status,503);assert.equal((await projects.json()).error.code,'CONTROL_PLANE_UNCONFIGURED');
  const events=await f.call('GET','/api/v1/events');
  assert.equal(events.status,200);assert.match(await events.text(),/stream.unavailable/);
  assert.equal(upstreamCalls,0);
  assert.equal(await readFile(path.join(f.dataDir,'mock-state.json'),'utf8'),f.archiveBytes);
  await assert.rejects(access(path.join(f.dataDir,'bridge-config.json')),error=>error.code==='ENOENT');
});

test('saved Mock mode cannot reactivate demos or replay their cached side effects; records are retained',async t=>{
  const demoBody={action:'advance'};
  const config={version:9,mode:'mock',target_url:'',connections:[],operations:{past_operation:{status:'succeeded',result:{demo:true}}},idempotency:{'old-demo-key':{signature:JSON.stringify({method:'POST',pathname:'/local/v1/demo/actions',body:demoBody}),result:{status:200,body:{demo:true}}}}};
  const f=await realBridge(t,{config});
  assert.equal(f.session.settings.mode,'legacy');assert.equal(f.session.settings.version,9);
  const original=await readFile(path.join(f.dataDir,'bridge-config.json'),'utf8');
  for(const [route,body,key]of [['/local/v1/demo/actions',demoBody,'old-demo-key'],['/local/v1/settings',{mode:'mock',target_url:'',expected_version:9},'old-mode-key']]){
    const response=await f.call('POST',route,body,key);assert.equal(response.status,409);assert.equal((await response.json()).error.code,'MOCK_DISABLED');
  }
  assert.equal(await readFile(path.join(f.dataDir,'bridge-config.json'),'utf8'),original);
  const saved=await f.call('POST','/local/v1/settings',{mode:'v1',target_url:'',expected_version:9});
  assert.equal(saved.status,200);assert.equal((await saved.json()).mode,'v1');
  const retained=JSON.parse(await readFile(path.join(f.dataDir,'bridge-config.json'),'utf8'));
  assert.deepEqual(retained.operations,config.operations);assert.deepEqual(retained.idempotency['old-demo-key'],config.idempotency['old-demo-key']);
  assert.equal(retained.version,10);assert.equal(retained.target_url,'');
  assert.equal(await readFile(path.join(f.dataDir,'mock-state.json'),'utf8'),f.archiveBytes);
  assert.equal((await f.call('GET','/api/v1/projects')).status,503);
});

test('failed real upstream stays unavailable and never returns example projects',async t=>{
  let calls=0;
  const f=await realBridge(t,{config:{version:1,mode:'legacy',target_url:'http://127.0.0.1:8000',connections:[],operations:{},idempotency:{}},fetchImpl:async()=>{calls++;throw new Error('offline');}});
  const response=await f.call('GET','/api/v1/projects');
  assert.equal(response.status,503);const body=await response.json();
  assert.equal(body.error.code,'CONTROL_PLANE_UNREACHABLE');assert.equal(body.items,undefined);
  assert.equal(calls,1);assert.equal(await readFile(path.join(f.dataDir,'mock-state.json'),'utf8'),f.archiveBytes);
});
