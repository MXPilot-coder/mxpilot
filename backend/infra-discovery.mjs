import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { AdapterError } from './adapters.mjs';
import { loadSshPreset } from './ssh-preset.mjs';

const exec = promisify(execFile);
const queries = [
  ['inference-engine','"inference engine" in:description stars:>500 fork:false archived:false'],
  ['inference-engine','topic:inference-engine stars:>100 fork:false archived:false'],
  ['inference-engine','topic:llm-inference stars:>100 fork:false archived:false'],
  ['inference-serving','"inference server" in:description stars:>100 fork:false archived:false'],
  ['inference-serving','"inference serving" in:description stars:>80 fork:false archived:false'],
  ['inference-serving','"LLM gateway" in:description stars:>100 fork:false archived:false'],
  ['agent-harness','"agent harness" in:description stars:>300 fork:false archived:false'],
  ['agent-harness','"agent framework" in:description stars:>500 fork:false archived:false'],
];
const projectTarget=100;
const releases = [
  ['vllm-c500','refs/tags/v0.12.0'], ['llama.cpp','refs/tags/b6000'], ['whisper.cpp','refs/tags/v1.7.6'],
  ['sglang-c500','refs/heads/release/v0.5.7'],
  ['transformers-c500','refs/tags/v4.57.3'], ['outlines-c500','refs/tags/1.2.8'],
  ['lm-format-enforcer-c500','refs/tags/v0.11.3'],
  ['xgrammar-c500','refs/tags/v0.1.27'], ['llguidance-c500','refs/tags/v1.1.0'], ['guidance-c500','refs/tags/0.2.5'],
  ['openai-python-c500','refs/tags/v1.109.1'], ['langchain-c500','refs/tags/langchain-openai==0.3.35'],
  ['instructor-c500','refs/tags/v1.11.3'], ['pydantic-ai-c500','refs/tags/v1.0.0'], ['openai-agents-c500','refs/tags/v0.3.3'],
];
const focus = [
  ['sgl-project/sglang','inference-engine'],
  ['MetaX-MACA/vLLM-MetaX','inference-engine'], ['ai-dynamo/dynamo','prefill-decode'],
  ['LMCache/LMCache','prefill-decode'], ['MetaX-MACA/LMCache','prefill-decode'],
  ['kvcache-ai/Mooncake','prefill-decode'], ['MetaX-MACA/Mooncake','prefill-decode'],
];
const route='/local/v1/ssh-batches';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identity=(url,commit)=>`${url.toLowerCase()}@${commit}`;
const githubProject=/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/i;
const projectIdentity=url=>({
  'https://github.com/metax-maca/vllm-metax':'https://github.com/vllm-project/vllm',
  'https://github.com/metax-maca/sglang':'https://github.com/sgl-project/sglang',
  'https://github.com/metax-maca/lmcache':'https://github.com/lmcache/lmcache',
  'https://github.com/metax-maca/mooncake':'https://github.com/kvcache-ai/mooncake',
}[url.toLowerCase()] ?? url.toLowerCase());
const fail=(status,code,message)=>{throw new AdapterError(status,code,message);};

async function resolveGitRefs(url, ref) {
  const {stdout}=await exec('git',['-c','credential.helper=','-c','http.extraHeader=',
    'ls-remote','--exit-code',url+'.git',ref,...(ref.startsWith('refs/tags/')?[ref+'^{}']:[])],{
    timeout:18000,maxBuffer:8192,windowsHide:true,env:{...process.env,GIT_TERMINAL_PROMPT:'0'},
  });
  const refs=new Map(stdout.trim().split(/\r?\n/).map(line=>line.split('\t').reverse()));
  const commit=refs.get(ref+'^{}') ?? refs.get(ref);
  return /^[0-9a-f]{40}$/.test(commit ?? '') ? commit : null;
}

