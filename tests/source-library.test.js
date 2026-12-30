import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {createSourceLibrary,normalizeSourceInput} from '../backend/source-library.mjs';

const sha='a'.repeat(40);
const publicLookup=async()=>[{address:'93.184.216.34',family:4}];
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
const repository=(full_name='Example/Kernel',overrides={})=>({private:false,full_name,description:'A public CUDA kernel',default_branch:'main',license:{spdx_id:'MIT'},...overrides});
const githubFetch=url=>url.includes('/commits/')?json({sha}):json(repository());
async function fixture(t,{fetchImpl=githubFetch,lookupImpl=publicLookup,...options}={}){
  const dataDir=await mkdtemp(path.join(tmpdir(),'mxpilot-sources-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const calls=[];
  const library=createSourceLibrary({dataDir,lookupImpl,...options,fetchImpl:async(url,init)=>{calls.push({url,init});return fetchImpl(url,init);}});
  return {library,dataDir,calls,file:path.join(dataDir,'source-library.json')};
}
const atom=(id='2401.12345v2')=>`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/${id}</id><title>Verified &amp; reproducible CUDA</title><summary>A real metadata fixture.</summary><author><name>Ada Lovelace</name></author><author><name>Alan Turing</name></author><arxiv:doi xmlns:arxiv="http://arxiv.org/schemas/atom">10.1234/example</arxiv:doi></entry></feed>`;

test('normalizes repository, arXiv, DOI and web identities without authorizing execution',()=>{
  const repo=normalizeSourceInput({url:' https://www.github.com/Example/Kernel.git ',title:' My title '});
  assert.equal(repo.url,'https://github.com/Example/Kernel');assert.equal(repo.canonical_key,'github:example/kernel');assert.equal(repo.user_title,'My title');
  const arxiv=normalizeSourceInput({url:'https://arxiv.org/pdf/2401.12345v2.pdf'});
  assert.equal(arxiv.url,'https://arxiv.org/abs/2401.12345v2');assert.equal(arxiv.canonical_key,'arxiv:2401.12345');
  assert.equal(normalizeSourceInput({url:'arxiv:hep-th/9901001'}).canonical_key,'arxiv:hep-th/9901001');
  assert.equal(normalizeSourceInput({url:'doi:10.1234/EXAMPLE'}).canonical_key,'doi:10.1234/example');
  assert.equal(normalizeSourceInput({url:'https://example.org/paper?a=1#abstract'}).url,'https://example.org/paper?a=1');
});

test('rejects credentials, private addresses, secret queries, nonstandard ports and ambiguous inputs',async t=>{
  const {library,calls}=await fixture(t);
  const blocked=['http://example.org/paper','https://user:secret@example.org/paper','https://127.0.0.1/paper','https://2130706433/paper','https://10.0.0.1/paper','https://169.254.169.254/latest','https://100.64.0.1/paper','https://[::1]/paper','https://[::ffff:127.0.0.1]/paper','https://[fc00::1]/paper','https://localhost/paper','https://host.internal/paper','https://example.org:8443/paper','https://example.org/paper?api_key=secret'];
  for(const url of blocked)await assert.rejects(library.preview({url}),{code:'SOURCE_URL_BLOCKED'});
  for(const input of [{url:'https://github.com/a/b/tree/main'},{url:'https://github.com/a/b.git.git'},{url:'https://arxiv.org/abs/2401.12345',requested_ref:'main'},{url:'https://example.org/paper',kind:'github'},{url:'https://github.com/a/b',kind:'paper'},{url:'https://github.com/a/b',title:{}}])await assert.rejects(library.preview(input),{code:'SOURCE_INPUT_INVALID'});
  assert.equal(calls.length,0);
});

test('previews verified public metadata and a commit without persisting or executing',async t=>{
  const {library,calls,dataDir}=await fixture(t);
  const result=await library.preview({url:'https://github.com/Example/Kernel',title:'Unverified user title',requested_ref:'release/v1'});
  assert.equal(result.item.title,'Example/Kernel');assert.equal(result.item.user_title,'Unverified user title');assert.equal(result.item.commit,sha);assert.equal(result.item.license,'MIT');
  assert.equal(result.item.metadata_status,'verified');assert.equal(result.item.ingestion,'metadata_only');assert.equal(result.item.execution_authorized,false);assert.equal(result.item.demo,false);assert.equal(result.duplicate,false);
  assert.equal(calls[1].url,'https://api.github.com/repos/Example/Kernel/commits/release%2Fv1');
  for(const {init} of calls){assert.equal(init.method,'GET');assert.equal(init.redirect,'manual');assert.equal(init.credentials,'omit');assert.equal(init.headers.Authorization,undefined);assert.equal(init.headers.Cookie,undefined);}
  assert.deepEqual(await readdir(dataDir),[]);
});

test('imports persist across library recreation and preserve unrelated archives and Mock history',async t=>{
  const {library,dataDir,file}=await fixture(t);
  const preserved={'mock-state.json':'{"original":11}','discovery-archive.json':'{"original":74}','publisher-state.json':'{"original":true}'};
  for(const [name,bytes] of Object.entries(preserved))await writeFile(path.join(dataDir,name),bytes);
  const imported=await library.import({url:'https://github.com/Example/Kernel'},'first-import');
  assert.equal(imported.created,true);assert.equal(imported.duplicate,false);
  const reopened=createSourceLibrary({dataDir,fetchImpl:()=>{throw new Error('list must not fetch');},lookupImpl:publicLookup});
  const listed=await reopened.list();assert.deepEqual(listed.items,[imported.item]);assert.equal(listed.read_only,false);assert.equal(listed.demo,false);assert.equal(listed.execution_authorized,false);
  assert.equal(JSON.parse(await readFile(file,'utf8')).items.length,1);
  for(const [name,bytes] of Object.entries(preserved))assert.equal(await readFile(path.join(dataDir,name),'utf8'),bytes);
  assert.deepEqual((await readdir(dataDir)).sort(),[...Object.keys(preserved),'source-library.json'].sort());
});

test('duplicates preserve the original item and perform no extra network requests',async t=>{
  const {library,calls}=await fixture(t);
  const first=await library.import({url:'https://github.com/Example/Kernel',title:'First'},'one');
  const second=await library.import({url:'https://github.com/example/kernel.git',title:'Do not overwrite'},'two');
  const preview=await library.preview({url:'https://github.com/EXAMPLE/KERNEL'});
  assert.equal(second.created,false);assert.equal(second.duplicate,true);assert.deepEqual(second.item,first.item);assert.equal(preview.existing_id,first.item.id);assert.equal(calls.length,2);
});

test('idempotency replays are stable, different inputs conflict, and prototype-named keys are safe',async t=>{
  const {library,file}=await fixture(t);
  const first=await library.import({url:'https://github.com/Example/Kernel'},'__proto__');
  const replay=await library.import({url:'https://github.com/Example/Kernel'},'__proto__');
  assert.deepEqual(replay.item,first.item);assert.equal(replay.created,false);
  await assert.rejects(library.import({url:'https://github.com/Example/Other'},'__proto__'),{code:'IDEMPOTENCY_CONFLICT'});
  await library.import({url:'https://github.com/Example/Kernel'},'constructor');
  const stored=JSON.parse(await readFile(file,'utf8'));
  assert.equal(Object.hasOwn(stored.idempotency,'__proto__'),true);assert.equal(Object.hasOwn(stored.idempotency,'constructor'),true);assert.equal({}.item_id,undefined);assert.equal((await library.list()).items.length,1);
  await assert.rejects(library.import({url:'https://github.com/Example/Kernel'},''),{code:'IDEMPOTENCY_KEY_REQUIRED'});
});

test('concurrent same-source imports serialize and produce a single stored item',async t=>{
  const {library,calls}=await fixture(t);
  const results=await Promise.all([1,2,3].map(n=>library.import({url:'https://github.com/Example/Kernel'},`concurrent-${n}`)));
  assert.equal(results.filter(result=>result.created).length,1);assert.equal(new Set(results.map(result=>result.item.id)).size,1);assert.equal((await library.list()).items.length,1);assert.equal(calls.length,2);
});

test('missing or unverified GitHub repositories are rejected without creating source records',async t=>{
  for(const fetchImpl of [()=>json({},404),()=>json(repository('Other/Kernel')),()=>json(repository('Example/Kernel',{private:true}))]){
    const {library,dataDir}=await fixture(t,{fetchImpl});
    await assert.rejects(library.import({url:'https://github.com/Example/Kernel'},'missing'),error=>['SOURCE_NOT_FOUND','SOURCE_REPOSITORY_UNVERIFIED'].includes(error.code));
    assert.deepEqual(await readdir(dataDir),[]);
  }
});

test('rate limits, malformed responses and temporary failures remain honestly pending',async t=>{
  for(const fetchImpl of [()=>json({},403),()=>json({},503),()=>new Response('not json',{headers:{'content-type':'text/html'}}),()=>new Response('{broken',{headers:{'content-type':'application/json'}}),()=>{throw new Error('offline');}]){
    const {library}=await fixture(t,{fetchImpl});
    const {item}=await library.import({url:'https://github.com/Example/Kernel',title:'User label'},'pending');
    assert.equal(item.metadata_status,'pending_metadata');assert.equal(item.title,null);assert.equal(item.commit,null);assert.equal(item.license,null);assert.equal(item.user_title,'User label');assert.equal(item.provenance.check_result,'metadata_unavailable');assert.ok(item.warnings.length);assert.equal(item.execution_authorized,false);
  }
});

test('a missing or malformed commit produces an explicit warning while retaining verified repository metadata',async t=>{
  for(const fetchImpl of [url=>url.includes('/commits/')?json({},404):json(repository()),url=>url.includes('/commits/')?json({sha:'invalid'}):json(repository()),()=>json(repository('Example/Kernel',{default_branch:null}))]){
    const {library}=await fixture(t,{fetchImpl});const {item}=await library.preview({url:'https://github.com/Example/Kernel'});
    assert.equal(item.title,'Example/Kernel');assert.equal(item.metadata_status,'verified');assert.equal(item.commit,null);assert.match(item.warnings.join(' '),/尚未固定源码提交/);
  }
});

test('arXiv Atom title, authors and version are verified and PDF/abstract imports deduplicate',async t=>{
  const {library,calls}=await fixture(t,{fetchImpl:()=>new Response(atom(),{headers:{'content-type':'application/atom+xml; charset=UTF-8'}})});
  const first=await library.import({url:'https://arxiv.org/pdf/2401.12345v2.pdf'},'arxiv-one');
  const second=await library.import({url:'https://arxiv.org/abs/2401.12345'},'arxiv-two');
  assert.equal(first.item.title,'Verified & reproducible CUDA');assert.deepEqual(first.item.authors,['Ada Lovelace','Alan Turing']);assert.equal(first.item.arxiv_id,'2401.12345v2');assert.equal(first.item.doi,'10.1234/example');assert.equal(first.item.metadata_status,'verified');assert.equal(second.item.id,first.item.id);assert.equal(calls.length,1);
});

test('arXiv metadata must match the exact base identity and any requested version',async t=>{
  for(const id of ['2401.123456v2','2401.12345v1','9999.12345v2']){
    const {library}=await fixture(t,{fetchImpl:()=>new Response(atom(id),{headers:{'content-type':'application/atom+xml'}})});
    await assert.rejects(library.import({url:'https://arxiv.org/abs/2401.12345v2'},'wrong-arxiv'),{code:'SOURCE_NOT_FOUND'});
    assert.equal((await library.list()).items.length,0);
  }
});

test('Crossref DOI metadata is matched to the requested DOI and case variants deduplicate',async t=>{
  const {library,calls}=await fixture(t,{fetchImpl:()=>json({message:{DOI:'10.1234/Example',title:['Verified DOI paper'],author:[{given:'Ada',family:'Lovelace'}],abstract:'<jats:p>Metadata abstract</jats:p>'}})});
  const first=await library.import({url:'10.1234/EXAMPLE'},'doi-one');const second=await library.import({url:'https://dx.doi.org/10.1234/example'},'doi-two');
  assert.equal(first.item.title,'Verified DOI paper');assert.equal(first.item.description,'Metadata abstract');assert.deepEqual(first.item.authors,['Ada Lovelace']);assert.equal(second.item.id,first.item.id);assert.equal(calls.length,1);
});

test('encoded DOI reserved characters roundtrip through persistence without poisoning the source library',async t=>{
  const {library,dataDir}=await fixture(t,{fetchImpl:url=>json({message:{DOI:decodeURIComponent(new URL(url).pathname.slice('/works/'.length)),title:['Reserved DOI']}})});
  for(const [n,suffix] of ['question?part','hash#part','literal%value','segment/part'].entries()){
    const doi='10.1234/'+suffix;
    const imported=await library.import({url:'https://doi.org/10.1234/'+encodeURIComponent(suffix)},'encoded-'+n);
    assert.equal(imported.item.canonical_key,'doi:'+doi);assert.equal(normalizeSourceInput({url:imported.item.url}).canonical_key,imported.item.canonical_key);
  }
  const reopened=createSourceLibrary({dataDir});assert.equal((await reopened.list()).items.length,4);
});

test('encoded DOI slash and dot-segment combinations cannot create non-roundtripping records',async t=>{
  const {library,dataDir,calls}=await fixture(t);
  for(const suffix of ['a%2F..%2Fb','a%2F.%2Fb','..%2Fb','.%2Fb'])await assert.rejects(library.import({url:'https://doi.org/10.1234/'+suffix},'dot-segments'),{code:'SOURCE_INPUT_INVALID'});
  assert.equal(calls.length,0);assert.deepEqual(await readdir(dataDir),[]);
});

test('a Crossref miss can resolve through DataCite and two registry misses remain pending',async t=>{
  const {library,calls}=await fixture(t,{fetchImpl:url=>url.includes('crossref')?json({},404):json({data:{attributes:{doi:'10.5678/dataset',titles:[{title:'DataCite research artifact'}],creators:[{name:'Grace Hopper'}],descriptions:[{descriptionType:'Abstract',description:'An artifact.'}]}}})});
  const {item}=await library.import({url:'10.5678/dataset'},'datacite');
  assert.equal(item.title,'DataCite research artifact');assert.deepEqual(item.authors,['Grace Hopper']);assert.equal(item.metadata_status,'verified');assert.match(item.provenance.url,/api\.datacite\.org/);assert.equal(calls.length,2);
  const missing=await fixture(t,{fetchImpl:()=>json({},404)});const pending=await missing.library.import({url:'10.5678/unregistered'},'unregistered');assert.equal(pending.item.metadata_status,'pending_metadata');assert.equal(pending.item.title,null);assert.equal(pending.item.doi,'10.5678/unregistered');
});

test('mismatched DOI records cannot supply verified titles',async t=>{
  const {library}=await fixture(t,{fetchImpl:()=>json({message:{DOI:'10.1234/something-else',title:['Wrong paper']}})});
  const {item}=await library.import({url:'10.1234/example'},'wrong-doi');assert.equal(item.metadata_status,'pending_metadata');assert.equal(item.title,null);
});

test('public HTML supplies citation metadata as inert text while PDF links remain pending',async t=>{
  const html='<title>Fallback</title><meta name="citation_title" content="CUDA &amp; MACA"><meta name="citation_author" content="Ada"><meta name="citation_author" content="Grace"><meta name="citation_doi" content="10.1234/html"><script>throw new Error("never execute")</script>';
  const {library}=await fixture(t,{fetchImpl:()=>new Response(html,{headers:{'content-type':'text/html; charset=utf-8'}})});
  const {item}=await library.import({url:'https://example.org/paper',title:'User title'},'html');assert.equal(item.title,'CUDA & MACA');assert.deepEqual(item.authors,['Ada','Grace']);assert.equal(item.doi,'10.1234/html');assert.equal(item.ingestion,'metadata_only');assert.equal(item.execution_authorized,false);
  const pdf=await fixture(t,{fetchImpl:()=>new Response('%PDF',{headers:{'content-type':'application/pdf'}})});const result=await pdf.library.import({url:'https://example.org/paper.pdf'},'pdf');assert.equal(result.item.metadata_status,'pending_metadata');assert.equal(result.item.title,null);
});

test('paper repository associations require matching public GitHub metadata',async t=>{
  const html=()=>new Response('<title>Paper</title>',{headers:{'content-type':'text/html'}});
  const {library}=await fixture(t,{fetchImpl:url=>url.includes('api.github.com')?githubFetch(url):html()});
  const {item}=await library.import({url:'https://example.org/paper',repository_url:'https://github.com/Example/Kernel.git'},'association');assert.equal(item.repository_url,'https://github.com/Example/Kernel');assert.equal(item.commit,null);assert.equal(item.execution_authorized,false);
  const denied=await fixture(t,{fetchImpl:url=>url.includes('api.github.com')?json({},404):html()});await assert.rejects(denied.library.import({url:'https://example.org/paper',repository_url:'https://github.com/Example/Missing'},'denied-association'),{code:'SOURCE_NOT_FOUND'});assert.equal((await denied.library.list()).items.length,0);
});

test('private or mixed public/private DNS answers are blocked before a request',async t=>{
  for(const result of [[{address:'10.0.0.2',family:4}],[{address:'93.184.216.34',family:4},{address:'127.0.0.1',family:4}],[{address:'::ffff:10.0.0.1',family:6}],[{address:'2001:db8::1',family:6}]]){
    const {library,calls}=await fixture(t,{lookupImpl:async()=>result});await assert.rejects(library.import({url:'https://example.org/paper'},'private-dns'),{code:'SOURCE_URL_BLOCKED'});assert.equal(calls.length,0);
  }
});

test('redirect destinations are rechecked and API provider redirects stay on provider hosts',async t=>{
  for(const [url,location] of [['https://example.org/paper','https://127.0.0.1/secret'],['https://example.org/paper','http://example.org/insecure'],['https://github.com/Example/Kernel','https://other-public.example/repository']]){
    const {library,calls}=await fixture(t,{fetchImpl:()=>new Response(null,{status:302,headers:{location}})});await assert.rejects(library.import({url},'bad-redirect'),{code:'SOURCE_URL_BLOCKED'});assert.equal(calls.length,1);
  }
  const accepted=await fixture(t,{fetchImpl:url=>url.endsWith('/paper')?new Response(null,{status:302,headers:{location:'/article'}}):new Response('<title>Redirected paper</title>',{headers:{'content-type':'text/html'}})});
  const {item}=await accepted.library.import({url:'https://example.org/paper'},'public-redirect');assert.equal(item.url,'https://example.org/paper');assert.equal(item.provenance.url,'https://example.org/article');assert.equal(item.title,'Redirected paper');
});

test('response size and redirect count are bounded and cannot produce fabricated metadata',async t=>{
  let cancelled=false;
  const bigHeader=await fixture(t,{fetchImpl:()=>new Response(new ReadableStream({cancel(){cancelled=true;}}),{headers:{'content-length':String(2*1024*1024),'content-type':'text/html'}})});
  assert.equal((await bigHeader.library.import({url:'https://example.org/big'},'big-header')).item.metadata_status,'pending_metadata');assert.equal(cancelled,true);
  const bigBody=await fixture(t,{fetchImpl:()=>new Response('x'.repeat(1024*1024+1),{headers:{'content-type':'text/html'}})});assert.equal((await bigBody.library.import({url:'https://example.org/big'},'big-body')).item.title,null);
  const loop=await fixture(t,{fetchImpl:()=>new Response(null,{status:302,headers:{location:'/loop'}})});assert.equal((await loop.library.import({url:'https://example.org/loop'},'redirect-loop')).item.metadata_status,'pending_metadata');assert.equal(loop.calls.length,4);
});

test('DNS and fetch hangs have a bounded deadline and leave honest pending records',async t=>{
  const dns=await fixture(t,{lookupImpl:()=>new Promise(()=>{}),requestTimeoutMs:20});assert.equal((await dns.library.import({url:'https://example.org/paper'},'dns-timeout')).item.metadata_status,'pending_metadata');assert.equal(dns.calls.length,0);
  const fetch=await fixture(t,{fetchImpl:()=>new Promise(()=>{}),requestTimeoutMs:20});assert.equal((await fetch.library.import({url:'https://example.org/paper'},'fetch-timeout')).item.metadata_status,'pending_metadata');assert.equal(fetch.calls.length,1);
});

test('the default HTTPS transport pins checked DNS addresses and uses only GET',async t=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'mxpilot-source-native-'));t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const requests=[];
  t.mock.method(https,'request',(url,options,callback)=>{
    requests.push({url:url.href,options});
    options.lookup(url.hostname,{all:true},(error,rows)=>{assert.equal(error,null);assert.deepEqual(rows,[{address:'93.184.216.34',family:4}]);});
    const request=new EventEmitter();request.destroy=error=>request.emit('error',error);request.end=()=>queueMicrotask(()=>{const response=new EventEmitter();response.statusCode=200;response.headers={'content-type':'application/json'};response.destroy=()=>{};callback(response);response.emit('data',Buffer.from(JSON.stringify(url.href.includes('/commits/')?{sha}:repository())));response.emit('end');});return request;
  });
  const library=createSourceLibrary({dataDir,lookupImpl:publicLookup});const {item}=await library.import({url:'https://github.com/Example/Kernel'},'native');assert.equal(item.commit,sha);assert.equal(requests.length,2);for(const request of requests)assert.equal(request.options.method,'GET');
});

