import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,rename,lstat,open,unlink} from 'node:fs/promises';
import path from 'node:path';

const MAX_RESPONSE=1024*1024,MAX_STORE=8*1024*1024,TIMEOUT=12000;
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const clean=(value,limit=1000)=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,limit):null;
export class SourceLibraryError extends Error {
  constructor(status,code,message){super(message);Object.assign(this,{status,code});}
}
const fail=(status,code,message)=>{throw new SourceLibraryError(status,code,message);};
const blocked=()=>fail(422,'SOURCE_URL_BLOCKED','仅接受不含凭据的公开 HTTPS 来源；不允许本机、内网地址或非标准端口。');
const invalid=()=>fail(422,'SOURCE_INPUT_INVALID','请输入有效的 GitHub 仓库、arXiv、DOI 或公开论文 HTTPS 链接。');
const storeInvalid=()=>fail(503,'SOURCE_LIBRARY_INVALID','本地导入记录读取失败，原记录保持不变，请核对备份。');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const doiPath=value=>value.split('/').map(encodeURIComponent).join('/');
const timeoutError=()=>new SourceLibraryError(502,'SOURCE_TIMEOUT','来源元数据请求超时。');
async function within(promise,milliseconds){
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(timeoutError()),Math.max(1,milliseconds));})]);}
  finally{clearTimeout(timer);}
}

function publicAddress(value){
  const address=String(value).replace(/^\[|\]$/g,'');
  if(isIP(address)===4){
    const [a,b,c]=address.split('.').map(Number);
    return !(a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===168||(b===0&&(c===0||c===2))||(b===88&&c===99)))||(a===198&&(b===18||b===19||(b===51&&c===100)))||(a===203&&b===0&&c===113));
  }
  if(isIP(address)===6){
    const lower=address.toLowerCase();
    return /^[23][0-9a-f]{3}:/.test(lower)&&!/^2001:(?:0:|db8:|10:|20:)/.test(lower)&&!/^2002:/.test(lower);
  }
  return false;
}

function publicUrl(value){
  let url;try{url=new URL(value);}catch{invalid();}
  if(url.href.length>3000)invalid();
  if(url.protocol!=='https:'||url.username||url.password||(url.port&&url.port!=='443'))blocked();
  const host=url.hostname.toLowerCase().replace(/^\[|\]$/g,'');
  if(!host||host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||host.endsWith('.internal')||!host.includes('.')&&!isIP(host)||host.endsWith('.')||isIP(host)&&!publicAddress(host))blocked();
  for(const key of url.searchParams.keys())if(/(?:token|secret|password|authorization|api[_-]?key|signature|credential)/i.test(key))blocked();
  url.hash='';return url;
}

function githubUrl(value){
  const url=publicUrl(value);
  if(!['github.com','www.github.com'].includes(url.hostname)||url.search)invalid();
  const match=url.pathname.match(/^\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_.-]{1,100})\/?$/);
  if(!match)invalid();
  const owner=match[1],repo=match[2].replace(/\.git$/i,'');
  if(!repo||repo==='.'||repo==='..'||/\.git$/i.test(repo))invalid();
  return {url:`https://github.com/${owner}/${repo}`,owner,repo};
}