export function createInfraDiscovery({dataDir,sourceLibrary,sshBatches,publisher,connections,resolveRef=resolveGitRefs}) {
  const file=path.join(dataDir,'infra-discovery.json');
  let active;
  async function read() {
    try {
      const value=JSON.parse(await readFile(file,'utf8'));
      if(value.schema_version!==1 || !Array.isArray(value.items))throw new Error();
      return value;
    } catch (error) {
      if(error.code==='ENOENT')return null;
      fail(503,'INFRA_SCAN_STORE_INVALID','上次 Infra 检索记录暂不可读。');
    }
  }
  const receipt=({submission_key,signature,...rest})=>rest;
  async function scan(body,key) {
    if (!body || typeof body!=='object' || Array.isArray(body) ||
        Object.keys(body).some(name=>!['dispatch','connection_id','auto_publish','policy_version'].includes(name)) ||
        typeof body.dispatch!=='boolean' || (body.auto_publish!==undefined && typeof body.auto_publish!=='boolean') ||
        (!body.dispatch && (body.connection_id!==undefined || body.auto_publish || body.policy_version!==undefined)) ||
        (body.dispatch && !/^connection_[a-f0-9-]{36}$/.test(body.connection_id ?? ''))) {
      fail(422,'INFRA_SCAN_INVALID','请选择仅检索，或指定已连接的 SSH 节点并提交迁移。');
    }
    const signature=hash(body);
    const previous=await read();
    if(previous?.submission_key===key){
      if(previous.signature!==signature)fail(409,'IDEMPOTENCY_CONFLICT','该提交对应另一份检索请求。');
      return receipt(previous);
    }
    const found=new Map();
    const warnings=[];
    const tag=(row,category,source,observedAt)=>{
      const id=row.url.toLowerCase();
      const current=found.get(id) ?? {url:row.url,repository:row.repository,stars:null,description:null,license:null,
        categories:[],sources:[],status:'needs_recipe'};
      if(source==='github_search' || !found.has(id))Object.assign(current,{stars:row.stars ?? null,
        description:row.description ?? null,license:row.license ?? null});
      current.categories=[...new Set([...current.categories,category])];
      current.sources=[...new Set([...current.sources,source])];
      if(observedAt)current.last_observed_at=observedAt;
      found.set(id,current);
      return current;
    };
    const observe=async(url,ref)=>{try{return await resolveRef(url,ref);}catch{return null;}};
    const known=Promise.all([
      ...releases.map(async ([preset,ref])=>{
        const recipe=await loadSshPreset(preset);
        const url=recipe.plan.source_url;
        return {url,preset,recipe,commit:await observe(url,ref)};
      }),
      ...focus.map(async ([name,category])=>{
        const url=`https://github.com/${name}`;
        return {url,category,ref:'HEAD',commit:await observe(url,'HEAD')};
      }),
    ]);
    for(const row of previous?.items ?? []){
      if(!githubProject.test(row.url) || row.fork===true || row.archived===true)continue;
      const {url,repository,description,stars,license}=row;
      for(const category of row.categories)for(const source of row.sources){
        tag({url,repository,description,stars,license},category,source,row.last_observed_at ?? previous.observed_at);
      }
    }
    const scans=await Promise.allSettled(queries.map(([,query])=>sourceLibrary.searchRepositories(query,{sort:'stars',limit:25})));
    for(const [index,entry] of scans.entries()){
      const [category]=queries[index];
      if(entry.status==='fulfilled'){
        const result=entry.value;
        for(const row of result.items)if(!row.fork && !row.archived)tag(row,category,'github_search',result.observed_at);
        if(result.incomplete)warnings.push({category,code:'GITHUB_PARTIAL_RESULTS'});
      }else{
        warnings.push({category,code:entry.reason?.code || 'GITHUB_SEARCH_UNAVAILABLE'});
      }
    }
    const [{body:{items:batches}}, publication] = await Promise.all([
      sshBatches.request({method:'GET',pathname:route}),publisher.snapshot(),
    ]);
    const existing=new Map(batches.flatMap(batch=>batch.jobs.filter(job=>job.status!=='skipped').map(job=>[
      identity(job.plan.source_url,job.plan.source_commit),{batch_id:batch.id,job_id:job.id,job_status:job.status},
    ])));
    const published=new Map(publication.bundles.map(bundle=>{
      const result=publication.publications.find(row=>row.bundle_id===bundle.id && row.status==='completed' &&
        row.default_branch_verified===true && row.remote_verified===true);
      return [bundle,result];
    }));
    const verified=new Map([...published].filter(([,result])=>result).map(([bundle,result])=>[
      identity(bundle.source.repository_url,bundle.source.commit),result.repository_url,
    ]));
    const measured=[...published].filter(([bundle,result])=>result && bundle.evidence?.execution==='direct_ssh' &&
      bundle.evidence?.status==='measured' && ['passed','bounded_inference_passed'].includes(bundle.evidence?.outcome));
    const completedProjects=new Map(measured.filter(([bundle])=>githubProject.test(bundle.source.repository_url)).map(([bundle,result])=>[
      projectIdentity(bundle.source.repository_url), result.repository_url,
    ]));
    const modelDeployments=new Set(measured.filter(([bundle])=>/^https:\/\/huggingface\.co\//i.test(bundle.source.repository_url))
      .map(([bundle])=>bundle.source.repository_url.toLowerCase()));
    const node=body.dispatch ? connections().find(item=>item.id===body.connection_id && item.can_run_ssh_batch) : null;
    for(const release of await known){
      if(!release.commit && !release.preset)continue;
      const row=tag({url:release.url,repository:new URL(release.url).pathname.slice(1),stars:null,description:null},
        release.category ?? 'inference-engine',release.commit?'git_ref':'recipe_catalog',release.commit?new Date().toISOString():undefined);
      row.observed_commit=release.commit;
      if(!release.preset)continue;
      row.preset=release.preset;
      row.commit=release.recipe.plan.source_commit;
      row.license=release.recipe.license;
      const id=identity(row.url,row.commit);
      if(verified.has(id)){
        row.status='published';row.publication_url=verified.get(id);
      }else if(existing.has(id)){
        row.status='existing_job';Object.assign(row,existing.get(id));
      }else if(release.commit!==row.commit){
        row.status=release.commit?'ref_changed':'ref_unavailable';
      }else if(body.dispatch && !node){
        row.status='ssh_unavailable';
      }else if(node && (node.observation?.gpu_name!==release.recipe.environment.device ||
          node.observation?.maca_version!==release.recipe.environment.maca_version ||
          (release.recipe.plan.memory_gib && !(node.observation?.memory_total_mib>=release.recipe.plan.memory_gib*1024)))){
        row.status='environment_mismatch';
      }else{
        row.status='eligible';
      }
    }
    for(const row of found.values()){
      const publicationUrl=completedProjects.get(projectIdentity(row.url));
      if (!row.preset && publicationUrl) Object.assign(row,{status:'related_publication',publication_url:publicationUrl});
    }
    const items=[...found.values()].sort((a,b)=>Number(Boolean(b.preset))-Number(Boolean(a.preset)) ||
      (b.stars ?? -1)-(a.stars ?? -1));
    const state={schema_version:1, id:'infra_'+randomUUID(),observed_at:new Date().toISOString(),
      dispatch:body.dispatch,items,warnings,queries:queries.map(([category,query])=>({category,query})),submission_key:key,signature,
      progress:{target_projects:projectTarget,completed_projects:completedProjects.size,candidate_repositories:items.length,
        model_deployments:modelDeployments.size}};
    const eligible=items.filter(row=>row.status==='eligible');
    if(body.dispatch && eligible.length){
      const selected=eligible.slice(0,10);
      const jobs=selected.map(row=>({preset:row.preset}));
      const input={title:'Infra 发现 · SSH 实机迁移',connection_id:node.id,jobs,auto_publish:body.auto_publish===true,
        ...(body.auto_publish?{policy_version:body.policy_version}:{})};
      try {
        const {body:batch}=await sshBatches.request({method:'POST',pathname:route,body:input,
          key:'infra-'+hash([input,selected.map(row=>row.commit)])});
        state.batch_id=batch.id;
        for(const row of selected){
          const job=batch.jobs.find(item=>item.preset===row.preset);
          Object.assign(row,{status:'submitted',batch_id:batch.id,job_id:job.id,job_status:job.status});
        }
      } catch(error){
        if (!error.code) throw error;
        state.dispatch_error={code:error.code,message:error.message};
      }
    }
    await mkdir(dataDir,{recursive:true});
    const temporary=file+'.'+randomUUID()+'.tmp';
    try { await writeFile(temporary,JSON.stringify(state,null,2),{flag:'wx'}); await rename(temporary,file); }
    finally { await unlink(temporary).catch(()=>{}); }
    return receipt(state);
  }
  return {
    async latest(){const saved=await read();return saved?receipt(saved):null;},
    run(body,key){
      if(active)fail(409,'INFRA_SCAN_RUNNING','已有一次 Infra 检索正在执行。');
      active=scan(body,key).finally(()=>{active=null;});
      return active;
    },
  };
}
