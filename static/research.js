'use strict';
(() => {
 let loadedAt=0,loading=null;
 const decisions={shortlist:'优先探测',watch:'继续观察',defer:'暂缓'};
 const states={running:'采集中',completed:'已完成',partial:'部分来源可用',failed:'采集失败',interrupted:'执行中断'};
 window.loadResearchData=async(force=false)=>{
  if(loading)return loading;
  if(!force&&Date.now()-loadedAt<6000&&researchState)return;
  loading=api('/api/discovery').then(r=>{researchState=r;loadedAt=Date.now();}).finally(()=>loading=null);
  return loading;
 };
 function candidateCard(c){
  const s=c.screening,b=s.budget;
  return `<article class="panel candidate-card" data-candidate="${esc(c.id)}"><div class="candidate-top"><div><div class="scope-label">${c.kind==='paper'?'公开论文':'GitHub 仓库'} · ${s.categories.map(esc).join(' / ')||'待分类'}</div><h3>${esc(c.title)}</h3></div><div class="candidate-score"><strong>${s.score}</strong><span class="pill ${s.decision==='shortlist'?'success':s.decision==='defer'?'neutral':'source'}">${decisions[s.decision]}</span></div></div><p>${esc(c.description||'暂无公开摘要')}</p><div class="score-breakdown">${Object.entries(s.components).map(([k,v])=>`<span>${{relevance:'主题',freshness:'近期更新',popularity:'关注',evidence:'代码证据',feasibility:'少卡探测'}[k]} <strong>${v}</strong></span>`).join('')}</div><div class="tags"><span class="tag">${esc(c.license||'许可证待核')}</span><span class="tag">${b.cards} 卡 / 每卡 ${b.vram_gib_per_card} GiB</span><span class="tag">${c.enriched?'已检查 README':'仅元数据'}</span>${(c.topics||[]).slice(0,4).map(t=>`<span class="tag">${esc(t)}</span>`).join('')}</div>${s.gates.length?`<div class="candidate-gates">${s.gates.map(x=>`<span>${esc(x)}</span>`).join('')}</div>`:''}<details class="candidate-details"><summary>筛选依据、资源声明与知识关联</summary><div class="candidate-evidence"><strong>选择理由</strong>${s.reasons.map(x=>`<span>${esc(x)}</span>`).join('')}<strong>尚待核实</strong>${s.unknowns.map(x=>`<span>${esc(x)}</span>`).join('')||'<span>仍需目标硬件实际探测</span>'}${(c.resources?.resource_evidence||[]).length?`<strong>上游资源声明</strong>${c.resources.resource_evidence.map(x=>`<span>${esc(x)}</span>`).join('')}`:''}${c.knowledge?.length?`<strong>Macawiki 关联</strong>${c.knowledge.map(k=>`<button class="text-link" data-action="knowledge-doc" data-path="${esc(k.path)}">${esc(k.id)} ${icon('arrow')}</button>`).join('')}`:''}<strong>来源追踪</strong><span>${esc(c.origins.map(o=>o.type+(o.query?' / '+o.query:'')).join('; '))}</span><span>观测 ${esc(fullTime(c.observed_at))} · ${c.stars??0} stars · ${esc(c.commit||'commit 尚未锁定')}</span></div></details><div class="candidate-footer"><a class="text-link" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">查看上游 ${icon('external')}</a><span class="mono">${esc(c.commit?.slice(0,12)||'待源码探测')}</span><button class="button secondary small" data-action="candidate-plan" data-id="${esc(c.id)}">迁移规划 ${icon('arrow')}</button>${s.categories.includes('算子优化')?`<button class="button secondary small" data-action="candidate-propose" data-id="${esc(c.id)}">RMSNorm 实验提案</button><button class="button secondary small" data-action="candidate-loop" data-id="${esc(c.id)}" ${s.gates.length?'disabled':''}>自动实验 · 最多 3 轮</button>`:''}${c.agent_proposal?`<button class="button primary small" data-action="candidate-evaluate" data-id="${esc(c.id)}">C500 候选评测</button>`:''}</div><div class="candidate-contract">${esc(s.notice)}</div></article>`;
 }
 window.renderDiscoveryPage=()=>{
  const r=researchState,summary=state.discovery||{},settings=r?.settings||summary.settings||{},latest=r?.latest||summary.latest,active=r?.active_id||summary.active_id;
  const candidates=r?.candidates||[],visible=candidates.filter(c=>(filter==='all'||c.screening.decision===filter)&&(!search||[c.title,c.description,...c.screening.categories].join(' ').toLowerCase().includes(search.toLowerCase())));
  return titleBlock('热门检索','公开源采集、少卡预算筛选、可追溯的迁移候选。','PUBLIC RESEARCH & SCREENING',`<button class="button primary" data-action="research-scan" ${active?'disabled':''}>${icon('refresh')} ${active?'检索中…':'立即检索'}</button>`)+
  `<div class="callout">${icon('info')}<span><strong>先判断值得复现，再验证能否迁移。</strong> 综合近期更新、累计 stars、实现与评测线索。排序为规则推断，不等于官方热榜、兼容性结论或沐曦性能收益。</span></div>`+
  `<div class="panel research-settings-panel"><form id="research-settings" class="research-controls"><label>最多卡数<input name="max_cards" type="number" min="1" max="16" value="${settings.max_cards||1}" required></label><label>每卡显存 GiB<input name="vram_gib" type="number" min="1" max="256" step="0.25" value="${settings.vram_gib||15.25}" required></label><label>间隔 / 小时<input name="interval_hours" type="number" min="1" max="168" value="${settings.interval_hours||6}" required></label><label>评分门槛<input name="minimum_score" type="number" min="0" max="100" value="${settings.minimum_score??35}" required></label><label class="research-check"><input name="enabled" type="checkbox" ${settings.enabled?'checked':''}>自动扫描</label><button class="button secondary small" type="submit">保存并重新筛选</button></form><p class="research-hint">实际探测到的可见设备会进一步限制预算。自动扫描由服务进程管理，间隔 ${settings.interval_hours||6} 小时；停止服务时扫描停止。</p></div>`+
  `<div class="research-stats"><article class="panel"><span>最近一轮</span><strong>${states[latest?.status]||'尚未扫描'}</strong><small>${latest?fullTime(latest.created_at):'首次启动后会自动采集'}</small></article><article class="panel"><span>候选总数</span><strong>${r?.candidate_count??summary.candidate_count??0}</strong><small>仓库 ${latest?.counts?.repositories||0} · 论文 ${latest?.counts?.papers||0}</small></article><article class="panel"><span>完整 Macawiki</span><strong>${state.knowledge?.file_count||state.knowledge?.files?.length||0} <small>文件</small></strong><small>${summary.indexed_documents||0} 份可搜索文本 · ${esc(state.knowledge?.commit?.slice(0,12)||'待同步')}</small></article></div>`+
  (active?`<div class="callout"><span class="loading-pulse">●</span><span>本轮正在采集和检查公开资料。受来源限流与网络影响，失败入口会单独列入报告。</span></div>`:'')+
  `<div class="toolbar"><div class="segmented">${[['all','全部'],['shortlist','优先探测'],['watch','观察'],['defer','暂缓']].map(([id,label])=>`<button class="segment ${filter===id?'active':''}" data-action="filter" data-filter="${id}">${label}</button>`).join('')}</div><label class="search-box">${icon('search')}<input id="search-input" placeholder="搜索项目、论文或方向" aria-label="搜索检索候选" value="${esc(search)}"></label></div>`+
  (visible.length?`<div class="candidate-grid">${visible.map(candidateCard).join('')}</div>`:`<div class="panel">${empty(candidates.length?'没有匹配的候选':active?'正在获取公开候选':'尚无候选',candidates.length?'调整筛选条件或关键词。':'运行首次检索后，将保存来源、评分、资源约束和知识关联。')}</div>`)+
  ((state.loops||[]).length?`<section class="panel research-history"><h2>自动实验循环</h2>${state.loops.map(l=>`<details open><summary>${esc(l.id)} · ${esc(l.status)} · ${l.trials.length}/${l.iterations} 轮</summary><p>${esc(l.notice)}</p>${l.error?`<pre class="code-block">${esc(l.error)}</pre>`:''}<pre class="code-block">${esc(JSON.stringify({trials:l.trials,best_run:l.best_run,best_speedup:l.best_speedup},null,2))}</pre>${l.status==='running'?`<button class="button secondary small" data-action="loop-cancel" data-id="${l.id}">停止循环</button>`:''}</details>`).join('')}</section>`:'')+
  `<section class="panel research-history"><div class="section-heading"><h2>扫描记录与来源状态</h2>${latest?.finished_at?`<a class="text-link" href="/api/discovery/${latest.id}/export" download>导出本轮报告 ${icon('download')}</a>`:''}</div>${r?.history?.length?r.history.map(s=>`<details><summary><span>${esc(s.id)}</span><span>${states[s.status]||esc(s.status)} · ${s.counts?.total||0} 条 · ${s.errors?.length||0} 项来源异常</span></summary><pre class="code-block">${esc(JSON.stringify({profile:s.profile,errors:s.errors,providers:s.providers},null,2))}</pre>${s.finished_at?`<a href="/api/discovery/${s.id}/export" download class="text-link">下载历史快照</a>`:''}</details>`).join(''):'<p class="muted">尚无扫描记录。</p>'}</section>`;
 };
 window.renderKnowledgePage=(original)=>{
  const snapshot=state.knowledge,job=state.discovery?.knowledge_job;
  return titleBlock('知识与来源','完整版本快照，按文档和来源检索，不混用历史硬件事实。','MACAWIKI KNOWLEDGE',`<button class="button secondary" data-action="knowledge-sync" ${job?.status==='running'?'disabled':''}>${icon('refresh')} ${job?.status==='running'?'同步中…':'同步完整仓库'}</button>`)+
   `<div class="environment-banner"><p><strong>${snapshot?.complete?'完整 Macawiki 已接入':'Macawiki 文档快照'}</strong><br>${snapshot?.files?.length||0} 个跟踪文件 · ${state.discovery?.indexed_documents||0} 份文本索引 · commit ${esc(snapshot?.commit?.slice(0,12)||'未知')}<br>Git 历史不包含在快照内；原始脚本可读取，检索器不自动执行。</p><a href="https://gitlink.org.cn/ccf-ai-infra/macawiki" target="_blank" rel="noopener noreferrer" class="text-link">源仓库 ${icon('external')}</a></div>`+
   (job?`<div class="callout">${icon('info')}<span>最近同步：${esc(job.status)} ${esc(job.error||job.commit?.slice(0,12)||'')}</span></div>`:'')+
   `<form id="knowledge-search" class="knowledge-search"><label class="search-box">${icon('search')}<input name="q" aria-label="搜索 Macawiki" placeholder="例如：Triton C500 性能基线、flash_attn、mcprofiler" value="${esc(knowledgeQuery)}" maxlength="500"></label><button class="button primary" type="submit">检索知识</button></form>`+
   (knowledgeResults?`<section class="knowledge-results"><div class="section-heading"><h2>检索结果 <small>${knowledgeResults.results.length}</small></h2><span class="muted">${esc(knowledgeResults.snapshot?.commit?.slice(0,12)||'')}</span></div>${knowledgeResults.results.length?knowledgeResults.results.map(d=>`<article class="panel knowledge-hit"><div class="scope-label">${esc(d.id)} · ${esc(d.metadata?.confidence||d.metadata?.status||'原始参考')}</div><h3>${esc(d.title)}</h3><p>${esc(d.snippet)}</p><div class="tags">${(d.metadata?.mxmaca_versions||[]).map(v=>`<span class="tag">MACA ${esc(v)}</span>`).join('')}${(d.metadata?.hardware||[]).map(v=>`<span class="tag">${esc(v)}</span>`).join('')}</div><div class="source-card-bottom"><span class="mono">${esc(d.path)}</span><button class="text-link" data-action="knowledge-doc" data-path="${esc(d.path)}">阅读原文 ${icon('arrow')}</button></div></article>`).join(''):empty('未找到可靠匹配','调整关键词；没有证据时保持未知。')}</section>`:'')+
   `<div class="source-intro"><p>公开来源与设计依据</p><span class="pill source">${state.sources.length} 个公开入口</span></div><div class="knowledge-grid">${state.sources.map(s=>`<article class="panel source-card"><span class="scope-label">${esc(s.type)}</span><h3>${esc(s.name)}</h3><p>${esc(s.description)}</p><div class="source-card-bottom"><span>${esc(s.role)}</span><a class="text-link" href="${s.url}" target="_blank" rel="noopener noreferrer">原始来源 ${icon('external')}</a></div></article>`).join('')}</div>`;
 };
 async function showDocument(path){
  const d=await api('/api/knowledge/page?path='+encodeURIComponent(path));
  openModal(`<div class="modal-head"><div><div class="eyebrow">MACAWIKI / ${esc(d.commit?.slice(0,12))}</div><h2>${esc(d.title)}</h2><p>${esc(d.path)}</p></div><button class="icon-button" data-action="close-modal" aria-label="关闭">${icon('close')}</button></div><div class="modal-body"><div class="callout">${icon('info')}<span>保留原始版本和来源范围。历史 C500 结果不是本机当前评测结果。</span></div><pre class="knowledge-body">${esc(d.body)}</pre></div>`, 'Macawiki 文档');
 }
 document.addEventListener('click',async e=>{
  const button=e.target.closest('[data-action]');if(!button)return;
  const action=button.dataset.action;
  if(!['research-scan','knowledge-sync','candidate-plan','candidate-propose','candidate-evaluate','candidate-loop','loop-cancel','knowledge-doc'].includes(action))return;
  button.disabled=true;
  try{
   if(action==='research-scan'){await api('/api/discovery/scan',{});toast('公开源检索已启动');await window.loadResearchData(true);render();}
   if(action==='knowledge-sync'){await api('/api/knowledge/sync',{});toast('正在同步完整 Macawiki');await refresh();}
   if(['candidate-plan','candidate-propose','candidate-evaluate'].includes(action)){const suffix={'candidate-plan':'plan','candidate-propose':'propose','candidate-evaluate':'evaluate'}[action];const run=await api('/api/candidates/'+button.dataset.id+'/'+suffix,{});await refresh();openDetail(run.id);}
   if(action==='candidate-loop'){await api('/api/candidates/'+button.dataset.id+'/autoresearch',{iterations:3});toast('已启动最多 3 轮的 RMSNorm 实验循环');await refresh();render();}
   if(action==='loop-cancel'){await api('/api/loops/'+button.dataset.id+'/cancel',{});toast('已请求停止自动实验');await refresh();render();}
   if(action==='knowledge-doc')await showDocument(button.dataset.path);
  }catch(error){toast(error.message,true);}finally{button.disabled=false;}
 });
 document.addEventListener('submit',async e=>{
  const form=e.target;
  if(!['research-settings','knowledge-search'].includes(form.id))return;
  e.preventDefault();const submit=form.querySelector('button[type=submit]');submit.disabled=true;
  try{
   if(form.id==='research-settings'){
    const data={};for(const name of ['max_cards','vram_gib','interval_hours','minimum_score'])data[name]=Number(form.elements[name].value);
    data.enabled=form.elements.enabled.checked;
    researchState=await api('/api/discovery/settings',data);loadedAt=Date.now();toast('预算已保存，候选已重新筛选');await refresh();render();
   }else{
    knowledgeQuery=form.elements.q.value;knowledgeResults=await api('/api/knowledge/search?q='+encodeURIComponent(knowledgeQuery));render();
   }
  }catch(error){toast(error.message,true);}finally{submit.disabled=false;}
 });
})();