export function normalizeSourceInput(input){
  if(!object(input)||typeof input.url!=='string'||input.url.length>3000||!['auto','github','paper',undefined].includes(input.kind))invalid();
  let raw=input.url.trim();
  if(/^doi:/i.test(raw))raw=raw.slice(4).trim();
  if(/^10\.\d{4,9}\/\S+$/i.test(raw))raw='https://doi.org/'+doiPath(raw);
  if(/^arxiv:/i.test(raw))raw='https://arxiv.org/abs/'+raw.slice(6).trim();
  const url=publicUrl(raw),host=url.hostname.toLowerCase();
  const title=clean(input.title,1000)||null;
  if(input.title!==undefined&&typeof input.title!=='string')invalid();
  if(input.requested_ref!==undefined&&(typeof input.requested_ref!=='string'||!/^[A-Za-z0-9._/-]{1,150}$/.test(input.requested_ref)))invalid();
  let source;
  if(['github.com','www.github.com'].includes(host)){
    if(input.kind==='paper')invalid();
    const repo=githubUrl(url.href);
    source={kind:'repository',provider:'github',url:repo.url,canonical_key:`github:${repo.owner.toLowerCase()}/${repo.repo.toLowerCase()}`,github:repo,requested_ref:input.requested_ref||null};
  }else if(['arxiv.org','www.arxiv.org','export.arxiv.org'].includes(host)){
    const match=url.pathname.match(/^\/(?:abs|pdf)\/((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?)(?:\.pdf)?\/?$/i);
    if(!match||url.search)invalid();
    const id=match[1];source={kind:'paper',provider:'arxiv',url:`https://arxiv.org/abs/${id}`,canonical_key:'arxiv:'+id.replace(/v\d+$/,''),arxiv_id:id};
  }else if(['doi.org','dx.doi.org','www.doi.org'].includes(host)){
    let doi;try{doi=decodeURIComponent(url.pathname.slice(1));}catch{invalid();}
    if(!/^10\.\d{4,9}\/\S+$/i.test(doi)||url.search||doi.split('/').some(segment=>segment==='.'||segment==='..'))invalid();
    doi=doi.toLowerCase();source={kind:'paper',provider:'doi',url:'https://doi.org/'+doiPath(doi),canonical_key:'doi:'+doi,doi};
  }else source={kind:'paper',provider:'web',url:url.href,canonical_key:'web:'+url.href};
  if(input.kind==='github'&&source.provider!=='github')invalid();
  if(source.kind==='paper'&&input.requested_ref!==undefined)invalid();
  if(publicUrl(source.url).href!==source.url)invalid();
  const repository=input.repository_url?githubUrl(input.repository_url):null;
  if(source.kind==='repository'&&repository)invalid();
  return {...source,user_title:title,associated_repository:repository};
}

const xmlText=value=>clean(String(value||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]*>/g,' ').replace(/&(?:amp|lt|gt|quot|apos);/g,m=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[m])).replace(/&#(x[0-9a-f]+|\d+);/gi,(_,n)=>{const point=n[0].toLowerCase()==='x'?parseInt(n.slice(1),16):Number(n);return point>0&&point<=0x10ffff?String.fromCodePoint(point):'';}));
const xmlTag=(xml,name)=>xmlText(xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`,'i'))?.[1]);
function htmlMetadata(html){
  const metadata=new Map();
  for(const tag of html.matchAll(/<meta\s[^>]*>/gi)){
    const attrs=Object.fromEntries([...tag[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map(m=>[m[1].toLowerCase(),m[2]??m[3]??m[4]]));
    const key=(attrs.name||attrs.property||'').toLowerCase();
    if(key&&attrs.content){const list=metadata.get(key)||[];list.push(xmlText(attrs.content));metadata.set(key,list);}
  }
  return {title:metadata.get('citation_title')?.[0]||metadata.get('og:title')?.[0]||xmlTag(html,'title')||null,authors:(metadata.get('citation_author')||[]).filter(Boolean).slice(0,100),doi:metadata.get('citation_doi')?.[0]||null};
}

async function readBounded(response){
  if(Number(response.headers.get('content-length'))>MAX_RESPONSE){await response.body?.cancel();fail(502,'SOURCE_TOO_LARGE','来源响应超过元数据大小限制。');}
  if(!response.body)return Buffer.alloc(0);
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_RESPONSE){await reader.cancel();fail(502,'SOURCE_TOO_LARGE','来源响应超过元数据大小限制。');}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  return Buffer.concat(chunks);
}

export function createSourceLibrary({dataDir,fetchImpl=globalThis.fetch,lookupImpl=lookup,requestTimeoutMs=TIMEOUT}={}){
  if(typeof dataDir!=='string'||!path.isAbsolute(dataDir))throw new TypeError('Absolute dataDir required');
  if(!Number.isFinite(requestTimeoutMs)||requestTimeoutMs<1||requestTimeoutMs>TIMEOUT)throw new TypeError('requestTimeoutMs must be between 1 and 12000');
  const file=path.join(dataDir,'source-library.json'),lockFile=file+'.lock';let queue=Promise.resolve();
  const serialize=task=>{const pending=queue.then(task);queue=pending.catch(()=>{});return pending;};

  async function addresses(url){
    const host=url.hostname.replace(/^\[|\]$/g,'');
    const result=isIP(host)?[{address:host,family:isIP(host)}]:await lookupImpl(host,{all:true,verbatim:true});
    if(!Array.isArray(result)||!result.length)fail(502,'SOURCE_DNS_FAILED','来源域名暂时无法解析。');
    if(result.some(item=>!publicAddress(item.address)||isIP(item.address)!==item.family))blocked();
    return result;
  }
  async function nativeGet(url,resolved,headers,milliseconds){
    return new Promise((resolve,reject)=>{
      let timer;
      const finish=(callback,value)=>{clearTimeout(timer);callback(value);};
      const request=https.request(url,{method:'GET',headers,servername:isIP(url.hostname.replace(/^\[|\]$/g,''))?undefined:url.hostname,lookup:(_host,options,callback)=>{
        const rows=options?.family?resolved.filter(row=>row.family===options.family):resolved;
        if(!rows.length){callback(new Error('Address family unavailable'));return;}
        if(options?.all)callback(null,rows);else callback(null,rows[0].address,rows[0].family);
      }},response=>{
        response.once('error',error=>finish(reject,error));
        const header=new Headers(Object.entries(response.headers).filter(([,v])=>v!==undefined).map(([k,v])=>[k,Array.isArray(v)?v.join(','):String(v)]));
        if([301,302,303,307,308].includes(response.statusCode)||Number(header.get('content-length'))>MAX_RESPONSE){finish(resolve,{status:response.statusCode,headers:header,body:Buffer.alloc(0)});response.destroy();return;}
        const chunks=[];let size=0;
        response.on('data',chunk=>{size+=chunk.length;if(size>MAX_RESPONSE){finish(reject,new SourceLibraryError(502,'SOURCE_TOO_LARGE','来源响应超过元数据大小限制。'));response.destroy();}else chunks.push(chunk);});
        response.once('end',()=>finish(resolve,{status:response.statusCode,headers:header,body:Buffer.concat(chunks)}));
        response.once('aborted',()=>finish(reject,new SourceLibraryError(502,'SOURCE_METADATA_UNAVAILABLE','来源元数据传输中断。')));
      });
      timer=setTimeout(()=>request.destroy(timeoutError()),milliseconds);
      request.once('error',error=>finish(reject,error));request.end();
    });
  }
  async function get(value,{accept='application/json',providerHosts=null}={}){
    let url=publicUrl(value);const deadline=Date.now()+requestTimeoutMs;
    const remaining=()=>{const milliseconds=deadline-Date.now();if(milliseconds<=0)throw timeoutError();return milliseconds;};
    for(let redirects=0;redirects<=3;redirects++){
      if(providerHosts&&!providerHosts.includes(url.hostname))blocked();
      const resolved=await within(addresses(url),remaining());
      const headers={Accept:accept,'User-Agent':'MXPilot-Console/0.2 (public research metadata)'};
      let response;
      if(fetchImpl===globalThis.fetch)response=await nativeGet(url,resolved,headers,remaining());
      else{
        const milliseconds=remaining();
        response=await within((async()=>{
          const fetched=await fetchImpl(url.href,{method:'GET',redirect:'manual',credentials:'omit',headers,signal:AbortSignal.timeout(milliseconds)});
          if([301,302,303,307,308].includes(fetched.status)){await fetched.body?.cancel();return {status:fetched.status,headers:fetched.headers,body:Buffer.alloc(0)};}
          return {status:fetched.status,headers:fetched.headers,body:await readBounded(fetched)};
        })(),milliseconds);
      }
      if(Number(response.headers.get('content-length'))>MAX_RESPONSE)fail(502,'SOURCE_TOO_LARGE','来源响应超过元数据大小限制。');
      if([301,302,303,307,308].includes(response.status)){
        const location=response.headers.get('location');if(!location||redirects===3)fail(502,'SOURCE_REDIRECT_FAILED','来源重定向无法安全确认。');
        url=publicUrl(new URL(location,url).href);continue;
      }
      if(response.status===404)fail(422,'SOURCE_NOT_FOUND','来源未找到，请核对链接或确认其公开可访问。');
      if(response.status<200||response.status>=300)fail(502,'SOURCE_METADATA_UNAVAILABLE','来源元数据暂时不可用，可保留待核实链接。');
      return {...response,url:url.href};
    }
  }
  const jsonBody=response=>{if(!/\bapplication\/(?:[^;]+\+)?json\b/i.test(response.headers.get('content-type')||''))fail(502,'SOURCE_METADATA_INVALID','来源未返回有效元数据。');try{return JSON.parse(response.body.toString('utf8'));}catch{fail(502,'SOURCE_METADATA_INVALID','来源未返回有效元数据。');}};

  async function githubMetadata(source){
    const root=`https://api.github.com/repos/${source.github.owner}/${source.github.repo}`;
    const response=await get(root,{providerHosts:['api.github.com']}),repo=jsonBody(response);
    if(repo.private!==false||typeof repo.full_name!=='string'||repo.full_name.toLowerCase()!==`${source.github.owner}/${source.github.repo}`.toLowerCase())fail(422,'SOURCE_REPOSITORY_UNVERIFIED','无法确认该仓库为对应的公开 GitHub 仓库。');
    let commit=null;const warnings=[];
    try{const ref=source.requested_ref||repo.default_branch;if(ref){const commitData=jsonBody(await get(root+'/commits/'+encodeURIComponent(ref),{providerHosts:['api.github.com']}));if(/^[a-f0-9]{40}$/i.test(commitData.sha||''))commit=commitData.sha;}}catch(error){if(error.code==='SOURCE_URL_BLOCKED')throw error;}
    if(!commit)warnings.push('尚未固定源码提交；导入不表示代码已验证或可执行。');
    return {title:clean(repo.full_name),description:clean(repo.description,3000),commit,license:clean(repo.license?.spdx_id,100)||null,authors:[],metadata_url:response.url,warnings};
  }
  async function metadata(source){
    if(source.provider==='github')return githubMetadata(source);
    if(source.provider==='arxiv'){
      const response=await get('https://export.arxiv.org/api/query?id_list='+encodeURIComponent(source.arxiv_id),{accept:'application/atom+xml',providerHosts:['export.arxiv.org','arxiv.org']});
      if(!/(?:atom\+xml|application\/xml|text\/xml)/i.test(response.headers.get('content-type')||''))fail(502,'SOURCE_METADATA_INVALID','arXiv 未返回有效论文元数据。');
      const entry=response.body.toString('utf8').match(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/i)?.[1];
      let entryId;
      try{const identifier=new URL(xmlTag(entry||'','id'));if(['arxiv.org','www.arxiv.org','export.arxiv.org'].includes(identifier.hostname))entryId=identifier.pathname.match(/^\/abs\/([^?#]+)$/)?.[1];}catch{}
      if(!entry||!entryId||entryId.replace(/v\d+$/,'')!==source.arxiv_id.replace(/v\d+$/,'')||/v\d+$/.test(source.arxiv_id)&&entryId!==source.arxiv_id)fail(422,'SOURCE_NOT_FOUND','未找到对应的 arXiv 论文。');
      return {title:xmlTag(entry,'title')||null,description:xmlTag(entry,'summary')||null,authors:[...entry.matchAll(/<author(?:\s[^>]*)?>([\s\S]*?)<\/author>/gi)].map(m=>xmlTag(m[1],'name')).filter(Boolean).slice(0,100),doi:xmlTag(entry,'arxiv:doi')||null,metadata_url:response.url,warnings:[]};
    }
    if(source.provider==='doi'){
      let response;
      try{response=await get('https://api.crossref.org/works/'+encodeURIComponent(source.doi),{providerHosts:['api.crossref.org']});}
      catch(error){
        if(error.code!=='SOURCE_NOT_FOUND')throw error;
        let alternate;
        try{alternate=await get('https://api.datacite.org/dois/'+encodeURIComponent(source.doi),{providerHosts:['api.datacite.org']});}
        catch(alternateError){if(alternateError.code==='SOURCE_NOT_FOUND')fail(502,'SOURCE_METADATA_UNAVAILABLE','DOI 注册源暂未提供可确认的元数据；链接保留为待核实来源。');throw alternateError;}
        const record=jsonBody(alternate).data,work=record?.attributes;
        if(!object(work)||typeof work.doi!=='string'||work.doi.toLowerCase()!==source.doi)fail(502,'SOURCE_METADATA_INVALID','DOI 元数据与输入不一致。');
        return {title:clean(work.titles?.[0]?.title)||null,description:xmlText(work.descriptions?.find(item=>item.descriptionType==='Abstract')?.description)||null,authors:Array.isArray(work.creators)?work.creators.map(author=>clean(author.name||[author.givenName,author.familyName].filter(Boolean).join(' '))).filter(Boolean).slice(0,100):[],doi:source.doi,metadata_url:alternate.url,warnings:[]};
      }
      const data=jsonBody(response),work=data.message;
      if(!object(work)||typeof work.DOI!=='string'||work.DOI.toLowerCase()!==source.doi)fail(502,'SOURCE_METADATA_INVALID','DOI 元数据与输入不一致。');
      return {title:clean(work.title?.[0])||null,description:xmlText(work.abstract)||null,authors:Array.isArray(work.author)?work.author.map(author=>clean([author.given,author.family].filter(Boolean).join(' '))).filter(Boolean).slice(0,100):[],doi:source.doi,metadata_url:response.url,warnings:[]};
    }
    const response=await get(source.url,{accept:'text/html,application/xhtml+xml'});
    if(!/(?:text\/html|application\/xhtml\+xml)/i.test(response.headers.get('content-type')||''))fail(502,'SOURCE_METADATA_UNAVAILABLE','链接可访问，但未提供可解析的网页元数据；可保留待核实来源。');
    return {...htmlMetadata(response.body.toString('utf8')),description:null,metadata_url:response.url,warnings:[]};
  }

  async function readStore(){
    try{
      const info=await lstat(file);if(!info.isFile()||info.isSymbolicLink()||info.size>MAX_STORE)storeInvalid();
      const state=JSON.parse(await readFile(file,'utf8'));
      if(!object(state)||state.schema_version!==1||!Array.isArray(state.items)||state.items.length>10000||!object(state.idempotency))storeInvalid();
      const text=(value,limit)=>value===null||typeof value==='string'&&value.length<=limit;
      const ids=new Set(),keys=new Set();
      for(const item of state.items){
        if(!object(item)||item.version!==1||!/^source_[a-z0-9-]+$/.test(item.id||'')||ids.has(item.id)||keys.has(item.canonical_key)||item.execution_authorized!==false||item.demo!==false||item.ingestion!=='metadata_only'||!['repository','paper'].includes(item.kind)||!['verified','pending_metadata'].includes(item.metadata_status)||!Number.isFinite(Date.parse(item.created_at))||!Number.isFinite(Date.parse(item.updated_at)))storeInvalid();
        if(!text(item.title,1000)||!text(item.user_title,1000)||!text(item.description,3000)||!text(item.requested_ref,150)||!text(item.license,100)||!text(item.doi,3000)||!text(item.arxiv_id,150)||!Array.isArray(item.authors)||item.authors.length>100||item.authors.some(author=>typeof author!=='string'||author.length>1000)||!Array.isArray(item.warnings)||item.warnings.length>100||item.warnings.some(warning=>typeof warning!=='string'||warning.length>1000)||item.commit!==null&&!/^[a-f0-9]{40}$/i.test(item.commit||''))storeInvalid();
        const normalized=normalizeSourceInput({url:item.url});if(normalized.canonical_key!==item.canonical_key||normalized.kind!==item.kind||normalized.provider!==item.provider)storeInvalid();
        if(item.metadata_status==='verified'&&!item.title)storeInvalid();
        if(item.repository_url!==null)githubUrl(item.repository_url);
        if(item.kind==='repository'&&item.repository_url!==item.url)storeInvalid();
        if(!object(item.provenance)||!Number.isFinite(Date.parse(item.provenance.fetched_at))||item.provenance.metadata_source!==item.provider||!['metadata_verified','metadata_unavailable'].includes(item.provenance.check_result))storeInvalid();
        publicUrl(item.provenance.url);
        ids.add(item.id);keys.add(item.canonical_key);
      }
      const operations=Object.entries(state.idempotency);
      if(operations.length>20000)storeInvalid();
      for(const [key,value] of operations)if(!/^[A-Za-z0-9._:-]{1,180}$/.test(key)||!object(value)||!/^[a-f0-9]{64}$/.test(value.signature||'')||!ids.has(value.item_id))storeInvalid();
      return state;
    }catch(error){if(error.code==='ENOENT')return {schema_version:1,items:[],idempotency:{}};if(error.code==='SOURCE_LIBRARY_INVALID')throw error;storeInvalid();}
  }
  async function saveStore(state){
    const temporary=file+'.'+randomUUID()+'.tmp';
    try{const bytes=JSON.stringify(state,null,2);if(Buffer.byteLength(bytes)>MAX_STORE)fail(413,'SOURCE_LIBRARY_FULL','来源库已达到本地存储上限。');await writeFile(temporary,bytes,{flag:'wx'});await rename(temporary,file);}finally{await unlink(temporary).catch(()=>{});}
  }
  async function collect(source){
    let values={},status='verified',warnings=[],check='metadata_verified';
    try{values=await metadata(source);warnings=values.warnings||[];if(!values.title){status='pending_metadata';warnings.push('未取得论文标题；该链接保留为待核实来源。');}}
    catch(error){if(error.status===422)throw error;status='pending_metadata';check='metadata_unavailable';warnings=['暂未取得可核实的来源元数据；标题、许可证与提交版本保持未知。'];}
    let repository_url=source.kind==='repository'?source.url:null;
    if(source.associated_repository){await githubMetadata({github:source.associated_repository,requested_ref:null});repository_url=source.associated_repository.url;}
    const time=new Date().toISOString();
    return {id:'source_'+randomUUID(),version:1,canonical_key:source.canonical_key,kind:source.kind,provider:source.provider,url:source.url,title:values.title||null,user_title:source.user_title,description:values.description||null,repository_url,requested_ref:source.requested_ref||null,commit:values.commit||null,license:values.license||null,authors:values.authors||[],doi:source.doi||values.doi||null,arxiv_id:source.arxiv_id||null,metadata_status:status,provenance:{fetched_at:time,metadata_source:source.provider,url:values.metadata_url||source.url,check_result:check},warnings,ingestion:'metadata_only',execution_authorized:false,demo:false,created_at:time,updated_at:time};
  }
  const envelope=()=>({schema_version:1,execution_authorized:false,demo:false});
  async function preview(input){
    const source=normalizeSourceInput(input),state=await readStore(),existing=state.items.find(item=>item.canonical_key===source.canonical_key);
    if(existing)return {...envelope(),item:existing,duplicate:true,existing_id:existing.id,warnings:existing.warnings};
    const item=await collect(source);return {...envelope(),item,duplicate:false,warnings:item.warnings};
  }
  async function importSource(input,idempotencyKey){
    const source=normalizeSourceInput(input);
    if(typeof idempotencyKey!=='string'||!/^[A-Za-z0-9._:-]{1,180}$/.test(idempotencyKey))fail(400,'IDEMPOTENCY_KEY_REQUIRED','导入需要有效的幂等键。');
    return serialize(async()=>{
      await mkdir(dataDir,{recursive:true});let lock;
      try{lock=await open(lockFile,'wx');await lock.writeFile(randomUUID());}catch(error){if(error.code==='EEXIST')fail(409,'SOURCE_LIBRARY_BUSY','来源库正在写入，请稍后重试。');throw error;}
      try{
        const state=await readStore(),signature=digest(source),prior=Object.hasOwn(state.idempotency,idempotencyKey)?state.idempotency[idempotencyKey]:null;
        if(prior){if(prior.signature!==signature)fail(409,'IDEMPOTENCY_CONFLICT','相同幂等键不能用于不同来源。');const item=state.items.find(item=>item.id===prior.item_id);if(!item)storeInvalid();return {...envelope(),item,duplicate:true,created:false};}
        const existing=state.items.find(item=>item.canonical_key===source.canonical_key);
        if(!existing&&state.items.length>=10000||Object.keys(state.idempotency).length>=20000)fail(413,'SOURCE_LIBRARY_FULL','来源库已达到本地存储上限。');
        const item=existing||await collect(source);
        if(!existing)state.items.unshift(item);
        Object.defineProperty(state.idempotency,idempotencyKey,{value:{signature,item_id:item.id},writable:true,enumerable:true,configurable:true});
        await saveStore(state);
        return {...envelope(),item,duplicate:Boolean(existing),created:!existing};
      }finally{await lock.close();await unlink(lockFile).catch(()=>{});}
    });
  }
  async function searchRepositories(query,{sort,limit=12}={}) {
    if(typeof query!=='string'||!query.trim()||query.length>160||/[\u0000-\u001f]/.test(query))
      fail(422,'SOURCE_SEARCH_INVALID','请输入 1–160 个字符的 GitHub 检索式。');
    const url=new URL('https://api.github.com/search/repositories');
    url.searchParams.set('q',query.trim()+' is:public');
    url.searchParams.set('per_page',String(limit));
    if(sort==='stars'){url.searchParams.set('sort','stars');url.searchParams.set('order','desc');}
    const data=jsonBody(await get(url.href,{providerHosts:['api.github.com']}));
    if(!Array.isArray(data.items))fail(502,'SOURCE_METADATA_INVALID','GitHub 未返回可用的检索结果。');
    const items=data.items.slice(0,limit).flatMap(item=>{
      if(item?.private!==false||typeof item.full_name!=='string'||!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(item.full_name))return [];
      return [{ repository:item.full_name, url:'https://github.com/'+item.full_name, description:clean(item.description,500),
        stars:Number.isSafeInteger(item.stargazers_count)&&item.stargazers_count>=0?item.stargazers_count:null,
        license:clean(item.license?.spdx_id,100), fork:item.fork===true, archived:item.archived===true }];
    });
    return {query:query.trim(),items,observed_at:new Date().toISOString(),incomplete:data.incomplete_results===true};
  }
  return {async list(){const state=await readStore();return {...envelope(),items:state.items,next_cursor:null,read_only:false};},preview,import:importSource,searchRepositories};
}
