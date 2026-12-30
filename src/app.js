import {createConsoleApi,loadDiscoveryArchive} from './api.js';
import {pages,toolchainProviders} from './pages.js';
import {renderLocalPublisher} from './publisher-ui.js';
import {renderRuntimeTools,renderImageCheck,createImagePreflightDraft,applyImagePreflightFields,renderImagePreflightForm,renderPreflightNodeNote} from './runtime-tools.js';
import {loadInferenceTrial,loadNanochatTrial,loadVerifiedTrial} from './verified-trial.js';
import {renderInferenceTrial,renderNanochatTrial,renderVerifiedTrial} from './verified-trial-ui.js';
import {renderDiscoveryViews} from './discovery-archive.js';
import {renderLocalGuides,renderLocalResearch,renderMacaWiki} from './local-research.js';
import {renderSshBatches} from './ssh-batches.js';
import {h,icon,money,badge,button,field,short,when,projectName,safeLink} from './ui.js';

const root=document.querySelector('#app'),overlay=document.querySelector('#overlay-root');
const nav=[['overview','概览','grid'],['discover','项目发现','search'],['plans','预估与计划','plan'],['compute','算力管理','cpu'],['batches','批量任务','layers'],['runs','运行详情','terminal'],['messages','消息中心','chat'],['publish','研究发布','publish'],['settings','策略与资产','settings']];
const collections=['projects','workers','runs','batches','decisions','estimates','plans','models','threads','targets','publications','offers','connectors','scans','artifacts'];
const blank=()=>Object.fromEntries([...collections.map(k=>[k,[]]),['capabilities',{}],['policy',{}],['legacyEnvironment',null]]);
const apiPreference='mxpilot.enable-control-plane';
const c={data:blank(),discoveryArchive:null,discoveryArchiveError:null,discoveryView:'archive',publisher:null,publisherError:null,readiness:null,readinessError:null,imageCheck:null,imageCheckInput:'',selected:new Set(),planSelection:new Set(),filters:{project:'',category:'全部',archiveKind:'all',archivePage:1,sourceQuery:'',sourceKind:'all',sourcePage:1},mode:'legacy',settings:{},network:'connecting',reachable:null,stale:false,lastSync:null,connections:[],messages:[],knowledge:[],estimateId:null,runId:null,threadId:null,runTab:'logs',warnings:[]};
c.controlPlaneEnabled=localStorage.getItem(apiPreference)==='yes';
let api,closeEvents,refreshTimer,toastTimer,modalSubmit,modalReturn,modalCleanup,loading=false,loadAgain=false,revision=0;
let verifiedTrialRequest,inferenceTrialRequest,nanochatTrialRequest;
let computeOpenDetails=new Set();
let pollingCompute=false;
let toolchainRefreshTimer,toolchainRefreshing=false,toolchainRevision=0;
const busy=new Set(),retryKeys=new Map(),pendingWrites=new Map(),clientIds=new Map();
const aliases={tasks:'batches',projects:'discover',resources:'compute',assets:'settings',models:'settings',knowledge:'settings',connections:'compute'};
const route=()=>{const hash=location.hash.slice(1),normalized=aliases[hash]||hash;return Object.hasOwn(pages,normalized)?normalized:'overview';};
const uid=()=>crypto.randomUUID();
const clientId=key=>{if(!clientIds.has(key))clientIds.set(key,uid());return clientIds.get(key);};
const items=v=>Array.isArray(v)?v:Array.isArray(v?.items)?v.items:Array.isArray(v?.results)?v.results:[];
const option=(value,label,selected=false)=>`<option value="${h(value)}" ${selected?'selected':''}>${h(label)}</option>`;
const selectField=(label,name,options)=>`<label class="field"><span>${label}</span><select name="${name}" required>${options}</select></label>`;
const note=text=>`<p class="modal-note">${h(text)}</p>`;
const details=value=>`<div class="detail-list">${Object.entries(value).map(([key,val])=>`<div><span>${h(key)}</span><strong>${h(val??'未提供')}</strong></div>`).join('')}</div>`;
function toast(message){const el=document.querySelector('#toast');el.textContent=message;el.classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('visible'),6000);}
const unavailable=error=>['LEGACY_CAPABILITY_UNAVAILABLE','CAPABILITY_UNAVAILABLE','CAPABILITY_UNCONFIGURED','ROUTE_NOT_IMPLEMENTED','ROUTE_NOT_FOUND','LOCAL_ROUTE_NOT_FOUND'].includes(error?.code)||error?.status===404;
const unreachable=error=>['BRIDGE_OFFLINE','CONTROL_PLANE_UNREACHABLE','CONTROL_PLANE_UNCONFIGURED','UPSTREAM_PROTOCOL_ERROR','INVALID_RESPONSE','REAL_CONNECTION_REQUIRED','MOCK_RESPONSE_REJECTED'].includes(error?.code)||error?.status===0||[502,504].includes(error?.status);
function failure(error){toast(`${error.message||'请求失败'}${error.code&&error.code!=='OPERATION_PENDING'?' · '+error.code:''}`);if(error.code==='OPERATION_PENDING'){void loadData();return;}if(error.status===409)void loadData();if(!error.localPublisher&&!error.localSource&&!error.localConnection&&unreachable(error)){c.reachable=false;c.stale=true;c.network='reconnecting';updateNetwork();}}
function updateNetwork(){
  const check=c.controlPlaneStatus?.target_url===c.settings.target_url&&c.controlPlaneStatus?.mode===c.mode?c.controlPlaneStatus:null;
  const offline=check?check.status==='unreachable':c.reachable===false;
  const ready=c.controlPlaneEnabled?(check?check.status==='ready':c.reachable===true):c.connections.some(item=>item.connected&&item.transport==='ssh');
  const status=c.controlPlaneEnabled
    ? !c.settings.target_url?'未配置控制面':offline?'当前控制面 API 不可达':ready?'当前控制面 API 可用':'当前控制面 API 待检查'
    : ready?'SSH 已连接':'尚未连接 SSH 节点';
  document.querySelectorAll('[data-network]').forEach(el=>{
    el.classList.toggle('offline',!ready);
    el.innerHTML=`<i class="status-dot"></i>${status}`;
    el.hidden=route()==='compute';
  });
  const mode=document.querySelector('.mode-pill');
  if(mode){
    mode.hidden=route()==='compute';
    mode.innerHTML=icon('shield')+(c.controlPlaneEnabled?'控制面 · '+(c.mode==='legacy'?'Legacy':'V1'):'SSH 直连');
  }
}
function navigation(active,pending){
  const link=([key,label,ic])=>`<a class="nav-link ${active===key?'active':''}" href="#${key}" aria-label="${h(label)}" ${active===key?'aria-current="page"':''}>${icon(ic)}<span class="nav-text">${label}</span><span class="mobile-label">${key==='publish'?'发布':label.slice(0,2)}</span>${key==='messages'&&pending?`<span class="nav-count">${pending}</span>`:''}</a>`;
  const primary=['overview','discover','runs','messages','publish'];
  const secondary=nav.filter(([key])=>!primary.includes(key));
  return nav.filter(([key])=>primary.includes(key)).map(link).join('')+`<details class="nav-more" ${secondary.some(([key])=>key===active)?'open':''}><summary>更多工具 ${icon('chevron')}</summary>${secondary.map(link).join('')}</details>`;
}
function connectionNotice(){
  if(route()==='compute'||!c.controlPlaneEnabled)return '';
  if(c.mode!=='legacy'&&!c.stale&&!c.warnings.length)return '';
  const title=c.reachable!==true?'当前控制面不可用':c.stale?'部分数据待刷新':c.mode==='legacy'?'Legacy 控制面已连接':'连接详情';
  return `<details class="connection-notice ${c.reachable===false?'is-offline':''}"><summary><span><i class="status-dot"></i>${h(title)}</span><span>连接详情 ${icon('chevron')}</span></summary><div>${c.mode==='legacy'?'<p>旧服务提供项目与历史运行；批量调度尚未接入。本机 Gitlink 发布独立可用。</p>':''}<p>上次完整同步：${h(c.lastSync?when(c.lastSync):'尚未成功')}。${c.stale?'当前显示保留数据，恢复连接后请刷新。':''}</p>${c.warnings.length?`<p>${h(c.warnings.join(' · '))}</p>`:''}</div></details>`;
}
function remoteUnavailable(){
  if(!c.controlPlaneEnabled)return '当前使用 SSH 直连';
  if(c.reachable===true)return null;
  return c.settings.target_url?'需连接可用的控制面 API':'需配置控制面 API';
}
function capabilityState(key){const caps=c.data.capabilities?.capabilities||c.data.capabilities||{},value=caps[key];return typeof value==='string'?value:value?.status;}
function actionUnavailable(action){
  if(action?.startsWith('local-publisher-'))return null;
  if(action==='import'||action?.startsWith('source-'))return null;
  const local=['connection','probe-connection','trust-connection','connect-connection'];if(local.includes(action))return api?.session?.capabilities?.ssh_client==='unavailable'?'本机 OpenSSH 客户端不可用':null;
  if(['check-current-api','check-connection-api','observe-connection','edit-connection-target','activate-connection','disconnect-connection'].includes(action))return null;
  if(action==='demo')return '演示执行已停用';
  const writes=['import','scan','estimate','estimate-selected','choose-estimate','freeze-plan','probe-estimate','create-batch','batch-action','run-action','decision','drain','publish-target','publication','test-target','retry-publication','model-import','sync-knowledge','artifact'];
  if(c.mode==='legacy'&&writes.includes(action)&&action!=='scan')return '旧原型未实现此 v1 写入能力';
  if(writes.includes(action)&&remoteUnavailable())return remoteUnavailable();
  const gates={estimate:'estimates','estimate-selected':'estimates','choose-estimate':'estimates','freeze-plan':'plans','probe-estimate':'estimates','create-batch':'batches','batch-action':'batches',decision:'decisions',drain:'lease_worker','publish-target':'gitlink_create',publication:'gitlink_push','test-target':'gitlink_create','retry-publication':'gitlink_push'};
  const gate=gates[action],state=gate&&capabilityState(gate);return ['unavailable','unsupported','unconfigured'].includes(state)?`控制面能力 ${gate} 当前${state==='unconfigured'?'未配置':'不可用'}`:null;
}
function applyCapabilities(){
  document.querySelectorAll('[data-action]').forEach(el=>{
    const reason=actionUnavailable(el.dataset.action);
    if(reason){el.disabled=true;el.setAttribute('aria-disabled','true');el.title=reason;}
  });
  const formReasons={
    'policy-form':remoteUnavailable()||(c.mode==='legacy'?'Legacy 未提供执行策略。':null),
    'message-form':remoteUnavailable()||(c.mode==='legacy'?'Legacy 未提供任务会话。':!c.threadId?'需先由控制面建立任务会话。':null),
    'knowledge-form':remoteUnavailable()||(c.mode==='legacy'?'Legacy 未提供远程知识库。':null),
  };
  for(const [id,reason] of Object.entries(formReasons)){
    const form=document.getElementById(id);
    if(!form||!reason)continue;
    form.querySelectorAll('input,select,textarea,button').forEach(el=>{el.disabled=true;el.title=reason;});
    form.insertAdjacentHTML('beforeend',`<p class="form-note" role="status">${h(reason)}</p>`);
  }
}
function render(){
  const active=route(),pending=c.data.decisions.filter(d=>d.status==='pending').length;
  if(root.querySelector('.compute-layout'))computeOpenDetails=new Set([...root.querySelectorAll('[data-compute-details][open]')].map(element=>element.dataset.computeDetails));
  document.title=`${nav.find(n=>n[0]===active)?.[1]} · MXPilot Console`;
  root.innerHTML=`<div class="layout"><aside class="sidebar"><a class="brand" href="#overview" aria-label="MXPilot 控制台首页"><span class="brand-emblem">${icon('layers')}</span><div><strong>MX<span>Pilot</span></strong><small>MIGRATION CONSOLE</small></div></a><div class="workspace-label">沐曦迁移研究工作台</div><div class="nav-section">工作台</div><nav aria-label="主导航">${navigation(active,pending)}</nav><div class="sidebar-bottom"><div class="local-badge"><span>MX</span><div><strong>本地研究空间</strong><small>LOCAL BRIDGE · WINDOWS</small></div></div><div class="sidebar-foot"><span><i class="status-dot"></i>CONSOLE v0.2</span><span>CUDA → MACA</span></div></div></aside><main class="main"><header class="topbar"><div class="breadcrumbs"><span class="workspace-crumb">研究工作台</span>${icon('chevron')}<strong>${h(nav.find(n=>n[0]===active)?.[1])}</strong></div><div class="top-actions"><button class="mode-pill real" data-action="configure">${icon('shield')}${c.mode==='legacy'?'远程服务 · Legacy':'远程服务 · V1'}</button><span class="network" data-network></span><button class="icon-button" data-action="refresh" aria-label="刷新控制面快照">${icon('retry')}</button><button class="icon-button" data-action="navigate" data-route="messages" aria-label="打开消息中心">${icon('chat')}${pending?'<i class="notification-dot"></i>':''}</button><span class="user-avatar" aria-label="本机用户">MX</span></div></header><div class="page">${connectionNotice()}${pages[active](c)}</div></main></div>`;
  if(['overview','discover','runs'].includes(active)&&!(active==='discover'&&c.discoveryView==='library')){
    const evidence=(active==='runs'?renderNanochatTrial(c.nanochatTrial,c.publisher,c.nanochatTrialError)+renderInferenceTrial(c.inferenceTrial,c.inferenceTrialError):'')
      +renderVerifiedTrial(c.verifiedTrial,c.verifiedTrialError,{compact:active!=='runs'});
    const separation=active==='runs'?`<section class="panel local-research"><div class="panel-head"><div><h2>旧服务运行审计</h2><p>历史记录有 11 条完成、4 条失败。完成项包括 7 条 GPU 报告和 4 条 CPU 流程检查，均未独立复测。</p></div><a class="btn secondary" href="/docs/run-audit-2026-11-17.md" target="_blank" rel="noopener">查看运行审计</a></div></section><div class="trial-control-bar"><h2 class="trial-control-heading">${c.mode==='legacy'?'控制面任务 · Legacy 历史记录':'控制面任务 · V1'}</h2></div>`:'';
    document.querySelector('.page>.page-heading')?.insertAdjacentHTML('afterend',evidence+separation);
    if(active==='runs'){
      const heading=document.querySelector('.page>.page-heading');
      heading.querySelector('h1').textContent='运行与真实试跑';
      heading.querySelector('p').textContent=c.controlPlaneEnabled
        ?'查看本机保存的验收证据与控制面任务。'
        :'这里显示已取回的 SSH 验收证据。远端迁移日志暂未自动同步。';
      const actions=heading.querySelector('.actions');if(actions)document.querySelector('.trial-control-bar')?.append(actions);
    }

  }

  if(active==='discover'){
    if(c.discoveryView==='library')document.querySelector('.page>.page-heading')?.insertAdjacentHTML('afterend',renderDiscoveryViews(c));
    if(!document.querySelector('[data-action="source-import"]'))document.querySelector('.page-heading>.actions')?.insertAdjacentHTML('afterbegin',button('导入来源','source-import','','primary','plus'));
    if(c.discoveryView!=='current')document.querySelector('.page-heading>.actions')?.insertAdjacentHTML('beforeend',button('搜索 GitHub','local-source-search','','secondary','search'));
    document.querySelector('.page-heading>.actions')?.insertAdjacentHTML('beforeend',button('Infra 搜索与迁移','infra-discovery','','secondary','search'));
  }

  if(active==='publish'){
    const publication=`${c.publisherError?`<p class="form-note" role="status">本机发布服务暂不可用：${h(c.publisherError)}</p>`:''}${renderLocalPublisher(c.publisher)}`;
    document.querySelector('.page>.page-heading')?.insertAdjacentHTML('afterend',publication);
  }
  if(active==='plans'||active==='messages'){
    document.querySelector('.page>.page-heading')?.insertAdjacentHTML('afterend',
      renderLocalResearch(c.localResearch,c.localResearchError,active==='plans'?'plans':'notes'));
  }
  if(active==='batches'){
    const description=document.querySelector('.page>.page-heading p');
    if(description&&!c.controlPlaneEnabled)description.textContent='查看 SSH 任务阶段、验收和 Gitlink 发布结果。';
    document.querySelector('.page>.page-heading')?.insertAdjacentHTML('afterend',renderSshBatches(c.sshBatches,c.sshBatchesError,c.publisher));
    if(!c.controlPlaneEnabled)document.querySelector('.batch-grid')?.remove();
  }
  if(active==='settings'){
    document.querySelector('.page>.page-heading')?.insertAdjacentHTML('afterend',
      renderMacaWiki(c.macaWiki,c.macaWikiError,c.macaWikiQuery)
      +renderLocalResearch(c.localResearch,c.localResearchError,'models')+renderLocalGuides(c.localGuides,c.localGuideQuery));
  }
  if(active==='settings'&&c.mode==='legacy'){
    const policyPanel=document.querySelector('.settings-layout>.panel');
    if(policyPanel)policyPanel.outerHTML=`<details class="panel disclosure"><summary>远端执行策略 · Legacy 未实现</summary><div class="disclosure-body">${policyPanel.innerHTML}</div></details>`;
  }
  if(active==='compute'){
    const preflight=root.querySelector('[data-compute-preflight]');
    preflight?.insertAdjacentHTML('beforebegin',renderRuntimeTools(c.readiness,c.imageCheck,c.readinessError,{compact:true}));
    preflight?.remove();
    root.querySelectorAll('[data-compute-details]').forEach(element=>{element.open=computeOpenDetails.has(element.dataset.computeDetails);});
    root.querySelector('[data-action="refresh"]')?.setAttribute('aria-label','刷新工作台');
  }
  updateNetwork();applyCapabilities();
}
async function list(path){let result=[],cursor;for(let i=0;i<20;i++){const value=await api.get(path,{limit:200,...(cursor?{cursor}:{})});result.push(...items(value));if(!value.next_cursor)return result;cursor=value.next_cursor;}return result;}
async function selectedDetails(){
  if(!c.controlPlaneEnabled)return;
  if(route()==='runs'){
    c.runId=c.data.runs.some(r=>r.id===c.runId)?c.runId:c.data.runs[0]?.id;
    if(c.artifactRunId!==c.runId){c.data.artifacts=[];c.artifactRunId=c.runId;}
    if(c.runId){const requestedRun=c.runId;const r=await Promise.allSettled([api.get(`/runs/${encodeURIComponent(requestedRun)}`),list(`/runs/${encodeURIComponent(requestedRun)}/artifacts`)]);if(c.runId!==requestedRun)return;if(r[0].status==='fulfilled'){const run=r[0].value,index=c.data.runs.findIndex(r=>r.id===c.runId);if(index>=0)c.data.runs[index]={...c.data.runs[index],...run};}if(r[1].status==='fulfilled')c.data.artifacts=r[1].value;for(const result of r){if(result.status==='rejected'&&!unavailable(result.reason)){c.stale=true;if(unreachable(result.reason))c.reachable=false;c.warnings=[result.reason.message];}}}
  }
  if(route()==='messages'){
    c.threadId=c.data.threads.some(t=>t.id===c.threadId)?c.threadId:c.data.threads[0]?.id;
    if(c.messageThreadId!==c.threadId){c.messages=[];c.messageThreadId=c.threadId;}
    const threadId=c.threadId;
    if(threadId){const messages=await list(`/threads/${encodeURIComponent(threadId)}/messages`);if(c.threadId===threadId)c.messages=messages;}else c.messages=[];
  }
}
async function loadLocalData(epoch, observationRevision) {
  const requests = {
    connections:api.localGet('/connections'),
    publisher:api.localGet('/publisher/status'),
    readiness:api.localGet('/readiness'),
    discoveryArchive:loadDiscoveryArchive(api),
    verifiedTrial:verifiedTrialRequest ||= loadVerifiedTrial(),
    inferenceTrial:inferenceTrialRequest ||= loadInferenceTrial(),
    nanochatTrial:nanochatTrialRequest ||= loadNanochatTrial(),
    sourceLibrary:api.localGet('/source-library'),
    localResearch:api.localGet('/research'),
    macaWiki:api.localGet('/maca-wiki'),
    sshBatches:api.localGet('/ssh-batches').then(value=>items(value)),
  };
  const keys=Object.keys(requests);
  const results=await Promise.allSettled(Object.values(requests));
  if(epoch!==revision)return;
  for(const [index,key] of keys.entries()){
    const result=results[index];
    if(result.status==='fulfilled'){
      c[key]=key==='connections'
        ? observationRevision===toolchainRevision?items(result.value):items(result.value).map(mergeToolchainOperations)
        : result.value;
    }else if(key==='verifiedTrial'){
      c[key]=null;
      verifiedTrialRequest=null;
    }else if(key==='inferenceTrial'){
      c[key]=null;
      inferenceTrialRequest=null;
    }else if(key==='nanochatTrial'){
      c[key]=null;
      nanochatTrialRequest=null;
    }
    c[key+'Error']=result.status==='rejected'?(result.reason.message||'本机服务暂不可用'):null;
  }
  scheduleToolchainRefresh();
  if(c.publisher?.publications?.some(row=>['queued','running'].includes(row.status)))queuePublisherRefresh();
}
async function loadData({paint=true}={}){
  if(loading){loadAgain=true;return;}loading=true;const myRevision=revision,toolchainRevisionAtRead=toolchainRevision;
  const paths={projects:'/projects',workers:'/workers',runs:'/runs',batches:'/batches',decisions:'/decisions',estimates:'/estimates',plans:'/plans',models:'/models',threads:'/threads',targets:'/publish-targets',publications:'/publications',offers:'/resource-offers',connectors:'/connectors',scans:'/discovery/scans'};
  try{
    await loadLocalData(myRevision,toolchainRevisionAtRead);
    if(myRevision!==revision)return;
    if(!c.controlPlaneEnabled)c.reachable=false;
    if(paint&&!modalSubmit)render();
    if(!c.controlPlaneEnabled)return;
    let controlPlane;
    try {
      controlPlane={status:'fulfilled',value:await api.localGet('/control-plane/status')};
    } catch(reason){controlPlane={status:'rejected',reason};}
    if(myRevision!==revision)return;
    if(controlPlane.status==='fulfilled'&&['unconfigured','unreachable'].includes(controlPlane.value.status)){
      c.controlPlaneStatus=controlPlane.value;c.controlPlaneStatusError=null;
      c.reachable=false;c.stale=Boolean(c.lastSync);c.warnings=[];
      if(paint&&!modalSubmit)render();
      return;
    }
    const entries=Object.entries(paths),requests=[...entries.map(([,path])=>list(path)),api.get('/capabilities'),api.get('/policies/active')];
    if(c.mode==='legacy')requests.push(api.get('/health'));
    const results=await Promise.allSettled(requests);if(myRevision!==revision)return;
    const warnings=[],errors=[];
    entries.forEach(([key],i)=>{if(results[i].status==='fulfilled')c.data[key]=results[i].value;else if(!unavailable(results[i].reason)){errors.push(results[i].reason);warnings.push(`${key}: ${results[i].reason.message}`);}});
    const offset=entries.length;if(results[offset].status==='fulfilled')c.data.capabilities=results[offset].value;
    if(results[offset+1].status==='fulfilled')c.data.policy=results[offset+1].value;
    const controlPlaneResult=controlPlane;
    if(controlPlaneResult.status==='fulfilled'){
      c.controlPlaneStatus=controlPlaneResult.value;
      c.controlPlaneStatusError=null;
    }else{
      c.controlPlaneStatus=null;
      c.controlPlaneStatusError=controlPlaneResult.reason.code==='LOCAL_ROUTE_NOT_FOUND'?'本机服务需要更新才能检查控制面 API。':controlPlaneResult.reason.message;
    }
    if(c.mode==='legacy'){
      const health=results[offset+2];
      if(health.status==='fulfilled'&&!health.value.legacy_environment_error)c.data.legacyEnvironment=health.value.legacy_environment||null;
      else if(health.status==='fulfilled'){errors.push(health.value.legacy_environment_error);warnings.push(health.value.legacy_environment_error.message);}
      else{errors.push(health.reason);warnings.push(`环境快照: ${health.reason.message}`);}
    }
    const coreResults=[results[entries.findIndex(([key])=>key==='projects')],results[entries.findIndex(([key])=>key==='runs')]],coreFailures=coreResults.filter(r=>r.status==='rejected'&&!unavailable(r.reason));
    const controlStatus=c.controlPlaneStatus?.target_url===c.settings.target_url&&c.controlPlaneStatus?.mode===c.mode?c.controlPlaneStatus.status:null;
    c.reachable=controlStatus==='ready'?true:controlStatus==='unreachable'||controlStatus==='unconfigured'?false:coreFailures.some(r=>unreachable(r.reason))?false:coreResults.some(r=>r.status==='fulfilled')?true:c.reachable;
    c.stale=errors.length>0||c.reachable===false;if(!c.stale)c.lastSync=new Date().toISOString();
    c.warnings=[...new Set(warnings)].slice(0,2);await selectedDetails();
    if(paint&&!modalSubmit)render();
  }catch(e){failure(e);}finally{loading=false;if(loadAgain){loadAgain=false;void loadData();}}
}
async function operation(value,local=false){
  if(!value?.operation_id)return value;
  let result;for(let i=0;i<5;i++){
    result=local?await api.localGet(`/operations/${encodeURIComponent(value.operation_id)}`):await api.get(`/operations/${encodeURIComponent(value.operation_id)}`);
    if(['succeeded','completed'].includes(result.status))return {...value,...result,operation_id:value.operation_id};
    if(['failed','cancelled'].includes(result.status))throw Object.assign(new Error(result.error?.message||'异步操作未成功'),{code:result.error?.code||'OPERATION_FAILED'});
    if(i<4)await new Promise(resolve=>setTimeout(resolve,500));
  }throw Object.assign(new Error(`操作已接收，仍在处理中（${value.operation_id}）；重复提交将查询同一操作。`),{code:'OPERATION_PENDING',operation_id:value.operation_id,pending:true});
}
async function write(path,body={},local=false,method='POST'){
  const signature=JSON.stringify({mode:c.mode,path,body,method}),key=retryKeys.get(signature)||uid();retryKeys.set(signature,key);
  let value=pendingWrites.get(signature);if(!value){try{if(local)value=await api.request(method,'/local/v1'+(path.startsWith('/')?path:'/'+path),body,{idempotencyKey:key});else value=await api[method==='PUT'?'put':'post'](path,body,{idempotencyKey:key});}catch(error){if(local&&path.startsWith('/publisher'))error.localPublisher=true;if(local&&path.startsWith('/source-library'))error.localSource=true;throw error;}if(value?.operation_id)pendingWrites.set(signature,value);}
  value=await operation(value,local);pendingWrites.delete(signature);retryKeys.delete(signature);return value;
}
async function guard(key,fn,element){if(busy.has(key))return;busy.add(key);if(element)element.disabled=true;try{return await fn();}catch(e){failure(e);throw e;}finally{busy.delete(key);if(element?.isConnected)element.disabled=false;}}
function navigate(value){if(route()===value){void selectedDetails().then(render).catch(failure);}else location.hash=value;}
function closeModal(){const opened=Boolean(overlay.firstElementChild),action=modalReturn?.dataset?.action;modalCleanup?.();modalCleanup=null;overlay.innerHTML='';modalSubmit=null;root.inert=false;document.body.style.overflow='';if(opened)render();if(modalReturn?.isConnected)modalReturn.focus();else if(action)document.querySelector(`[data-action="${CSS.escape(action)}"]`)?.focus();}
function modal(title,sub,body,onSubmit,{wide=false,submit='保存',noSubmit=false,cleanup}={}){
  modalCleanup?.();modalCleanup=cleanup;
  if(!overlay.firstElementChild)modalReturn=document.activeElement;
  root.inert=true;document.body.style.overflow='hidden';modalSubmit=onSubmit||(()=>{});
  overlay.innerHTML=`<div class="overlay"><section class="modal ${wide?'wide':''}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">${h(title)}</h2><p>${h(sub)}</p></div><button class="icon-button" type="button" data-action="close-modal" aria-label="关闭对话框">${icon('x')}</button></div><form id="modal-form"><div class="modal-body">${body}<p class="form-error" id="modal-error" role="alert"></p></div><div class="modal-foot">${button(noSubmit?'关闭':'取消','close-modal')}${noSubmit?'':`<button class="btn primary" type="submit">${h(submit)}</button>`}</div></form></section></div>`;
  queueMicrotask(()=>overlay.querySelector('input,select,textarea,button')?.focus());
}
function inspection(title,sub,value){modal(title,sub,details(value),null,{noSubmit:true,wide:true});}
async function researchWrite(path, body){
  try {
    await write('/research/' + path, body, true);
    c.localResearch = await api.localGet('/research');
    c.localResearchError = null;
  } catch(error){error.localSource=true;throw error;}
}
function localResearchEditor(kind, id, source){
  if(!['plans','notes','models'].includes(kind))return;
  const row=c.localResearch?.[kind]?.find(item=>item.id===id);
  if(id&&!row){toast('本地记录已变化，请刷新。');return;}
  const plan=kind==='plans', model=kind==='models', title=plan?'本地迁移计划':model?'本地模型':'本地研究记录';
  const longField=(label,name,value)=>'<label class="field"><span>'+label+'</span><textarea name="'+name+'" maxlength="4000" rows="5" required>'+h(value||'')+'</textarea></label>';
  modal((row?'编辑':'新建')+title,plan?'记录项目版本、资源需求和验收条件。':model?'从公开仓库登记固定模型版本。':'记录研究进展、判断或待办事项。',
    field('标题','title',row?.title||source?.title,'text','maxlength="120" required')
    +(plan?field('项目来源（HTTPS）','source_url',row?.source_url||source?.url,'url','maxlength="2048" required')
      +field('源码提交哈希（可选）','source_commit',row?.source_commit||source?.commit,'text','maxlength="64" spellcheck="false"')
      +field('预计显存 / GiB（可选）','memory_gib',row?.memory_gib,'number','min="0.01" step="any"')
      +longField('验收标准','criteria',row?.criteria):model
      ?field('Hugging Face 仓库','source_url',row?.source_url,'url','maxlength="2048" required')
        +field('完整 revision','revision',row?.revision,'text','maxlength="40" required')
        +field('权重 SHA-256（可选）','sha256',row?.sha256,'text','maxlength="64"')
      :longField('记录内容','text',row?.text)),
    async fd=>{
      const body=Object.fromEntries(fd);
      if(plan)body.memory_gib=body.memory_gib===''?null:Number(body.memory_gib);
      if(row)body.expected_version=row.version;
      await researchWrite(kind+(row?'/'+row.id:''),body);
      closeModal();if(source)navigate('plans');toast(title+'已保存。');
    });
}
function localResearchFreeze(id){
  const plan=c.localResearch?.plans?.find(row=>row.id===id);
  if(!plan)return;
  modal('固定本地迁移计划','保留这份输入，后续变更可另建计划。',details({'计划':plan.title,'源码提交':plan.source_commit}),async()=>{
    await researchWrite('plans/'+plan.id+'/freeze',{expected_version:plan.version});
    closeModal();toast('本地计划已固定，可以导出。');
  },{submit:'固定计划'});
}
function downloadJSON(value,name){
  downloadText(JSON.stringify(value,null,2)+'\n',name,'application/json');
}
function downloadText(value,name,type='text/plain;charset=utf-8'){
  const url=URL.createObjectURL(new Blob([value],{type}));
  const link=document.createElement('a');
  link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function localMacaTask(id){
  const plan=c.localResearch?.plans?.find(row=>row.id===id&&row.status==='frozen');
  if(!plan)return;
  const families=[['inference-engine','推理引擎'],['inference-service','推理服务'],['agent','Agent'],['harness','Harness']];
  modal('准备 SSH 迁移任务','填写节点实际探测到的版本，按当前项目匹配本地 MacaWiki。',details({'计划':plan.title,'源码提交':plan.source_commit})
    +selectField('项目类型','family',families.map(([value,label])=>option(value,label)).join(''))
    +field('目标设备','device','','text','required maxlength="80" placeholder="MetaX C500"')
    +field('MACA 版本','maca_version','','text','required maxlength="64" placeholder="3.3.0.15"')
    +field('框架版本（可选）','framework_version','','text','maxlength="64" placeholder="2.8.0+metax3.3.0.2"')
    +field('特征标签（可选）','signals','','text','maxlength="250" placeholder="kv-cache, chunked-decode"'),
  async fd=>{
    const values=Object.fromEntries(fd);
    const input={...values,plan_id:plan.id,framework_version:values.framework_version.trim()||null,
      device:values.device.trim(),maca_version:values.maca_version.trim(),signals:values.signals.toLowerCase().split(/[\s,，]+/).filter(Boolean)};
    let prepared;
    try{prepared=await api.localPost('/maca-wiki/prepare',input);}
    catch(error){error.localSource=true;throw error;}
    downloadText(prepared.prompt+'\n','mxpilot-ssh-task-'+plan.id+'.txt');
    closeModal();
    toast('已导出 SSH 任务提示，携带 '+prepared.suggestion_ids.length+' 条经验。');
  },{submit:'匹配经验并下载'});
}
async function refreshSshBatches(){
  try{
    const rows=items(await api.localGet('/ssh-batches'));
    const changed=c.sshBatchesError||JSON.stringify(rows)!==JSON.stringify(c.sshBatches);
    c.sshBatches=rows;
    c.sshBatchesError=null;
    return changed;
  }catch(error){
    const changed=c.sshBatchesError!==error.message;
    c.sshBatchesError=error.message;
    return changed;
  }
}
function sshBatchForm(){
  const nodes=c.connections.filter(node=>node.can_run_ssh_batch===true);
  const plans=c.localResearch?.plans?.filter(plan=>plan.status==='frozen')||[];
  const policy=c.publisher?.policy;
  if(!nodes.length){toast('请先在算力管理中建立 SSH 密码连接。');return;}
  const initial=JSON.stringify([{preset:'llama.cpp'}],null,2);
  modal('创建 SSH 迁移批次','内置项目和单卡模型会自动安装固定配方。自定义任务使用冻结计划和已安装的配方。',
    field('批次名称','title','SSH 迁移批次','text','required maxlength="120"')
    +selectField('SSH 节点','connection_id',nodes.map(node=>option(node.id,node.label||node.host)).join(''))
    +'<details class="row-details"><summary>可选冻结计划</summary>'+plans.map(plan=>'<p>'+h(plan.title)+' <code>'+h(plan.id)+'</code></p>').join('')+'</details>'
    +'<button type="button" class="btn" id="fill-inference-models">填入 4 个单卡模型</button>'
    +'<button type="button" class="btn" id="fill-vllm-pd">填入 vLLM Prefill / Decode</button>'
    +'<label class="field"><span>任务列表 JSON</span><textarea name="jobs" rows="13" required spellcheck="false">'+h(initial)+'</textarea></label>'
    +'<label class="switch-row"><span><strong>授权本批次验收后自动发布</strong><small>确认已核对任务清单和许可证。目标 '+h(policy?.namespace||'未配置')+' · '+(policy?.visibility==='public'?'公开':'私有')+'。</small></span><input type="checkbox" name="auto_publish" '+(!policy?.enabled?'disabled':'')+'></label>'
    +'<p class="form-note">逐项审核也可以在「研究发布」完成。<a href="/docs/SSH_BATCH_WORKFLOW.md" target="_blank" rel="noopener">配方说明</a></p>',
  async fd=>{
    let jobs;
    try{jobs=JSON.parse(fd.get('jobs'));}catch{throw new Error('任务列表不是有效 JSON。');}
    try{await write('/ssh-batches',{title:fd.get('title'),connection_id:fd.get('connection_id'),jobs,
      auto_publish:fd.has('auto_publish'),policy_version:policy?.version},true);}
    catch(error){error.localSource=true;throw error;}
    await refreshSshBatches();
    closeModal();
    toast('SSH 批次已保存。');
  },{submit:'保存并排队',wide:true});
  overlay.querySelector('#fill-inference-models').addEventListener('click',()=>{
    const form=overlay.querySelector('form');
    form.elements.title.value='vLLM-MetaX · 单卡模型部署批次';
    form.elements.jobs.value=JSON.stringify(['qwen2.5-1.5b-instruct','qwen3-1.7b','smollm2-1.7b-instruct',
      'tinyllama-1.1b-chat-v1.0'].map(preset=>({preset})),null,2);
  });
  overlay.querySelector('#fill-vllm-pd').addEventListener('click',()=>{
    const form=overlay.querySelector('form');
    form.elements.title.value='vLLM-MetaX · 单卡 Prefill / Decode';
    form.elements.jobs.value=JSON.stringify([{preset:'vllm-pd-c500'}],null,2);
  });
}
function preflightProjects(){
  const storedProjects=(library,label)=>items(library).filter(item=>item.kind==='repository'&&item.demo!==true).map(item=>({
    id:`${label}:${item.id}`, name:`${item.title||item.user_title||item.repository||item.url} · ${label}`, source_commit:item.commit
  }));
  return [...c.data.projects.filter(item=>item.demo!==true),
    ...storedProjects(c.sourceLibrary,'我的来源'),...storedProjects(c.discoveryArchive,'已保存检索')];
}
function imagePreflight(){
  const projects=preflightProjects(),connections=c.connections.filter(v=>v.transport==='ssh');
  const selectedProject=projects.find(v=>c.selected.has(v.id))||projects[0];
  const selectedConnection=connections.filter(v=>v.connected&&v.observation).sort((a,b)=>Date.parse(b.observation.observed_at)-Date.parse(a.observation.observed_at))[0]||connections.find(v=>v.connected)||connections[0];
  const draft=createImagePreflightDraft(selectedProject,selectedConnection);
  modal('项目与镜像预检','选择真实项目与目标节点，先检查缺什么，再补齐镜像和环境证据。不会启动迁移。',
    renderImagePreflightForm({projects,connections,projectId:selectedProject?.id,connectionId:selectedConnection?.id,draft}),async fd=>{
      let parsed;
      if(fd.has('use_image_json')){
        c.imageCheckInput=String(fd.get('image_metadata')||'');
        try{parsed=JSON.parse(c.imageCheckInput);}catch{throw new Error('完整清单不是有效 JSON，请检查后再预检。');}
      }else{
        const project=projects.find(v=>v.id===fd.get('preflight_project')),connection=c.connections.find(v=>v.id===fd.get('preflight_connection'));
        parsed=applyImagePreflightFields(createImagePreflightDraft(project,connection),Object.fromEntries(fd));
        c.imageCheckInput=JSON.stringify(parsed,null,2);
        const input=document.querySelector('#image-check-input');if(input)input.value=c.imageCheckInput;
      }
      try{c.imageCheck=await api.localPost('/images/check',parsed);}
      catch(error){error.localConnection=true;throw error;}
      const output=document.querySelector('#image-check-output');if(output)output.innerHTML=renderImageCheck(c.imageCheck);
      output?.scrollIntoView({block:'nearest'});
      toast(c.imageCheck.status==='compatible'?'元数据匹配，仍需可信运行时探针。':c.imageCheck.status==='incompatible'?'预检完成：发现不匹配，请查看下一步。':'预检完成：资料不足，已列出需要补齐的项目。');
    },{wide:true,submit:'检查兼容性与缺口'});
  const form=document.querySelector('#modal-form'),nodeNote=document.querySelector('#image-check-node-note');
  if(nodeNote)nodeNote.innerHTML=renderPreflightNodeNote(selectedConnection);
  if(c.imageCheckInput){const input=document.querySelector('#image-check-input');if(input)input.value=c.imageCheckInput;}
  form?.addEventListener('input',()=>{const output=document.querySelector('#image-check-output');if(output)output.innerHTML='';});
  form?.addEventListener('change',event=>{
    if(event.target.name==='use_image_json'){
      form.querySelectorAll('input:not([name="use_image_json"]),select').forEach(input=>{input.disabled=event.target.checked;});
      if(nodeNote)nodeNote.innerHTML=event.target.checked?'<p class="modal-note">完整清单模式：仅检查下方 JSON 内的项目和节点。上面的选择与摘要输入已停用。</p>':renderPreflightNodeNote(c.connections.find(v=>v.id===form.elements.namedItem('preflight_connection')?.value));
      const output=document.querySelector('#image-check-output');if(output)output.innerHTML='';
    }
    if(event.target.name==='preflight_connection'){
      if(nodeNote)nodeNote.innerHTML=renderPreflightNodeNote(c.connections.find(v=>v.id===event.target.value));
      const output=document.querySelector('#image-check-output');if(output)output.innerHTML='';
    }
    if(event.target.name==='preflight_project'){
      const next=createImagePreflightDraft(projects.find(v=>v.id===event.target.value));
      const req=next.project.requirements;
      for(const [name,value]of Object.entries({source_commit:next.project.source_commit,required_sdk:req.maca_sdk[0],required_os:req.os[0],required_architecture:req.architecture[0],minimum_memory:req.minimum_visible_memory_gib,gpu_count:req.minimum_gpu_count})){
        const input=form.elements.namedItem(name);if(input)input.value=value??'';
      }
      const output=document.querySelector('#image-check-output');if(output)output.innerHTML='';
    }
  });
}
async function estimate(projectIds){
  for(const id of projectIds){const p=c.data.projects.find(p=>p.id===id);if(!p)continue;const value=await write('/estimates',{project_id:p.id,resolved_commit:p.resolved_commit,target_backend:'maca',workload:{mode:p.id==='project_prompt'?'inference':'operator',dtype:'float32',batch_size:1,tensor_parallel_size:1}});c.estimateId=value.resource_id||value.id;}
  await loadData();navigate('plans');toast(`已创建 ${projectIds.length} 份资源预估`);
}
function chooseEstimate(){modal('选择预估项目','先固定源 commit，再计算资源需求。',selectField('项目','project_id',c.data.projects.map(p=>option(p.id,p.name)).join('')),async fd=>{await estimate([fd.get('project_id')]);closeModal();render();},{submit:'开始预估'});}
function freezePlan(id){
  const e=c.data.estimates.find(e=>e.id===id);if(!e)return;const p=c.data.projects.find(p=>p.id===e.project_id),allowed=c.data.policy.resources?.gpu_tiers_gib||[],profile='independent-v1';
  const tiers=[...new Set(c.data.offers.filter(o=>o.demo!==true).map(o=>o.tier_gib).concat(c.data.workers.filter(w=>w.demo!==true).flatMap(w=>(w.gpus||[]).map(g=>g.tier_gib))))].filter(tier=>Number.isFinite(tier)&&allowed.includes(tier)).sort((a,b)=>a-b).map(tier=>{const offer=c.data.offers.find(o=>o.tier_gib===tier),worker=c.data.workers.find(w=>w.id===offer?.worker_id)||c.data.workers.find(w=>w.gpus?.some(g=>g.tier_gib===tier)),gpu=worker?.gpus?.find(g=>g.tier_gib===tier),visible=offer?.actual_available_gib??gpu?.available_gib,sufficient=visible!==undefined&&visible>=Number(e.memory_gib?.required_with_headroom||0),enabled=allowed.includes(tier)&&sufficient&&(!offer||offer.availability==='available');return `<option value="${tier}" ${tier===e.recommended_tier_gib?'selected':''} ${enabled?'':'disabled'}>${tier} GiB · 实际可用 ${visible??'未知'} GiB${enabled?'':' · 不满足当前约束'}</option>`;}).join('');
  modal('冻结执行计划','冻结源版本、资源和独立评测器；不会立即派发任务。',details({'项目':p?.name,'源版本':e.source_commit,'评估显存':`${e.memory_gib?.required_with_headroom} GiB`,'执行范围':p?.execution_support==='adapter_available'?'已验证的专用适配器':'只读迁移分析'})+`<div class="form-grid" style="margin-top:20px">${selectField('单卡资源与实际配额','tier',tiers)}${field('受保护的独立评测配置','benchmark_profile',profile,'text','readonly')}</div>`+note(`单次预算 ${money(c.data.policy.budget?.per_run_minor)}，策略 v${c.data.policy.version}。只选已有且实际显存足够的节点；控制面再次复核。`),async fd=>{
    const tier=Number(fd.get('tier')),offer=c.data.offers.find(o=>o.tier_gib===tier),worker=c.data.workers.find(w=>w.id===offer?.worker_id)||c.data.workers.find(w=>w.gpus?.some(g=>g.tier_gib===tier));
    if(!tier||!worker)throw new Error('没有实际配额已核实且足够的已有节点，请先刷新或受限探测。');
    const adapter=typeof p?.adapter==='object'&&p.adapter?p.adapter:p?.adapter&&p.adapter_version?{id:p.adapter,version:p.adapter_version}:null;
    if(!adapter)throw new Error('控制面未返回已登记的 adapter ID 与版本，需先补齐适配能力后冻结计划。');
    const plan=await write('/plans',{project_id:e.project_id,estimate_id:e.id,policy_version:c.data.policy.version,adapter,resource_constraints:{allowed_tiers_gib:[tier],max_gpus:1,preferred_worker_id:worker.id,prefer_existing:true,max_cost:{currency:c.data.policy.budget?.currency||'CNY',amount_minor:c.data.policy.budget?.per_run_minor||0}},benchmark_profile:profile});
    if(plan.execution_support==='adapter_available'||p.execution_support==='adapter_available')c.planSelection.add(plan.id);closeModal();await loadData();toast('执行计划已冻结。');
  },{submit:'冻结计划'});
}
function createBatch(){const plans=c.data.plans.filter(p=>c.planSelection.has(p.id)&&p.execution_support==='adapter_available');if(!plans.length){toast('请先选择至少一个可执行的冻结计划。');return;}modal('创建研究批次','计划分别隔离执行，控制面原子预留预算。',field('批次名称','label','CUDA → MACA 迁移研究','text','required maxlength="100"')+note(`${plans.map(p=>projectName(c.data,p.project_id)).join('、')} · 共 ${plans.length} 个冻结计划`),async fd=>{await write('/batches',{label:fd.get('label'),plan_ids:plans.map(p=>p.id),policy_version:c.data.policy.version});c.planSelection.clear();closeModal();await loadData();navigate('batches');toast('批次已入队。');},{submit:'预留预算并排队'});}
async function applyConnectionSettings(value, controlPlaneEnabled=true){
  closeEvents?.();
  revision++;
  localStorage.setItem(apiPreference,controlPlaneEnabled?'yes':'no');
  c.controlPlaneEnabled=controlPlaneEnabled;
  Object.assign(c,{data:blank(),messages:[],knowledge:[],runId:null,threadId:null,estimateId:null,artifactRunId:null,messageThreadId:null,reachable:null,stale:false,lastSync:null,warnings:[],settings:value,mode:value.mode,controlPlaneStatus:null,controlPlaneStatusError:null});
  c.selected.clear();
  c.planSelection.clear();
  Object.assign(api,{settings:value,mode:value.mode,requiresRealConnection:false});
  closeModal();
  subscribe();
  await loadData();
}
function connectionModeField(){
  return selectField('数据模式','mode',[
    option('legacy','Legacy · 旧版单机原型',c.mode==='legacy'),
    option('v1','V1 · 新控制面协议',c.mode==='v1')
  ].join(''));
}
function configure(){
  modal('连接服务配置','默认通过 SSH 直连节点。需要读取旧控制面时可手动启用 API。',
    `<label class="switch-row"><strong>启用控制面 API</strong><input type="checkbox" name="use_control_plane" ${c.controlPlaneEnabled?'checked':''}></label>`
    +connectionModeField()+field('目标 API 根地址','target_url',c.settings.target_url||'','url','placeholder="http://127.0.0.1:48173"'),async fd=>{
      if(!fd.has('use_control_plane')){
        await applyConnectionSettings(c.settings,false);
        toast('已使用 SSH 直连。');
        return;
      }
      if(!String(fd.get('target_url')||'').trim())throw new Error('启用 API 时请填写目标地址。');
      const value=await write('/settings',{mode:fd.get('mode'),target_url:fd.get('target_url'),expected_version:c.settings.version},true);
      await applyConnectionSettings(value);
      toast('连接配置已保存。');
    },{submit:'应用连接'});
}
function sourceImport(url=''){
  modal('导入来源','支持公开 GitHub 仓库、arXiv、DOI 和论文网址。真实获取元数据并保存到本机，不启动迁移。',
    field('来源链接或 DOI','url',url,'text','required maxlength="2048" placeholder="https://github.com/owner/repo 或 arXiv / DOI"')+
    field('补充标题（可选）','title','','text','maxlength="500" placeholder="获取不到标题时保留为用户填写"')+
    field('论文关联 GitHub 仓库（可选）','repository_url','','url','placeholder="https://github.com/owner/repo"')+
    field('GitHub 分支、标签或 commit（可选）','requested_ref','','text','maxlength="150" placeholder="留空使用默认分支"')+
    note('只登记公开研究来源。网络不可用时，能保存的条目会明确标记“元数据待核实”；未知 commit、作者和许可证保持未知。'),async fd=>{
      const body={url:String(fd.get('url')||'').trim()};
      for(const key of ['title','repository_url','requested_ref']){const value=String(fd.get(key)||'').trim();if(value)body[key]=value;}
      const result=await write('/source-library/import',body,true);
      let library;try{library=await api.localGet('/source-library');}catch(error){error.localSource=true;throw error;}c.sourceLibrary=library;c.sourceLibraryError=null;
      c.discoveryView='library';c.filters.sourceQuery='';c.filters.sourceKind='all';c.filters.sourcePage=1;
      closeModal();navigate('discover');render();
      toast(result.duplicate?'此来源已保存，未重复创建。':result.item?.metadata_status==='verified'?'来源已导入；元数据已读取，尚未执行迁移。':'链接已保存，元数据仍待核实。');
    },{submit:'校验并导入'});
}
function localSourceSearch(){
  modal('搜索公开 GitHub 仓库','使用 GitHub 公开检索，选择候选后可导入“我的来源”。',
    field('GitHub 检索式','query','','text','required maxlength="160" placeholder="例如 cuda inference language:Python"')
    +'<div id="local-source-results" class="local-record-list" aria-live="polite"></div>',async fd=>{
      const output=overlay.querySelector('#local-source-results');
      output.textContent='正在搜索 GitHub…';
      try{
        const result=await api.localPost('/source-library/search',{query:String(fd.get('query')).trim()});
        const rows=items(result);
        const cards=rows.map(row=>'<article class="local-record"><h3>'+safeLink(row.url,row.repository)+'</h3>'
          +'<p>'+h(row.description||'暂无仓库简介')+'</p><small>'+h(row.stars??'—')+' stars</small>'
          +'<div class="actions">'+button('导入此来源','local-source-import','data-url="'+h(row.url)+'"')+'</div></article>');
        output.innerHTML='<p class="form-note">'+(result.incomplete?'GitHub 返回部分结果 · ':'')+'本次读取 '+rows.length+' 个公开仓库。</p>'
          +(cards.length?cards.join(''):'<p>没有匹配仓库，请调整检索式。</p>');
      }catch(error){output.textContent='';error.localSource=true;throw error;}
    },{wide:true,submit:'搜索'});
}
function renderInfraScan(scan){
  if(!scan)return '尚无 Infra 检索记录。';
  const status={needs_recipe:'待准备配方和独立验收',published:'已核验发布',related_publication:'同项目已有核验交付',existing_job:'已有该版本任务',
    ref_changed:'上游标签与配方版本不同',ref_unavailable:'暂无法验证上游版本',ssh_unavailable:'等待 SSH 连接',
    environment_mismatch:'节点环境与配方不匹配',eligible:'可以入队',submitted:'已交给 SSH 队列'};
  const labels={'inference-engine':'推理引擎','inference-serving':'推理服务','agent-harness':'Agent / Harness',
    'prefill-decode':'Prefill / Decode'};
  const warnings=scan.warnings?.map(row=>`${labels[row.category]} ${row.code==='GITHUB_PARTIAL_RESULTS'?'只返回部分结果':'GitHub 搜索暂不可用'}`).join(' · ');
  const progress=scan.progress;
  return `<p class="form-note">${h(when(scan.observed_at))} · ${scan.items.length} 个公开候选仓库</p>`
    +(progress?`<p><strong>公开实卡成果 ${h(progress.completed_projects)} 个</strong><br>单卡模型部署 ${h(progress.model_deployments)} 个 · ${h(progress.target_projects)} 项正式目标由独立验收台账核对</p>`:'')
    +(warnings?`<p class="form-note">${h(warnings)}</p>`:'')
    +(scan.dispatch_error?`<p role="alert" class="form-note">${h(scan.dispatch_error.message)}</p>`:'')
    +(scan.batch_id?`<p>${button('打开批量任务','infra-open-batch','','secondary')} <code>${h(scan.batch_id)}</code></p>`:'')
    +scan.items.map(row=>`<article class="local-record"><h3>${safeLink(row.url,row.repository)}</h3>`
      +`<small>${h(row.categories.map(category=>labels[category]).join(' · '))}${row.stars==null?'':` · ${h(row.stars)} stars`} · ${h(status[row.status]||row.status)}</small>`
      +(row.commit?`<p>配方提交 <code>${h(row.commit.slice(0,12))}</code></p>`:'')
      +(row.job_id?`<p>SSH 任务 <code>${h(row.job_id)}</code></p>`:'')
      +(row.publication_url?`<p>${safeLink(row.publication_url,'Gitlink 交付')}</p>`:'')
      +(row.status==='needs_recipe'?button('导入此来源','local-source-import','data-url="'+h(row.url)+'"','text'):'')+'</article>').join('');
}
async function infraDiscovery(){
  const [{items:nodes},{scan}] = await Promise.all([api.localGet('/connections'),api.localGet('/discovery/infra')]);
  const available=nodes.filter(node=>node.can_run_ssh_batch);
  const policy=c.publisher?.policy;
  modal('Infra 搜索与迁移','检索公开推理引擎、服务框架和 Agent / Harness。匹配固定配方的版本可以自动进入 SSH 队列。',
    selectField('SSH 节点','connection_id',option('','仅检索')+available.map(node=>option(node.id,node.label||node.host)).join(''))
    +'<label class="switch-row"><span>本批验收后自动发布到 Gitlink</span><input type="checkbox" name="auto_publish" '+(!policy?.enabled?'disabled':'')+'></label>'
    +'<div id="infra-results" class="local-record-list" aria-live="polite">'+renderInfraScan(scan)+'</div>',async fd=>{
      const output=overlay.querySelector('#infra-results');
      const connection_id=String(fd.get('connection_id')||'');
      const auto_publish=Boolean(connection_id)&&fd.has('auto_publish');
      output.textContent='正在检索并核对固定版本…';
      try {
        const result=await api.localPost('/discovery/infra',connection_id?{dispatch:true,connection_id,auto_publish,
          ...(auto_publish?{policy_version:policy.version}:{})}:{dispatch:false});
        if(output.isConnected)output.innerHTML=renderInfraScan(result);
        if(result.batch_id)await refreshSshBatches();
      } catch(error) { output.textContent=''; error.localSource=true; throw error; }
    },{wide:true,submit:'开始 Infra 搜索'});
}
function sshPasswordField(){
  const supported=api.session?.capabilities?.ssh_password==='supported';
  const attrs=supported?'placeholder="留空使用 SSH 密钥"':'disabled placeholder="本机密码认证组件不可用"';
  return field('SSH 密码','password','','password',`autocomplete="off" maxlength="1024" ${attrs}`)
    +note(supported?'密码仅用于本次 SSH 登录，重新连接时可再次输入。':'当前可使用本机已配置的 SSH 密钥。');
}
function takeSecretField(fd,form,name){
  const password=String(fd.get(name)||'');
  fd.delete(name);
  const input=form?.elements.namedItem(name);
  if(input)input.value='';
  return password;
}
function updateConnection(item){
  const index=c.connections.findIndex(connection=>connection.id===item.id);
  c.connections=index<0?[...c.connections,item]:c.connections.map((connection,i)=>i===index?item:connection);
  return item;
}
async function refreshCompute(){
  if(!api||route()!=='compute'||document.hidden||overlay.firstElementChild||loading||busy.size||pollingCompute)return;
  pollingCompute=true;
  const previous=c.connections;
  try{
    const nodes=items(await api.localGet('/connections'));
    if(route()!=='compute'||document.hidden||busy.size||c.connections!==previous)return;
    const results=await Promise.allSettled(nodes.map(node=>node.can_observe&&node.connected&&node.trust_status==='trusted'
      ? api.localPost(`/connections/${encodeURIComponent(node.id)}/observe`,{}) : node));
    if(c.connections!==previous||busy.size)return;
    const failed=new Set();
    c.connections=nodes.map((node,index)=>{
      if(results[index].status==='fulfilled')return mergeToolchainOperations(results[index].value);
      failed.add(node.id);
      return mergeToolchainOperations(node);
    });
    c.connectionsError=null;
    c.computeObservationErrors=failed;
    scheduleToolchainRefresh();
  }catch(error){
    if(c.connections===previous)c.connectionsError=error.message||'本机服务暂不可用';
  }finally{
    pollingCompute=false;
    if(route()==='compute'&&!document.hidden&&!overlay.firstElementChild&&!busy.size&&
      (c.connections!==previous||c.connectionsError))render();
  }
}
function mergeToolchainOperations(item){
  const previous=c.connections.find(connection=>connection.id===item.id)?.toolchain_operations;
  if(!previous)return item;
  const latest={...item.toolchain_operations};
  const stage=status=>status==='queued'?0:status==='running'?1:2;
  for(const [provider,operation] of Object.entries(previous)){
    const snapshot=latest[provider];
    if(!snapshot||
      (snapshot.id!==operation.id&&(!operation.created_at||Date.parse(snapshot.created_at)<Date.parse(operation.created_at)))||
      (snapshot.id===operation.id&&stage(snapshot.status)<stage(operation.status))){
      latest[provider]=operation;
    }
  }
  return {...item,toolchain_operations:latest};
}
function updateToolchainOperation(connectionId,provider,operation){
  const item=c.connections.find(connection=>connection.id===connectionId);
  if(item){
    toolchainRevision+=1;
    updateConnection({...item,toolchain_operations:{...item.toolchain_operations,[provider]:operation}});
  }
}
function activeToolchains(){
  return c.connections.flatMap(item=>Object.entries(item.toolchain_operations||{})
    .filter(([,operation])=>operation?.id&&['queued','running'].includes(operation.status))
    .map(([provider,operation])=>({connectionId:item.id,provider,id:operation.id})));
}
function scheduleToolchainRefresh(){
  if(toolchainRefreshTimer||toolchainRefreshing||!activeToolchains().length)return;
  toolchainRefreshTimer=setTimeout(refreshToolchains,2000);
}
async function refreshToolchains(){
  toolchainRefreshTimer=null;
  toolchainRefreshing=true;
  try{
    const active=activeToolchains();
    const results=await Promise.allSettled(active.map(item=>api.localGet(`/operations/${encodeURIComponent(item.id)}`)));
    let changed=false;
    results.forEach((response,index)=>{
      if(response.status!=='fulfilled')return;
      const {connectionId,provider,id}=active[index];
      const current=c.connections.find(connection=>connection.id===connectionId)?.toolchain_operations?.[provider];
      const operation=response.value;
      if(current?.id!==id||operation?.id!==id||operation.status===current.status)return;
      updateToolchainOperation(connectionId,provider,operation);
      changed=true;
    });
    if(changed&&route()==='compute'&&!modalSubmit)render();
  }finally{
    toolchainRefreshing=false;
    scheduleToolchainRefresh();
  }
}
function setupToolchain(id,provider){
  const item=c.connections.find(connection=>connection.id===id);
  const name=Object.hasOwn(toolchainProviders,provider)?toolchainProviders[provider]:null;
  if(!name||item?.can_setup_toolchain!==true||item.connected!==true||item.trust_status!=='trusted'){
    toast('请先建立已核实的 SSH 密码连接。');return;
  }
  const previous=item.toolchain_operations?.[provider]?.result||{};
  const protocol=provider==='codex'?'OpenAI Responses':'Anthropic Messages';
  modal(`安装与配置 ${name}`,`SSH 节点 · ${item.label||item.host} · ${protocol}`,
    field('模型 API 基址','base_url',previous.base_url||'','url',`required maxlength="512" spellcheck="false" autocomplete="off" placeholder="${provider==='codex'?'https://api.example.com/v1':'https://api.anthropic.com'}"`)
    +field('模型 ID','model',previous.model||(provider==='codex'?'gpt-6.2-sol':''),'text','required maxlength="128" spellcheck="false" autocomplete="off"')
    +field('模型 API 密钥','api_key','','password','maxlength="2048" autocomplete="off" placeholder="留空复用此节点同一网关的专用密钥"')
    +note('在远程节点上写入 MXPilot 专用配置，并发送一次模型接口验证请求。密钥经当前 SSH 连接传入。'),async fd=>{
      const form=document.querySelector('#modal-form');
      const body={provider,base_url:String(fd.get('base_url')||'').trim(),model:String(fd.get('model')||'').trim(),expected_version:item.version};
      const key=takeSecretField(fd,form,'api_key');
      if(key)body.api_key=key;
      let accepted;
      try{
        // The generic retry helper keeps request bodies in signatures.
        accepted=await api.localPost(`/connections/${encodeURIComponent(id)}/toolchain`,body);
      }catch(error){error.localConnection=true;throw error;}
      finally{delete body.api_key;}
      if(!accepted?.operation_id)throw Object.assign(new Error('未收到安装操作编号。请刷新节点状态。'),{localConnection:true});
      const current=c.connections.find(connection=>connection.id===id)?.toolchain_operations?.[provider];
      if(current?.id!==accepted.operation_id)updateToolchainOperation(id,provider,{id:accepted.operation_id,status:accepted.status||'queued'});
      if(form?.isConnected)closeModal();
      else if(!modalSubmit)render();
      scheduleToolchainRefresh();
      toast(`${name} 安装与配置已排队。`);
    },{submit:'安装并验证'});
}
async function connectionWrite(path,body){
  try{return await write(path,body,true);}
  catch(error){error.localConnection=true;throw error;}
}
async function probeConnection(item){
  const result=await connectionWrite(`/connections/${encodeURIComponent(item.id)}/probe`,{expected_version:item.version});
  return updateConnection(result.result);
}
async function openSshTunnel(item,password){
  let value;
  try{
    // The generic write helper retains a signature of the request for retries.
    value=await api.localPost(`/connections/${encodeURIComponent(item.id)}/connect`,{
      expected_version:item.version,...(password?{password}:{})
    });
    password='';
    value=await operation(value,true);
    const toolchainRevisionAtRead=toolchainRevision;
    const connections=items(await api.localGet('/connections'));
    c.connections=toolchainRevisionAtRead===toolchainRevision?connections:connections.map(mergeToolchainOperations);
    if(!value.result?.connected)throw new Error('SSH 隧道尚未建立，请检查连接状态。');
    return value.result;
  }catch(error){error.localConnection=true;throw error;}
}
function connection(){
  let password='';
  modal('添加 SSH 连接','粘贴算力平台提供的 SSH 指令，再核对主机指纹。',
    field('SSH 指令','ssh_command','','text','required maxlength="512" autocomplete="off" spellcheck="false" placeholder="ssh user@host -p 32222"')
    +sshPasswordField()
    +`<details class="row-details"><summary>连接选项</summary>${field('连接名称','label','','text','maxlength="100" placeholder="例如 沐曦研究节点"')}${field('远程控制面地址','control_plane_target','127.0.0.1:8000','text','required')}</details>`,async fd=>{
      const form=document.querySelector('#modal-form');
      password=takeSecretField(fd,form,'password');
      try{
        const item=updateConnection(await connectionWrite('/connections',{
          transport:'ssh',ssh_command:String(fd.get('ssh_command')||'').trim(),
          label:String(fd.get('label')||'').trim(),control_plane_target:fd.get('control_plane_target')
        }));
        if(!form?.isConnected){if(!modalSubmit)render();return;}
        try{await probeConnection(item);}
        catch(error){if(form.isConnected)closeModal();throw error;}
        if(form.isConnected)trustConnection(item.id,{connect:true,password});
        else if(!modalSubmit)render();
      }finally{password='';}
    },{submit:'探测主机指纹',cleanup:()=>{password='';}});
}
function trustConnection(id,{connect=false,password=''}={}){
  const item=c.connections.find(connection=>connection.id===id);
  if(!item?.observed_fingerprint){toast('请先探测主机指纹。');return;}
  modal('核实 SSH 主机指纹','请与算力平台或管理员提供的指纹核对。',
    details({'主机':`${item.host}:${item.port}`,'当前探测指纹':item.observed_fingerprint,'原固定指纹':item.trusted_fingerprint||'首次信任'})
    +field('核实依据','verification_note','','text','required maxlength="300" placeholder="已与平台控制台核对一致"')
    +`<label class="switch-row"><span>我已独立核对当前主机指纹</span><input type="checkbox" name="verified" required></label>`,async fd=>{
      const form=document.querySelector('#modal-form');
      const trusted=updateConnection(await connectionWrite(`/connections/${encodeURIComponent(id)}/trust`,{
        expected_version:item.version,observed_fingerprint:item.observed_fingerprint,verification_note:fd.get('verification_note')
      }));
      if(!form?.isConnected){password='';if(!modalSubmit)render();return;}
      if(!connect){closeModal();toast('主机指纹已固定。');return;}
      try{
        const pending=openSshTunnel(trusted,password);
        password='';
        await pending;
      }catch(error){
        if(form.isConnected)connectConnection(id);
        throw error;
      }
      if(form.isConnected)closeModal();
      else if(!modalSubmit)render();
      toast('SSH 已连接。');
    },{submit:connect?'固定指纹并连接':'固定此指纹',cleanup:()=>{password='';}});
}
function connectConnection(id){
  const item=c.connections.find(connection=>connection.id===id);
  if(!item){toast('连接记录已变化，请刷新。');return;}
  if(item.transport==='ssh'&&item.trust_status!=='trusted'){toast('请先探测并核实主机指纹。');return;}
  modal(item.transport==='ssh'?'连接 SSH':'连接 HTTPS',`${item.label||item.host} · ${item.host}:${item.port}`,
    item.transport==='ssh'?sshPasswordField():'',async fd=>{
      const form=document.querySelector('#modal-form');
      await openSshTunnel(item,takeSecretField(fd,form,'password'));
      if(form?.isConnected)closeModal();
      else if(!modalSubmit)render();
      toast(item.transport==='ssh'?'SSH 已连接。':'HTTPS 已连接。');
    },{submit:'连接'});
}
async function checkConnectionApi(id){
  const value=await connectionWrite(`/connections/${encodeURIComponent(id)}/check-api`,{});
  return updateConnection(value);
}
function editConnectionTarget(id){
  const item=c.connections.find(connection=>connection.id===id);
  if(!item)return;
  if(item.connected){toast('请先断开此 SSH 隧道，再修改远端 API 端口。');return;}
  modal('修改远端 API 地址','填写该节点上实际监听的地址和端口。',
    field('远端 API 地址','control_plane_target',item.control_plane_target||'127.0.0.1:8000','text','required maxlength="25"'),async fd=>{
      updateConnection(await connectionWrite(`/connections/${encodeURIComponent(id)}/target`,{
        expected_version:item.version,control_plane_target:String(fd.get('control_plane_target')||'').trim()
      }));
      closeModal();
      toast('远端 API 地址已保存，请重新连接 SSH。');
    },{submit:'保存地址'});
}
function activateConnection(id){
  const item=c.connections.find(connection=>connection.id===id);
  if(!item?.connected){toast('请先建立 SSH 隧道。');return;}
  const mode=item.control_plane?.mode;
  if(item.control_plane?.status!=='ready'||!['legacy','v1'].includes(mode)){toast('请先检查此节点的控制面 API。');return;}
  modal('设为当前控制面','先验证此 SSH 隧道中的控制面 API，再切换目标。',
    details({'连接':item.label||item.host,'远端 API':item.control_plane_target,'已识别协议':mode==='v1'?'V1':'Legacy'}),async ()=>{
      let value;
      try{value=await connectionWrite(`/connections/${encodeURIComponent(id)}/activate`,{mode,expected_version:c.settings.version});}
      catch(error){
        if(error.details?.control_plane){
          updateConnection({...item,control_plane:error.details.control_plane});
          closeModal();
        }
        throw error;
      }
      await applyConnectionSettings(value);
      toast('控制面 API 已验证并切换。');
    },{submit:'验证并切换'});
}
function publishTarget(){modal('登记 Gitlink 发布目标','登记真实控制面的 Gitlink 目标；本机发布账号请在发布页单独管理。',field('专用命名空间','namespace','mxpilot-research','text','required pattern="[A-Za-z0-9_.-]{1,80}"')+field('仓库前缀','repo_prefix','maca-')+selectField('可见性','visibility',option('private','私有研究仓库'))+note('登记目标不会创建仓库。发布需要在策略中明确启用，并固定产物 digest。'),async fd=>{await write('/publish-targets',{connector_id:c.data.connectors.find(c=>c.type==='gitlink')?.id,namespace:fd.get('namespace'),repo_prefix:fd.get('repo_prefix'),visibility:fd.get('visibility'),allowed_content:['source_diff','benchmark_summary','manifest']});closeModal();await loadData();toast('发布目标已登记。');},{submit:'登记目标'});}
function publication(){const runs=c.data.runs.filter(r=>r.status==='completed'&&r.artifact_manifest_digest);if(!runs.length||!c.data.targets.length){toast('需要完成的运行、固定产物清单和发布目标。');return;}modal('创建研究分支发布','Publisher 使用固定 artifact manifest；不自动合并。',selectField('研究运行','run_id',runs.map(r=>option(r.id,`${projectName(c.data,r.project_id)} · ${r.id}`)).join(''))+selectField('发布目标','target_id',c.data.targets.map(t=>option(t.id,`${t.namespace} · ${t.visibility}`,t.id===c.data.policy.publishing?.target_id)).join(''))+note('将按真实控制面策略验证许可证、密钥扫描和产物清单。'),async fd=>{const run=runs.find(r=>r.id===fd.get('run_id'));await write('/publications',{run_id:run.id,target_id:fd.get('target_id'),artifact_manifest_digest:run.artifact_manifest_digest,policy_version:c.data.policy.version,mode:'research_branch'});closeModal();await loadData();toast('研究发布已提交。');},{submit:'按已授权策略发布'});}
async function savePolicy(fd,targetId){const old=c.data.policy,publishing=fd.has('publishing');if(publishing&&!targetId){if(!c.data.targets.length)throw new Error('请先在研究发布页登记专用私有目标。');modal('选择自动发布目标','保存此策略后，在该私有目标内允许自动建仓和推送研究分支。',selectField('专用目标','target_id',c.data.targets.filter(t=>t.visibility==='private').map(t=>option(t.id,t.namespace)).join(''))+note('此授权不包括公开发布、自动合并、force push 或删除仓库。'),async choice=>{await savePolicy(fd,choice.get('target_id'));closeModal();render();},{submit:'保存策略与发布授权'});return;}
  const policy={...old,expected_version:old.version,enabled:fd.has('enabled'),executor_model:'gpt-6.1',resources:{...old.resources,gpu_tiers_gib:fd.getAll('tiers').map(Number),max_gpus_per_run:1,max_concurrent_runs:Number(fd.get('max_concurrent_runs')),max_attempts_per_run:Number(fd.get('max_attempts_per_run')),max_run_seconds:Number(fd.get('max_run_seconds')),allow_tier_escalation:fd.has('escalation')},budget:{...old.budget,currency:'CNY',per_run_minor:Math.round(Number(fd.get('per_run'))*100),daily_minor:Math.round(Number(fd.get('daily'))*100),timezone:old.budget?.timezone||'UTC'},power:{...old.power,auto_stop_idle_minutes:Number(fd.get('idle')),protect_control_plane:true},publishing:{...old.publishing,enabled:publishing,target_id:publishing?targetId:null,auto_create_repo:publishing,auto_push_branch:publishing,auto_open_pr:publishing,auto_merge:false}};
  c.data.policy=await write('/policies/active',policy,false,'PUT');toast(`策略 v${c.data.policy.version} 已显式保存。`);await loadData();
}
async function refreshLocalPublisher({paint=true}={}){
  try{c.publisher=await api.localGet('/publisher/status');c.publisherError=null;}catch(error){c.publisherError=error.message||'本机发布服务暂时不可用';}
  if(paint&&route()==='publish'&&!modalSubmit)render();
}
let publisherRefreshTimer;
function queuePublisherRefresh(){
  if(publisherRefreshTimer)return;
  publisherRefreshTimer=setTimeout(async()=>{
    try{await refreshLocalPublisher();}
    finally{
      publisherRefreshTimer=null;
      if(c.publisher?.publications?.some(row=>['queued','running'].includes(row.status)))queuePublisherRefresh();
    }
  },3000);
}
function localPublisherPolicy(){
  const publisher=c.publisher,policy=publisher?.policy||{},account=publisher?.account;
  if(!account?.login){toast('请先绑定凭据并验证本机发布账号。');return;}
  modal('本机自动建仓与推送策略','此策略独立于远端 Legacy；保存后只对审核通过的固定产物包生效。',
    details({'认证账号':account.login,'目标命名空间':account.login,'当前策略':`v${policy.version||1}`})+
    `<div class="form-grid" style="margin-top:20px">${selectField('仓库可见性','visibility',[option('private','私有研究仓库',policy.visibility!=='public'),option('public','公开研究仓库',policy.visibility==='public')].join(''))}${field('仓库名称前缀','repo_prefix',policy.repo_prefix??'maca-','text','pattern="[a-z0-9-]{0,20}" maxlength="20"')}</div>`+
    `<label class="switch-row"><span><strong>启用审核后的自动建仓与研究分支推送</strong><small>仅作用于 ${h(account.login)} 个人命名空间；每个产物包仍需先审核固定摘要。</small></span><input type="checkbox" name="enabled" ${policy.enabled?'checked':''}></label>`+
    `<label class="switch-row"><span><strong>确认公开发布仅包含已审核代码与报告</strong><small>公开自动发布启用时必须勾选；不包含权重、数据集、凭据或未审核内容。</small></span><input type="checkbox" name="public_reviewed_only"></label>`+
    note('保存策略不会把未审核产物自动视为通过；不会自动合并、force push 或删除仓库。'),async fd=>{
      const enabled=fd.has('enabled'),visibility=fd.get('visibility');
      if(enabled&&visibility==='public'&&!fd.has('public_reviewed_only'))throw new Error('启用公开发布前，请确认仅发布已审核代码与报告。');
      await write('/publisher/policy',{expected_version:policy.version,namespace:account.login,visibility,repo_prefix:String(fd.get('repo_prefix')||''),enabled,public_reviewed_only:fd.has('public_reviewed_only')},true,'PUT');
      closeModal();await refreshLocalPublisher();toast('本机自动发布策略已保存。');
    },{submit:'保存本机发布策略',wide:true});
}
function localPublisherImport(){
  modal('导入真实产物清单','提交明确的文件内容与 SHA256；预检通过后仍需审核，导入本身不会发布。',
    `<label class="field"><span>Manifest JSON</span><textarea name="manifest" rows="14" required maxlength="1048576" spellcheck="false" placeholder="粘贴 schema_version: 1 的发布 manifest，包含 source、evidence 和显式 files 列表"></textarea></label>`+
    note('文件条目提供 path、kind、sha256、size_bytes、content。网页不接收 sourcePath，不递归读取本机目录；不要粘贴密钥。模拟产物、路径穿越、凭据和校验失败会被拒绝。'),async fd=>{
      let manifest;try{manifest=JSON.parse(String(fd.get('manifest')||''));}catch{throw new Error('Manifest 不是有效的 JSON，请检查后重试。');}
      await write('/publisher/bundles',{manifest},true);closeModal();await refreshLocalPublisher();toast('产物清单已通过预检，等待内容审核。');
    },{submit:'校验并登记产物',wide:true});
}
async function localPublisherReview(id){
  const policy={...(c.publisher?.policy||{})};
  let bundle;try{bundle=await api.localGet(`/publisher/bundles/${encodeURIComponent(id)}`);}catch(error){error.localPublisher=true;throw error;}
  if(!bundle?.id){toast('产物包已变化，请刷新。');return;}
  const files=bundle.manifest?.files;
  if(!Array.isArray(files)||files.some(file=>typeof file.content!=='string'))throw Object.assign(new Error('尚未取得可审查的完整文件内容，不能完成审核。'),{localPublisher:true});
  const reviewed=bundle.review?.manifest_sha256===bundle.manifest_sha256;
  const fileList=`<div class="table-wrap" style="margin-top:20px"><table><thead><tr><th>文件</th><th>类型 / 字节</th><th>SHA256</th></tr></thead><tbody>${(bundle.files||[]).map(file=>`<tr><td>${h(file.path)}</td><td>${h(file.kind)} · ${h(file.size_bytes)}</td><td><code>${h(file.sha256)}</code></td></tr>`).join('')}</tbody></table></div>`;
  const fileContents=`<section style="margin-top:20px"><h3>逐文件内容预览</h3><p class="form-note">展开并检查实际将发布的文本；以下内容按原文件完整显示。</p>${files.map(file=>`<details style="margin-top:12px"><summary><strong>${h(file.path)}</strong> · ${h(file.size_bytes)} 字节</summary><pre style="max-height:360px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:16px">${h(file.content)}</pre></details>`).join('')}</section>`;
  const summary=details({'运行':bundle.run_id,'来源':bundle.source?.repository_url,'源 commit':bundle.source?.commit,'许可证':bundle.source?.license,'证据状态':bundle.evidence?.status,'结果':bundle.evidence?.outcome,'固定 Manifest SHA256':bundle.manifest_sha256,'发布策略版本':`v${policy.version||'未提供'}`,'发布命名空间':policy.namespace||'未配置','可见性':policy.visibility==='public'?'公开':'私有','审核后动作':policy.enabled?'按当前策略自动建仓并推研究分支':'仅登记审核，当前策略未启用'});
  if(reviewed){
    const review=bundle.review,fromBatch=review.reviewer==='ssh_batch_verified';
    modal('产物审核记录','此记录只对下列固定摘要有效。',summary+fileList+fileContents+details({
      '审核时间':review.reviewed_at,'审核来源':fromBatch?'SSH 批次自动审核':'本机内容审核',
      ...(fromBatch?{'SSH 批次':review.batch_id}:{}),
    }),null,{noSubmit:true,wide:true});
    return;
  }
  modal('审核固定产物并按策略发布','请先核对实际文件内容。勾选以下项目表示对这一份固定产物清单完成审核。',summary+fileList+fileContents+
    `<label class="switch-row"><span><strong>已审核实际文件内容与清单一致</strong><small>已排除密钥、个人配置、权重、数据集、未审核代码与失实结果。</small></span><input type="checkbox" name="content_reviewed" required></label>`+
    `<label class="switch-row"><span><strong>已确认许可证和归属允许此次发布</strong><small>${h(bundle.source?.license||'未记录许可证')}；保留必要声明与上游来源。</small></span><input type="checkbox" name="license_confirmed" required></label>`+
    note(policy.enabled?`提交后将自动在 ${policy.namespace} 创建或复用${policy.visibility==='public'?'公开':'私有'}仓库并推送这份产物。`:'提交后仅保存审核记录；启用策略后才能发布。'),async fd=>{
      await write(`/publisher/bundles/${encodeURIComponent(bundle.id)}/approve`,{expected_version:bundle.version,policy_version:policy.version,manifest_sha256:bundle.manifest_sha256,content_reviewed:fd.has('content_reviewed'),license_confirmed:fd.has('license_confirmed')},true);
      closeModal();await refreshLocalPublisher();if(policy.enabled)queuePublisherRefresh();toast(policy.enabled?'固定产物已审核，自动发布已排队。':'固定产物审核已记录；当前策略未启用。');
    },{submit:policy.enabled?'审核并按策略发布':'保存固定产物审核',wide:true});
}
async function handleAction(el){const a=el.dataset.action,id=el.dataset.id,reason=actionUnavailable(a);if(reason){toast(reason);return;}
  if(a==='close-modal'){closeModal();return;}
  if(a==='navigate'){navigate(el.dataset.route);return;}
  if(a==='configure'){configure();return;}
  if(a==='image-preflight'){imagePreflight();return;}
  if(a==='local-source-search'){localSourceSearch();return;}
  if(a==='infra-discovery'){await infraDiscovery();return;}
  if(a==='infra-open-batch'){closeModal();await refreshSshBatches();navigate('batches');return;}
  if(a==='local-source-import'){sourceImport(el.dataset.url);return;}
  if(a==='local-research-edit'){localResearchEditor(el.dataset.value,id);return;}
  if(a==='source-local-plan'){
    const fromLibrary=el.dataset.value==='library';
    const source=items(fromLibrary?c.sourceLibrary:c.discoveryArchive).find(row=>row.id===id&&row.kind==='repository');
    if(!source){toast('项目来源已变化，请刷新。');return;}
    const url=source.canonical_url||source.url;
    localResearchEditor('plans',undefined,{title:String(source.title||source.user_title||source.repository||url).slice(0,120),
      url,commit:fromLibrary&&source.metadata_status==='verified'?source.commit:null});
    return;
  }
  if(a==='local-research-freeze'){localResearchFreeze(id);return;}
  if(a==='local-maca-prepare'){localMacaTask(id);return;}
  if(a==='ssh-batch-create'){sshBatchForm();return;}
  if(a==='ssh-batch-skip'){
    modal('跳过失败的迁移','保留失败记录，继续批次中的后续项目。',note('下一项会重新匹配当前 MacaWiki。'),
      async()=>{
        try{await write('/ssh-batches/'+encodeURIComponent(id)+'/skip-failed',{job_id:el.dataset.value},true);}
        catch(error){error.localSource=true;throw error;}
        await refreshSshBatches();
        closeModal();
      },{submit:'跳过并继续'});
    return;
  }
  if(a==='local-research-export'){
    const plan=c.localResearch?.plans?.find(row=>row.id===id&&row.status==='frozen');
    if(plan)downloadJSON(plan,'mxpilot-plan-'+plan.id+'.json');
    return;
  }
  if(a==='import'||a==='source-import'){sourceImport();return;}
  if(a==='scan'){modal('发现 CUDA 项目','来源由控制面执行，无法访问时保留旧快照并返回错误。',field('检索条件','queries','CUDA kernels, RMSNorm, RoPE','text','required')+selectField('来源','provider',option('github','GitHub'))+note('由真实控制面执行检索；连接不可用时返回错误。'),async fd=>{await write('/discovery/scans',{queries:String(fd.get('queries')).split(/[,，]/).map(s=>s.trim()).filter(Boolean),providers:[fd.get('provider')],execution_site:'control_plane'});closeModal();await loadData();toast('扫描请求已处理。');},{submit:'开始扫描'});return;}
  if(a==='project'){const p=c.data.projects.find(p=>p.id===id);inspection(p?.name||'项目依据','来源报告与规则推断不等于目标设备实测。',{'仓库':p?.repository_url,'源 commit':p?.resolved_commit,'许可证':p?.license||'待核实','来源观察':when(p?.source_observed_at),'执行能力':p?.execution_support,'评分依据':p?.score_reasons?.join('；')||'未提供','来源性质':p?.provenance?.kind||'未提供'});return;}
  if(a==='category'){c.filters.category=el.dataset.value;render();return;}
  if(a==='discovery-view'){if(!['archive','current','library'].includes(el.dataset.value))return;c.discoveryView=el.dataset.value;c.filters.project='';c.filters.archivePage=1;render();return;}
  if(a==='source-kind'){c.filters.sourceKind=el.dataset.value;c.filters.sourcePage=1;render();return;}
  if(a==='source-page'){const page=Number(el.dataset.page);if(Number.isSafeInteger(page)&&page>0){c.filters.sourcePage=page;render();}return;}
  if(a==='archive-kind'){if(!['all','infra','repository','paper'].includes(el.dataset.value))return;c.filters.archiveKind=el.dataset.value;c.filters.archivePage=1;render();return;}
  if(a==='archive-page'){const page=Number(el.dataset.page);if(!Number.isSafeInteger(page)||page<1)return;c.filters.archivePage=page;render();document.querySelector('.discovery-toolbar')?.scrollIntoView({block:'start'});return;}
  if(a==='clear-selection'){c.selected.clear();render();return;}
  if(a==='choose-estimate'){chooseEstimate();return;}
  if(a==='freeze-plan'){freezePlan(id);return;}
  if(a==='create-batch'){createBatch();return;}
  if(a==='connection'){connection();return;}
  if(a==='trust-connection'){trustConnection(id);return;}
  if(a==='connect-connection'){connectConnection(id);return;}
  if(a==='setup-toolchain'){setupToolchain(id,el.dataset.value);return;}
  if(a==='activate-connection'){activateConnection(id);return;}
  if(a==='edit-connection-target'){editConnectionTarget(id);return;}
  if(a==='worker'){const w=c.data.workers.find(w=>w.id===id);inspection(w?.name||'Worker 环境','节点环境与实际显存配额。',{'节点 ID':w?.id,'状态':w?.status,'MACA':w?.maca_version,'环境指纹':w?.environment_fingerprint,'GPU 型号':w?.gpus?.[0]?.model,'分配或可见配额':`${w?.gpus?.[0]?.visible_quota_gib??w?.gpus?.[0]?.allocated_gib??'未确认'} GiB`,'设备报告总量（不代表分配配额）':`${w?.gpus?.[0]?.total_gib??'未知'} GiB`,'控制面宿主':w?.control_plane_host?'是，禁止自动停机':'否'});return;}
  if(a==='run'){c.runId=id;navigate('runs');return;}
  if(a==='run-tab'){c.runTab=el.dataset.value;render();return;}
  if(a==='thread'){c.threadId=id;await selectedDetails();render();return;}
  if(a==='publish-target'){publishTarget();return;}
  if(a==='publication'){publication();return;}
  if(a==='local-publisher-policy'){localPublisherPolicy();return;}
  if(a==='local-publisher-credential'){
    modal('绑定 Gitlink 访问令牌','先核验 Gitlink 账号，再用 Windows DPAPI 加密保存到本机。',
      field('访问令牌','token','','password','required minlength="16" maxlength="4096" autocomplete="off"'),async fd=>{
        const form=overlay.querySelector('#modal-form');
        const token=takeSecretField(fd,form,'token');
        try{await api.localPost('/publisher/credential',{token});}
        catch(error){error.localPublisher=true;throw error;}
        if(form.isConnected)closeModal();
        await refreshLocalPublisher();
        toast('Gitlink 账号已验证，令牌已加密保存。');
      },{submit:'验证并绑定'});
    return;
  }
  if(a==='local-publisher-import'){localPublisherImport();return;}
  if(a==='local-publisher-review'){await guard(a+':'+id,()=>localPublisherReview(id),el);return;}
  if(a==='local-publisher-enqueue'){
    const bundle=c.publisher?.bundles?.find(row=>row.id===id),policy=c.publisher?.policy;
    if(!bundle||!policy?.enabled){toast('请刷新发布策略和产物状态。');return;}
    modal('发布已审核产物','按当前策略创建或复用 Gitlink 仓库，并推送研究分支。',details({
      '运行':bundle.run_id,'清单 SHA256':bundle.manifest_sha256,'命名空间':policy.namespace,
      '可见性':policy.visibility==='public'?'公开':'私有','策略版本':policy.version
    }),async()=>{
      await write('/publisher/publications',{bundle_id:id,policy_version:policy.version},true);
      closeModal();await refreshLocalPublisher();queuePublisherRefresh();toast('已审核产物已进入发布队列。');
    },{submit:'排队发布'});
    return;
  }
  if(a==='model-import'){modal('登记模型资产','指定公开 HuggingFace 来源、固定 revision；不上传本机路径。',field('名称','name','','text','required')+field('公开 HuggingFace 链接','source_url','','url','required placeholder="https://huggingface.co/owner/model"')+field('固定 revision / commit','revision','','text','required')+note('下载必须由真实控制面验证磁盘、来源和许可证。'),async fd=>{await write('/models/import',Object.fromEntries(fd));closeModal();await loadData();toast('模型登记请求已处理。');},{submit:'登记模型'});return;}
  if(a==='open-contract'){window.open('/openapi.json','_blank','noopener');return;}
  await guard(a+':'+(id||el.dataset.scenario||''),async()=>{
    if(a==='local-publisher-test'){await write('/publisher/test',{},true);await refreshLocalPublisher();toast('Gitlink 账号身份已验证；写入能力将在真实发布时核实。');return;}
    if(a==='local-publisher-retry'){const publication=c.publisher?.publications?.find(value=>value.id===id);if(!publication)throw new Error('发布记录已变化，请刷新。');await write(`/publisher/publications/${encodeURIComponent(id)}/retry`,{expected_version:publication.version},true);await refreshLocalPublisher();queuePublisherRefresh();toast('同一发布已重新排队，将核对并复用原仓库。');return;}
    if(a==='check-current-api'){
      const currentRevision=revision;
      let status;
      try{status=await api.localGet('/control-plane/status');}
      catch(error){error.localConnection=true;throw error;}
      if(currentRevision!==revision)return;
      c.controlPlaneStatus=status;
      c.controlPlaneStatusError=null;
      if(status.status==='unreachable'||status.status==='unconfigured'){c.reachable=false;c.stale=true;}
      render();
      toast(status.message);
      if(status.status==='ready')void loadData();
      return;
    }
    if(a==='refresh'){
      verifiedTrialRequest=null;
      inferenceTrialRequest=null;
      nanochatTrialRequest=null;
      await loadData();
      toast('已刷新工作台。');
      return;
    }
    if(a==='check-connection-api'){
      const item=await checkConnectionApi(id);
      render();
      toast(item.control_plane.message);
      return;
    }
    if(a==='observe-connection'){
      updateConnection(await connectionWrite(`/connections/${encodeURIComponent(id)}/observe`,{}));
      c.computeObservationErrors?.delete(id);
      render();
      toast('已读取节点环境。');
      return;
    }
    if(a==='disconnect-connection'){
      const item=c.connections.find(connection=>connection.id===id);
      if(!item)return;
      await connectionWrite(`/connections/${encodeURIComponent(id)}/disconnect`,{expected_version:item.version});
      await loadData();
      toast('SSH 隧道已断开。');
      return;
    }
    if(a==='estimate'){await estimate([id]);return;}
    if(a==='estimate-selected'){if(!c.selected.size){toast('请先选择项目。');return;}await estimate([...c.selected]);return;}
    if(a==='probe-estimate'){const value=await write(`/estimates/${encodeURIComponent(id)}/probe`,{});c.estimateId=value.resource_id;await loadData();toast('已创建新的受限探测预估版本。');return;}
    if(a==='batch-action'){const b=c.data.batches.find(b=>b.id===id);await write(`/batches/${encodeURIComponent(id)}/actions`,{action:el.dataset.value,expected_version:b.version});await loadData();toast(el.dataset.value==='cancel'?'取消请求已提交，等待节点确认。':'批次派发状态已更新。');return;}
    if(a==='run-action'){const r=c.data.runs.find(r=>r.id===id);await write(`/runs/${encodeURIComponent(id)}/actions`,{action:el.dataset.value,expected_version:r.version});await loadData();toast('运行操作已由控制面处理。');return;}
    if(a==='decision'){const d=c.data.decisions.find(d=>d.id===id),key=`decision:${id}:${d.version}:${el.dataset.option}`;await write(`/decisions/${encodeURIComponent(id)}/resolve`,{option_id:el.dataset.option,expected_version:d.version,action_digest:d.action_digest,client_message_id:clientId(key),comment:''});clientIds.delete(key);await loadData();toast(el.dataset.option==='approve_once'?'仅本次绑定动作已获批准。':el.dataset.option==='defer'?'保持等待，不新增授权。':'本次动作已拒绝。');return;}
    if(a==='drain'){const w=c.data.workers.find(w=>w.id===id);await write(`/workers/${encodeURIComponent(id)}/drain`,{expected_version:w.version});await loadData();toast('节点停止接收新租约。');return;}
    if(a==='probe-connection'){
      const item=c.connections.find(connection=>connection.id===id);
      if(!item)throw new Error('连接记录已变化，请刷新。');
      const probed=await probeConnection(item);
      if(probed.transport==='ssh'&&probed.trust_status!=='trusted')trustConnection(id);
      else{render();toast('连接探测已完成。');}
      return;
    }
    if(a==='test-target'){const value=await write(`/publish-targets/${encodeURIComponent(id)}/test`,{});toast(value.result?.notice||'目标测试已返回。');return;}
    if(a==='retry-publication'){const p=c.data.publications.find(p=>p.id===id);await write(`/publications/${encodeURIComponent(id)}/retry`,{expected_version:p.version});await loadData();toast('已恢复发布断点，复用原仓库身份。');return;}
    if(a==='sync-knowledge'){const value=await write('/knowledge/sync',{});toast(value.result?.notice||'知识同步请求已处理。');return;}
    if(a==='artifact'){const value=await write(`/artifacts/${encodeURIComponent(id)}/download-ticket`,{});if(value.content){const u=URL.createObjectURL(new Blob([value.content],{type:'application/json'})),link=document.createElement('a');link.href=u;link.download=value.filename||`${id}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}else if(value.download_url){const url=new URL(value.download_url,location.origin);if(!['http:','https:'].includes(url.protocol))throw new Error('产物下载地址协议无效');window.open(url.href,'_blank','noopener');}else throw new Error('产物暂时没有可用的下载票据');return;}
  },el);
}
document.addEventListener('click',event=>{const el=event.target.closest('[data-action]');if(!el)return;event.preventDefault();void handleAction(el).catch(()=>{});});
document.addEventListener('change',event=>{const el=event.target;if(el.dataset.selectProject){el.checked?c.selected.add(el.dataset.selectProject):c.selected.delete(el.dataset.selectProject);render();}else if(el.dataset.selectPlan){el.checked?c.planSelection.add(el.dataset.selectPlan):c.planSelection.delete(el.dataset.selectPlan);}else if(el.id==='estimate-select'){c.estimateId=el.value;render();}else if(el.id==='run-select'){c.runId=el.value;void selectedDetails().then(render).catch(failure);}});
document.addEventListener('input',event=>{if(event.target.id==='source-query'){const input=event.target,start=input.selectionStart;c.filters.sourceQuery=input.value;c.filters.sourcePage=1;render();const next=document.querySelector('#source-query');next?.focus();next?.setSelectionRange(start,start);}else if(event.target.id==='project-query'){const input=event.target,start=input.selectionStart;c.filters.project=input.value;c.filters.archivePage=1;render();const next=document.querySelector('#project-query');next?.focus();next?.setSelectionRange(start,start);}});
document.addEventListener('submit',event=>{const form=event.target;event.preventDefault();const fd=new FormData(form),submit=form.querySelector('[type=submit]');
  void guard(form.id,async()=>{
    if(form.id==='modal-form'){try{await modalSubmit?.(fd);}catch(e){const error=form.querySelector('#modal-error');if(error)error.textContent=e.message;throw e;}}
    else if(form.id==='policy-form'){try{await savePolicy(fd,c.data.policy.publishing?.target_id);}catch(e){const error=document.querySelector('#policy-error');if(error)error.textContent=e.message;throw e;}}
    else if(form.id==='message-form'){if(!c.threadId)throw new Error('当前控制面没有可用会话。');const text=String(fd.get('text')).trim(),key=`message:${c.threadId}:${text}`;await write(`/threads/${encodeURIComponent(c.threadId)}/messages`,{client_message_id:clientId(key),text,attachments:[]});clientIds.delete(key);await selectedDetails();render();toast('消息已发送；未改变任何授权。');}
    else if(form.id==='knowledge-form'){const value=await api.get('/knowledge/search',{q:fd.get('q')});c.knowledge=items(value);if(!c.knowledge.length&&Array.isArray(value?.hits))c.knowledge=value.hits;render();}
    else if(form.id==='local-maca-wiki-form'){
      c.macaWikiQuery=String(fd.get('query')).trim();
      try{c.macaWiki=await api.localGet('/maca-wiki');c.macaWikiError=null;}
      catch(error){c.macaWikiError=error.message||'本地经验暂不可读';}
      render();
    }
    else if(form.id==='local-guide-form'){
      const query=String(fd.get('query')).trim();
      try{
        c.localGuides=items(await api.localPost('/research/search',{query}));
        c.localGuideQuery=query;render();
      }catch(error){error.localSource=true;throw error;}
    }
  },submit).catch(()=>{});
});
document.addEventListener('keydown',event=>{if(!overlay.firstElementChild)return;if(event.key==='Escape'){event.preventDefault();closeModal();return;}if(event.key==='Tab'){const focusable=[...overlay.querySelectorAll('button,input,select,textarea,a[href]')].filter(e=>!e.disabled),first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}});
window.addEventListener('hashchange',()=>{closeModal();window.scrollTo({top:0});if(!api)return;render();void refreshCompute();if(c.reachable===true)void selectedDetails().then(render).catch(failure);});
function subscribe(){closeEvents=api.connectEvents(event=>{
  if(event.type==='log.chunk'){
    const runId=event.payload?.run_id||event.entity_id,text=event.payload?.text||event.payload?.chunk||'';
    if(runId===c.runId){const run=c.data.runs.find(r=>r.id===runId);if(run){run.logs=Array.isArray(run.logs)?run.logs:[];run.logs.push({text});}const pre=document.querySelector('#run-logs');if(pre&&text)pre.append(document.createTextNode('\n'+text));}return;
  }
  clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>void loadData({paint:!modalSubmit&&!document.activeElement?.closest('form')}),200);
},status=>{c.network=status.status;updateNetwork();});}
async function start(){root.innerHTML='<div class="loading"><span class="loading-mark"></span>正在读取本机连接配置与控制面快照…</div>';try{api=await createConsoleApi();c.mode=api.mode;c.settings=api.settings;subscribe();await loadData();void refreshCompute();}catch(e){root.innerHTML=`<div class="start-error"><h1>本机连接服务尚未就绪</h1><p>${h(e.message)}</p><p>请在项目目录运行 <code>npm start</code>，然后打开服务提供的本机地址。</p><button class="btn primary" id="retry-start">重新连接</button></div>`;document.querySelector('#retry-start').onclick=start;}}
window.addEventListener('pagehide',()=>closeEvents?.());
document.addEventListener('visibilitychange',()=>void refreshCompute());
setInterval(refreshCompute,10000);
let pollingSshBatches=false;
setInterval(async()=>{
  if(!api||route()!=='batches'||modalSubmit||document.hidden||pollingSshBatches)return;
  pollingSshBatches=true;
  try{
    if(await refreshSshBatches()&&route()==='batches'&&!overlay.firstElementChild){
      const expanded=new Set(Array.from(root.querySelectorAll('details[data-ssh-receipt][open]'),el=>el.dataset.sshReceipt));
      render();
      root.querySelectorAll('details[data-ssh-receipt]').forEach(el=>{el.open=expanded.has(el.dataset.sshReceipt);});
    }
  }
  finally{pollingSshBatches=false;}
},4000);
void start();