test('corrupt JSON, unsafe item fields and invalid idempotency records fail without rewriting history',async t=>{
  const {library,file,calls}=await fixture(t);await library.import({url:'https://github.com/Example/Kernel'},'valid');const original=await readFile(file,'utf8');
  const variants=['{broken'];
  for(const change of [state=>{state.items[0].execution_authorized=true;},state=>{state.items[0].commit='fake';},state=>{state.items[0].authors={};},state=>{state.items[0].provenance.url='http://127.0.0.1/';},state=>{state.idempotency.valid={signature:'invalid',item_id:state.items[0].id};}]){const state=JSON.parse(original);change(state);variants.push(JSON.stringify(state));}
  for(const bytes of variants){await writeFile(file,bytes);await assert.rejects(library.list(),{code:'SOURCE_LIBRARY_INVALID'});await assert.rejects(library.import({url:'https://github.com/Example/Other'},'another'),{code:'SOURCE_LIBRARY_INVALID'});assert.equal(await readFile(file,'utf8'),bytes);}
  assert.equal(calls.length,2);
});

test('an existing writer lock returns a retryable conflict and preserves all files',async t=>{
  const {library,file,dataDir}=await fixture(t);await library.import({url:'https://github.com/Example/Kernel'},'before');const before=await readFile(file,'utf8');await writeFile(file+'.lock','another-writer');
  await assert.rejects(library.import({url:'https://github.com/Example/Other'},'during'),{code:'SOURCE_LIBRARY_BUSY'});assert.equal(await readFile(file,'utf8'),before);assert.equal(await readFile(file+'.lock','utf8'),'another-writer');assert.equal((await readdir(dataDir)).length,2);
});
