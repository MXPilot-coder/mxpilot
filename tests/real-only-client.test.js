import test from 'node:test';
import assert from 'node:assert/strict';
import {ConsoleApi,createConsoleApi} from '../src/api.js';

test('old Bridge saved in Mock cannot leak example projects before a real connection is configured',async t=>{
  const requests=[];
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(url);
    if(url==='/local/v1/session')return Response.json({settings:{mode:'mock',target_url:'',version:4},csrf_token:'test'});
    return Response.json({items:[]});
  });
  const api=await createConsoleApi();
  assert.equal(api.mode,'legacy');assert.equal(api.requiresRealConnection,true);
  await assert.rejects(api.get('/projects'),error=>error.code==='REAL_CONNECTION_REQUIRED');
  assert.deepEqual(requests,['/local/v1/session']);
  await api.localGet('/connections');
  assert.deepEqual(requests,['/local/v1/session','/local/v1/connections']);
});

test('real client rejects simulated responses and all demo writes even against an older server',async t=>{
  let calls=0,payload;
  t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json(payload);});
  const api=new ConsoleApi();api.mode='legacy';api.requiresRealConnection=false;
  for(const value of [{demo:true},{mode:'mock'},{items:[{id:'fake',demo:true}]},{results:[{id:'fake',demo:true}]},[{id:'fake',demo:true}]]){
    payload=value;await assert.rejects(api.get('/runs'),error=>error.code==='MOCK_RESPONSE_REJECTED');
  }
  const before=calls;
  await assert.rejects(api.localPost('/demo/actions',{action:'advance'}),error=>error.code==='MOCK_DISABLED');
  await assert.rejects(api.localPost('/settings',{mode:'mock'}),error=>error.code==='MOCK_DISABLED');
  assert.equal(calls,before);
  payload={items:[{id:'real-run',demo:false}]};
  assert.deepEqual(await api.get('/runs'),payload);
});

test('offline real service reports an error and never substitutes a success or sample collection',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('offline');});
  const api=new ConsoleApi();api.mode='legacy';api.requiresRealConnection=false;
  await assert.rejects(api.get('/projects'),error=>error.code==='BRIDGE_OFFLINE');
});
