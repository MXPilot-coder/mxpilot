'use strict';

const icons = {
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  flask:'<path d="M9 3h6m-5 0v7l-6 9a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2l-6-9V3M7.4 15h9.2"/>',
  compass:'<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5L16 8Z"/>',
  chart:'<path d="M4 3v17h17M8 15v-4m5 4V7m5 8V4"/>',
  loop:'<path d="M20 8a8 8 0 0 0-14-3L3 8m0-5v5h5m-4 8a8 8 0 0 0 14 3l3-3m0 5v-5h-5"/>',
  book:'<path d="M12 5C9 2 5 3 3 4v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1Zm0 0v15"/>',
  settings:'<path d="m10 3-.6 2-2 .9-2-.6L3 9l1.6 1.5v2.7L3 15l2.4 3.7 2-.6 2 .9.6 2h4l.6-2 2-.9 2 .6L21 15l-1.6-1.5v-2.7L21 9l-2.4-3.7-2 .6-2-.9L14 3h-4Z"/><circle cx="12" cy="12" r="3"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  arrow:'<path d="M4 12h15m-5-5 5 5-5 5"/>',
  external:'<path d="M13 4h7v7m0-7L10 14M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  play:'<path d="m9 5 11 7-11 7V5Z"/>',
  chip:'<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  shield:'<path d="m12 3 8 4v5c0 4-4 7-8 9-4-2-8-5-8-9V7l8-4Z"/><path d="m8 12 3 3 5-5"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
  file:'<path d="M14 3H5v18h14V8l-5-5Zm0 0v5h5M8 12h8m-8 4h6"/>',
  terminal:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>',
  refresh:'<path d="M20 8a8 8 0 1 0 0 8m0-13v5h-5"/>',
};
const icon = (name, cls='') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]||icons.file}</svg>`;
const esc = text => String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const navItems = [ ['overview','grid','概览'],['experiments','flask','实验台'],['discovery','compass','热门检索'],['automation','terminal','Agent 自动化'],['learning','loop','学习与经验'],['assets','chip','模型资产'],['methods','compass','方法发现'],['evidence','chart','评测证据'],['rsi','loop','自我改进'],['knowledge','book','知识与来源'],['settings','settings','环境与设置'] ];
const modeLabels = {gpu_llm:'真实模型 Prompt Lookup 对照',gpu_rope:'RoPE 算子迁移验证',cpu_smoke:'CPU 流程演练',gpu_benchmark:'C500 算子评测',gpu_triton:'Triton 算子迁移验证',codex:'Codex 迁移规划',agent_rmsnorm:'GPT-6.1 受限算子提案',gpu_candidate:'Agent 候选 C500 评测'};
const statusLabels = {queued:'排队中',running:'执行中',completed:'已完成',failed:'需处理',cancelled:'已取消'};
let learningState=null, state=null, currentPage='overview', filter='all', search='', selectedRun=null, drawerTab='events', currentDetail=null, lastSignature='', polling=false, timer=null, modalFocus=null, drawerFocus=null, researchState=null, knowledgeResults=null, knowledgeQuery='', knowledgeDocument=null;

let sessionState=null;
function idempotencyKey(){return (crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random().toString(16).slice(2)).replace(/[^\w-]/g,'');}
async function ensureSession(){
  if(sessionState)return sessionState;
  try{sessionState=await (await fetch('/api/session')).json();}catch(e){sessionState={token_required:false,authenticated:true};}
  return sessionState;
}
function askToken(){
  return new Promise((resolve,reject)=>{
    openModal(`<form id="token-form"><div class="modal-head"><div><div class="eyebrow">WRITE ACCESS</div><h2>输入访问令牌</h2><p>写操作需要令牌。它保存在浏览器的 HttpOnly Cookie 中，页面脚本读不到。令牌文件在服务端 runtime/access-token。</p></div></div><div class="modal-body"><div class="field"><label for="token-input">访问令牌</label><input id="token-input" name="token" type="password" autocomplete="off" required></div><div id="form-error" class="form-error" role="alert"></div></div><div class="modal-foot"><button type="button" class="button secondary" data-action="token-cancel">取消</button><button class="button primary" type="submit">验证</button></div></form>`,'访问令牌');
    document.getElementById('token-form').addEventListener('submit',async e=>{
      e.preventDefault();
      const r=await fetch('/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:e.target.elements.token.value})});
      if(r.ok){sessionState={token_required:true,authenticated:true};closeModal();resolve();}
      else document.getElementById('form-error').textContent='令牌不正确';
    });
    document.querySelector('[data-action="token-cancel"]').addEventListener('click',()=>{closeModal();reject(new Error('已取消：写操作需要访问令牌'));});
  });
}
async function api(path, data, retried=false){
  if(data!==undefined&&!retried){const s=await ensureSession();if(s.token_required&&!s.authenticated){await askToken();}}
  const r=await fetch(path, data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':idempotencyKey()},body:JSON.stringify(data)});
  if(r.status===401&&data!==undefined&&!retried){sessionState=null;await askToken();return api(path,data,true);}
  const body=await r.json();
  if(!r.ok) throw Object.assign(new Error(body.error||`请求失败 ${r.status}`),{code:body.detail?.code,retryable:!!body.detail?.retryable});
  return body;
}
function toast(message,error=false){
  const root=document.getElementById('toast-root');root.innerHTML=`<div class="toast ${error?'error':''}">${esc(message)}</div>`;
  clearTimeout(timer);timer=setTimeout(()=>root.innerHTML='',4500);
}
function navigate(page){
  if(!navItems.some(n=>n[0]===page)) page='overview';
  if(currentPage!==page){filter='all';search='';}
  currentPage=page;location.hash=page;
  if(['discovery','automation'].includes(page)&&window.loadResearchData)window.loadResearchData(true).then(render).catch(e=>toast(e.message,true));
  if(page==='learning'&&window.loadLearning)window.loadLearning().then(render).catch(e=>toast(e.message,true));
  document.querySelector('.sidebar').classList.remove('open');
  render();
}
function badge(status){return `<span class="pill ${status==='completed'?'success':status==='running'?'running':status==='failed'?'failed':status==='queued'?'queued':'neutral'}"><span class="status-dot ${status==='completed'?'green':status==='running'?'purple':status==='queued'?'amber':''}"></span>${statusLabels[status]||esc(status)}</span>`;}
function scopeName(scope){return {'workflow-only':'CPU 流程证据','measured-gpu':'目标卡实测','agent-output':'Agent 规划'}[scope]||scope;}
function shortTime(value){return value?new Date(value).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):'—';}
function fullTime(value){return value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'尚未开始';}
function duration(run){if(!run.started_at)return '—';let s=Math.max(0,Math.round((new Date(run.finished_at||Date.now())-new Date(run.started_at))/1000));return s<60?`${s}s`:`${Math.floor(s/60)}m ${s%60}s`;}
function envDevice(){return state?.environment?.devices?.[0];}
function titleBlock(title,desc,eyebrow='RESEARCH WORKSPACE',action=''){return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${desc}</p></div>${action||'<div class="heading-note"><span class="status-dot purple"></span> SMALL GPU. REAL EVIDENCE.</div>'}</div>`;}
function empty(title,desc,button=''){return `<div class="empty">${icon('flask')}<strong>${title}</strong><p>${desc}</p>${button}</div>`;}
function environmentCard(){
  const env=state.environment,device=envDevice();
  return `<div class="panel env-card"><div class="env-card-title">${icon('chip')} 实验环境 <span class="pill ${device?'success':'neutral'}" style="margin-left:auto">${state.environment_loading?'采集中':device?'已识别':'未接入'}</span></div><div class="device-display"><div class="device-icon">${icon('chip')}</div><div><strong>${esc(device?.name||'等待目标设备')}</strong><small>${device?`1 个可见设备 · ${device.memory_gib} GiB`:'可先运行 CPU 流程演练'}</small></div></div><div class="env-pair"><span>MACA</span><span>${esc(env?.maca||'待采集')}</span></div><div class="env-pair"><span>PyTorch</span><span title="${esc(env?.packages?.torch)}">${esc(env?.packages?.torch||'待采集')}</span></div><div class="env-pair"><span>队列策略</span><span>1 slot · 串行执行</span></div><div class="memory-bar"><span style="width:${device?Math.min(100,device.memory_gib/64*100):0}%"></span></div><div class="env-note">${device?'显示进程可见配额，不将整卡标称显存视为可用容量。':'设备状态来自现场探测，不预设硬件支持。'}</div></div>`;
}
function agentMini(){
 const label={ready:'已连通',error:'待恢复',running:'连接中',queued:'排队中',untested:'待测试'}[state.agent_status]||'待测试';
 return `<button class="agent-mini" data-action="nav" data-page="settings" style="width:100%;text-align:left"><img src="/mark.svg" alt=""><span><strong>Codex · GPT-6.1</strong><small>迁移规划执行器</small></span><span class="pill ${state.agent_status==='ready'?'success':state.agent_status==='error'?'failed':'neutral'}">${label}</span></button>`;
}
function taskTable(runs,limit){
  const list=limit?runs.slice(0,limit):runs;
  if(!list.length)return `<div class="panel">${state.runs.length?empty('没有匹配的实验','调整状态筛选或搜索关键词，再查看已有实验。'):empty('第一个实验，从这里开始','运行 CPU 演练，或在目标卡上建立真实的算子基线。',`<button class="button secondary" data-action="new">${icon('plus')} 创建实验</button>`)}</div>`;
  return `<div class="panel"><div style="overflow:auto"><table class="task-table"><thead><tr><th>实验 / 方法</th><th>状态</th><th class="hide-mobile">执行模式</th><th class="hide-medium">用时</th><th class="hide-mobile">创建时间</th><th></th></tr></thead><tbody>${list.map(r=>`<tr data-action="detail" data-id="${r.id}" tabindex="0" role="button" aria-label="查看 ${esc(r.title)}"><td><div class="task-title"><div class="task-symbol">${icon(r.mode==='codex'?'terminal':'flask')}</div><div><strong>${esc(r.title)}</strong><small>${r.id} · ${esc(r.method)}</small></div></div></td><td>${badge(r.status)}</td><td class="hide-mobile muted">${modeLabels[r.mode]}</td><td class="hide-medium mono muted">${duration(r)}</td><td class="hide-mobile mono muted">${shortTime(r.created_at)}</td><td class="muted">${icon('arrow')}</td></tr>`).join('')}</tbody></table></div><div class="table-bottom">${icon('shield')} 结果由独立评测器生成，完整日志与原始样本随实验保存。</div></div>`;
}
function methodCard(m,large=false){
  const glyph={ngram:'N↗',eagle3:'E₃',dflash:'D⚡',rmsnorm:'Rₙ'}[m.id];
  const measured=state.runs.some(r=>r.method===m.id&&r.scope==='measured-gpu'&&r.status==='completed');
  return `<article class="method-card ${large?'large':''}"><div class="method-card-top"><span class="method-icon ${m.color}">${glyph}</span><span class="pill source">${m.priority} · ${m.category}</span></div><h3>${esc(m.name)}</h3><p>${esc(large?m.description:m.title)}</p>${large?`<div class="tags">${m.tags.map(t=>`<span class="tag">${t}</span>`).join('')}</div>`:''}<div class="method-meta"><span>${icon('chip')} ${m.cards}</span><span>迁移难度 · ${m.difficulty}</span><span>${measured?'已有实测':'待实测'}</span></div><div class="method-bottom"><a href="${m.url}" target="_blank" rel="noopener noreferrer">${m.source} ↗</a><button class="text-link" data-action="method" data-method="${m.id}">创建实验 ${icon('arrow')}</button></div></article>`;
}
function illustration(){return `<div class="hero-illustration" aria-hidden="true"><svg viewBox="0 0 440 255"><g fill="none" stroke="#d4c7e3" stroke-width="1"><ellipse cx="235" cy="132" rx="133" ry="79" transform="rotate(-26 235 132)"/><ellipse cx="235" cy="132" rx="133" ry="79" transform="rotate(28 235 132)"/><path d="M59 160h47m259-72h42M120 32v22m212 147v22" stroke-dasharray="3 4"/></g><g fill="#d5c5e5"><circle cx="103" cy="138" r="4"/><circle cx="291" cy="37" r="4"/><circle cx="356" cy="172" r="4"/><circle cx="165" cy="206" r="3"/></g><g transform="translate(183 78)"><rect x="4" y="12" width="98" height="98" rx="29" fill="#d9c9eb" opacity=".6"/><path d="M52 0c13 0 13 27 20 33s33 7 33 20-27 13-33 20-7 33-20 33-13-27-20-33S-1 66-1 53s27-13 33-20S39 0 52 0Z" fill="#b59ad5"/><path d="M32 48h7m25 0h7" stroke="#73518c" stroke-width="5" stroke-linecap="round"/><path d="M42 65q10 10 20 0" fill="none" stroke="#73518c" stroke-width="3" stroke-linecap="round"/><path d="m80 10 7-11m11 27 13-4" stroke="#bba3d3" stroke-width="2" stroke-linecap="round"/></g><g transform="translate(70 66)"><rect width="81" height="34" rx="7" fill="#faf7fd" stroke="#e0d6e9"/><path d="m13 18 5 5 9-11" fill="none" stroke="#b29cc5" stroke-width="1.5"/><text x="36" y="21" fill="#b29cc5" font-family="monospace" font-size="9">PORT</text></g><g transform="translate(315 115)"><rect width="81" height="34" rx="7" fill="#faf7fd" stroke="#e0d6e9"/><rect x="12" y="10" width="14" height="14" rx="3" fill="none" stroke="#ac95c1"/><path d="M16 13v8m4-8v8" stroke="#ac95c1"/><text x="35" y="21" fill="#b29cc5" font-family="monospace" font-size="9">EVAL</text></g><g transform="translate(130 190)"><rect width="88" height="33" rx="7" fill="#faf7fd" stroke="#e0d6e9"/><path d="M13 19v-7m5 7v-3m5 3V9" stroke="#b29cc5" stroke-width="1.5"/><text x="34" y="21" fill="#b29cc5" font-family="monospace" font-size="9">LEARN</text></g><text x="340" y="51" fill="#baa8c9" font-family="monospace" font-size="8">01 → ∞</text><path d="M390 191v10m-5-5h10M85 208v8m-4-4h8" stroke="#cfbddd" stroke-width="1.5"/></svg></div>`;}
function overview(){
  const runs=state.runs, gpu=runs.filter(r=>r.status==='completed'&&r.scope==='measured-gpu'), unresolved=state.proposals.filter(p=>p.status!=='retest_passed'&&p.domain!=='infrastructure');
  return titleBlock('研究概览','把值得复现的方法，变成有证据的实验。')+
  `<section class="hero"><div class="hero-copy"><div class="hero-eyebrow"><span class="status-dot purple"></span> YOUR NEXT EXPERIMENT STARTS HERE</div><h2>让好方法，<br>在沐曦上发生。</h2><p>从一张卡开始，探索推理优化的下一种可能。<br>让迁移、评测和每一次改进，形成可追溯的闭环。</p><div class="hero-actions"><button class="button primary" data-action="new">${icon('plus')} 开始一个实验</button><button class="text-link" data-action="nav" data-page="methods">发现值得迁移的方法 ${icon('arrow')}</button></div></div>${illustration()}<span class="hero-version">METAX RESEARCH WORKBENCH / 0.1</span></section>`+
  `<div class="stat-grid">${[
    ['累计实验',runs.length,'flask',`${runs.filter(r=>r.status==='completed').length} 个已完成 · ${runs.filter(r=>r.status==='running'||r.status==='queued').length} 个队列中`,'次'],
    ['目标卡实测',gpu.length,'chip','只统计已完成的 GPU 评测','次'],
    ['方法候选',state.methods.length,'compass','人工精选 · 公开来源可追溯','项'],
    ['待改进项',unresolved.length,'loop',unresolved.length?'失败证据已生成修复假设':'等待真实实验反馈','项'],
  ].map(([label,n,i,foot,unit])=>`<div class="stat-card"><div class="stat-label">${label}${icon(i)}</div><div class="stat-value">${String(n).padStart(2,'0')}<small>${unit}</small></div><div class="stat-foot"><span class="status-dot ${i==='loop'&&n?'amber':'purple'}"></span>${foot}</div></div>`).join('')}</div>`+
  `<div class="overview-columns"><section><div class="section-heading"><h2>最近实验 <small>LIVE</small></h2><button class="text-link" data-action="nav" data-page="experiments">全部实验 ${icon('arrow')}</button></div>${taskTable(runs,4)}</section><aside class="overview-side">${environmentCard()}${agentMini()}</aside></div>`+
  `<section class="recommended"><div class="section-heading"><h2>从这些方法开始 <small>CURATED</small></h2><button class="text-link" data-action="nav" data-page="methods">查看方法库 ${icon('arrow')}</button></div><div class="recommend-grid">${[state.methods[0],state.methods[3],state.methods[2]].map(m=>methodCard(m)).join('')}</div></section>`;
}
function experiments(){
  let runs=state.runs.filter(r=>(filter==='all'||r.status===filter)&&(!search||[r.title,r.id,r.method].join(' ').toLowerCase().includes(search.toLowerCase())));
  return titleBlock('实验台','一个任务、一份契约、一条可以复盘的执行轨迹。','EXPERIMENTS',`<button class="button primary" data-action="new">${icon('plus')} 新建实验</button>`)+
  `<div class="toolbar"><div class="segmented">${[['all','全部'],['running','执行中'],['completed','已完成'],['failed','需处理'],['queued','排队中']].map(([id,label])=>`<button class="segment ${filter===id?'active':''}" data-action="filter" data-filter="${id}">${label}</button>`).join('')}</div><label class="search-box">${icon('search')}<input id="search-input" placeholder="搜索实验、方法或 ID" value="${esc(search)}" aria-label="搜索实验"></label></div><div id="filtered-content">${taskTable(runs)}</div><p class="note-bottom">已接入真实模型 Prompt Lookup A/B 对照、C500 RMSNorm 与 RoPE 实测。真实模型任务从「模型资产」提交；vLLM-MetaX 服务适配仍需独立环境验证。</p>`;
}
function methodsPage(){
 const methods=state.methods.filter(m=>(filter==='all'||m.category===filter)&&(!search||[m.name,m.description,...m.tags].join(' ').toLowerCase().includes(search.toLowerCase())));
 return titleBlock('方法发现','优先寻找少卡可复现、收益条件清晰的优化方法。','METHOD DISCOVERY')+
 `<div class="callout">${icon('info')}<span><strong>先审视条件，再复现收益。</strong> 候选来自公开项目的人工精选，不是实时热榜。上游性能数字不会直接成为沐曦验收目标；每个方法都需在当前软硬件上重新验证。</span></div><div class="toolbar"><div class="segmented">${['all','推测解码','算子优化'].map(id=>`<button class="segment ${filter===id?'active':''}" data-action="filter" data-filter="${id}">${id==='all'?'全部方法':id}</button>`).join('')}</div><label class="search-box">${icon('search')}<input id="search-input" placeholder="搜索方法、关键词" value="${esc(search)}" aria-label="搜索方法"></label></div><div id="filtered-content" class="full-grid">${methods.length?methods.map(m=>methodCard(m,true)).join(''):empty('没有匹配的方法','试试其他关键词。')}</div>`;
}
function resultChart(result){
 if(!result?.cases?.length)return '';
 if(result.benchmark_type==='llm-prompt-lookup')return `<div class="llm-result">${result.groups?`<div class="callout"><span>复制类 ${result.groups.copy_friendly?.geometric_mean_speedup.toFixed(3)??'—'}× · 非复制类 ${result.groups.non_copy?.geometric_mean_speedup.toFixed(3)??'—'}×。组内几何平均，需结合各任务结果。</span></div>`:''}${result.cases.map(c=>`<article><strong>${esc(c.case_id)} · ${c.speedup.toFixed(2)}×</strong><p>${c.input_tokens} 输入 / ${c.output_tokens} 输出 token · 接受率 ${c.acceptance_rate===null?'无提案':(c.acceptance_rate*100).toFixed(1)+'%'}</p><div class="llm-metrics">${[['TTFT ms','ttft_ms_median'],['TPOT ms','tpot_ms_median'],['输出 token/s','output_tokens_per_second_median'],['峰值 allocated GiB','peak_allocated_gib_median']].map(([label,k])=>`<div><span>${label}</span><strong>${c.baseline[k]?.toFixed(2)??'—'} → ${c.candidate[k]?.toFixed(2)??'—'}</strong></div>`).join('')}</div></article>`).join('')}<p class="tiny muted">左为 greedy，右为 Prompt Lookup；本地生成计时，含 streamer，辅助 token 成组交付。</p></div>`;
 const max=Math.max(...result.cases.flatMap(c=>[c.baseline_median_ms,c.candidate_median_ms]));
 return `<div class="chart-area"><div class="chart-legend"><span><i></i> PyTorch expression</span><span><i></i> ${result.port?'MetaX Triton':'Native RMSNorm'}</span></div>${result.cases.map(c=>`<div class="chart-row"><span class="chart-case">${c.shape.join(' × ')}</span><div class="chart-bars"><div class="bar" style="width:${Math.max(1,c.baseline_median_ms/max*100)}%" title="baseline ${c.baseline_median_ms.toFixed(4)} ms"></div><div class="bar candidate" style="width:${Math.max(1,c.candidate_median_ms/max*100)}%" title="candidate ${c.candidate_median_ms.toFixed(4)} ms"></div></div><span class="chart-speed">${c.speedup.toFixed(2)}×</span></div>`).join('')}<p class="tiny muted">同步 host wall time · median · 越短越好</p></div>`;
}
function evidencePage(){
 const runs=state.runs.filter(r=>r.status==='completed');
 return titleBlock('评测证据','从结论回到样本，从样本回到环境。','EVIDENCE & RESULTS')+
 `<div class="callout">${icon('shield')}<span>当前结果均为 <strong>recorded / 未审阅</strong>。CPU 流程、Agent 计划与目标卡实测分别标记；评测通过不会自动升级为 verified。</span></div>`+
 (runs.length?`<div class="evidence-grid">${runs.map(r=>`<article class="panel evidence-card"><div class="scope-label"><span class="status-dot ${r.scope==='measured-gpu'?'green':'purple'}"></span>${scopeName(r.scope)}<span style="margin-left:auto">${shortTime(r.finished_at)}</span></div><h3 style="margin-top:16px">${esc(r.title)}</h3>${r.scope==='measured-gpu'?`<div class="result-number">${r.result.speedup.toFixed(2)}×<small>几何平均相对速度</small></div>${resultChart(r.result)}`:r.scope==='workflow-only'?`<div class="result-number">${r.result.tokens_checked.toLocaleString()}<small>tokens 一致</small></div>`:`<div class="result-number" style="font-size:23px">GPT-6.1<small>迁移计划</small></div>`}<p>${esc(r.result.conclusion)}</p><div class="method-bottom"><span class="pill neutral">recorded · 待审阅</span><div style="display:flex;gap:15px"><button class="text-link" data-action="detail" data-id="${r.id}" data-tab="result">查看证据 ${icon('arrow')}</button><a class="text-link" href="/api/runs/${r.id}/export" download>${icon('download')}</a></div></div></article>`).join('')}</div>`:`<div class="panel">${empty('真实证据，来自真实实验','先完成一次 CPU 演练或 C500 评测，结果会自动出现在这里。',`<button class="button secondary" data-action="new">创建实验 ${icon('arrow')}</button>`)}</div>`);
}
function rsiPage(){
 return titleBlock('自我改进','让失败成为下一轮实验的起点。','RECURSIVE SELF-IMPROVEMENT')+
 `<div class="rsi-intro"><div><h2>改进，从可复现的失败开始。</h2><p>捕获错误，形成有边界的修复假设，再以相同契约复测。当前 RSI 为规则归因与显式复测；尚不自动改写 Agent 或评测器。</p></div><div class="rsi-loop"><span>OBSERVE</span>→<span>HYPOTHESIZE</span>→<span>RETEST</span></div></div>`+
 (state.proposals.length?(()=>{const infra=state.proposals.filter(p=>p.domain==='infrastructure');return (infra.length?`<div class="callout">${icon('info')}<span><strong>${infra.length} 条记录属于环境故障</strong>（网关拒绝、评测器文件变动等），不是迁移结论。它们已合并到「学习与经验」页的环境故障列表；原始证据保留在下方折叠区。</span></div>`:'')+state.proposals.filter(p=>p.domain!=='infrastructure').map(p=>`<article class="panel proposal-card"><div class="proposal-top"><h3>${icon('loop')} ${esc(p.title)}</h3><span class="pill ${p.status==='retest_passed'?'success':p.status==='retesting'?'running':'queued'}">${{proposed:'待处理',retesting:'复测已提交',retest_passed:'复测通过'}[p.status]||p.status}</span></div><p>${esc(p.hypothesis)}</p><div class="proposal-evidence">${esc(p.evidence.slice(-950))}</div><div class="tags">${p.regression.map(t=>`<span class="tag">${esc(t)}</span>`).join('')}</div><div class="proposal-footer"><span class="mono">${esc(p.run_id)} · ${p.attempts.length} / 3 次复测${p.revisions?.length?` · ${p.revisions.length} 次修订`:''}</span><div style="display:flex;gap:15px;flex-wrap:wrap"><button class="text-link" data-action="detail" data-id="${p.run_id}">原实验</button><button class="text-link" data-action="revise" data-id="${p.id}">修改假设</button><button class="button secondary small" data-action="retry" data-id="${p.id}" ${['retest_passed','retesting'].includes(p.status)||p.attempts.length>=3?'disabled':''}>${icon('refresh')} 同契约复测</button></div></div></article>`).join('')+(infra.length?`<details class="panel asset-register"><summary>环境故障原始记录 · ${infra.length}</summary>${infra.map(p=>`<article class="proposal-card"><div class="proposal-top"><h3>${esc(p.title)}</h3><span class="pill neutral">${esc(p.domain_category||p.category)}</span></div><div class="proposal-evidence">${esc((p.evidence||'').slice(-500))}</div><div class="proposal-footer"><span class="mono">${esc(p.run_id)}</span></div></article>`).join('')}</details>`:'');})():`<div class="panel">${empty('暂无失败记录','实际任务失败时，这里会保存错误证据、修复假设与回归条件。')}</div>`);
}
function knowledgePage(){
 return titleBlock('知识与来源','好结论，需要找得到来路。','KNOWLEDGE & PROVENANCE')+
 `<div class="environment-banner"><p><strong>Macawiki 本地快照${state.knowledge?'已接入':'待接入'}</strong><br>${state.knowledge?`${state.knowledge.files.length} 个文档 · commit ${esc(state.knowledge.commit.slice(0,12))} · 随迁移任务注入上下文`:'暂未加载本地知识；公开入口仍可访问'}</p><a href="https://gitlink.org.cn/ccf-ai-infra/macawiki" target="_blank" rel="noopener noreferrer" class="text-link">查看源仓库 ${icon('external')}</a></div>`+
 `<div class="source-intro"><p>方法依据、迁移知识与产品参考分别注明用途。</p><span class="pill source">${state.sources.length} 个公开入口</span></div><div class="knowledge-grid">${state.sources.map(s=>`<article class="panel source-card"><span class="scope-label">${esc(s.type)}</span><h3>${esc(s.name)}</h3><p>${esc(s.description)}</p><div class="source-card-bottom"><span>${esc(s.role)}</span><a class="text-link" href="${s.url}" target="_blank" rel="noopener noreferrer">原始来源 ${icon('external')}</a></div></article>`).join('')}</div><div class="callout" style="margin-top:24px">${icon('book')}<span>Macawiki 规定的环境、构建、正确性、计时与可比性门禁，已转化为本工作台的实验契约。其历史 C500 结果不作为当前机器的实测结果。</span></div>`;
}
function settingsPage(){
 const env=state.environment,d=envDevice();
 return titleBlock('环境与设置','实际探测能力，明确每一次实验的边界。','ENVIRONMENT & EXECUTOR',`<button class="button secondary" data-action="refresh-env">${icon('refresh')} ${state.environment_loading?'采集中…':'重新采集环境'}</button>`)+
 `<div class="environment-banner"><p><strong>紫色 Clawd · MetaX Purple</strong><br>查看原版 Claude Code 的本机主题实录与可安装配置。迁移评测仍使用下方的 Codex 执行器。</p><a href="/terminal.html" target="_blank" rel="noopener noreferrer" class="text-link">查看终端形象 ${icon('external')}</a></div><div class="settings-grid"><section class="panel settings-panel"><h2>Codex 执行器</h2><div class="device-display"><img src="/mark.svg" width="40" height="40" alt=""><div><strong>GPT-6.1</strong><small>指定模型 · 不自动替换</small></div></div><div class="setting-row"><span>执行方式</span><span>Codex CLI · 非交互</span></div><div class="setting-row"><span>模型标识</span><span class="mono">gpt-6.1</span></div><div class="setting-row"><span>权限范围</span><span>只读迁移规划</span></div><div class="setting-row"><span>单次预算</span><span>180 秒 · 单槽队列</span></div><div class="setting-row"><span>连接状态</span><span>${{ready:'最近调用成功',error:'最近调用失败，查看任务日志',untested:'尚未测试',running:'任务执行中',queued:'任务排队中'}[state.agent_status]}</span></div><p>使用工作站已有的 Codex 认证配置。页面不接收、不保存也不展示 API 密钥。点击测试将提交真实 GPT-6.1 请求。</p><button class="button primary" data-action="connect">${icon('terminal')} 测试 GPT-6.1 连接</button></section><section class="panel settings-panel"><h2>目标硬件</h2><div class="device-display"><div class="device-icon">${icon('chip')}</div><div><strong>${esc(d?.name||'未发现目标卡')}</strong><small>${d?`${d.memory_gib} GiB 进程可见显存`:'仍可运行 CPU 演练'}</small></div></div>${[['MACA',env?.maca],['驱动',env?.driver],['Python',env?.python],['环境指纹',env?.fingerprint],['采集时间',env?.captured_at?fullTime(env.captured_at):null]].map(([k,v])=>`<div class="setting-row"><span>${k}</span><span class="mono">${esc(v||'未采集')}</span></div>`).join('')}<p>设备能力来自实际探测。CUDA 命名空间是兼容层接口，不表示此设备为 NVIDIA GPU。</p>${state.environment_error?`<p class="form-error">${esc(state.environment_error)}</p>`:''}</section><section class="panel settings-panel"><h2>软件栈</h2><table class="package-table">${Object.entries(env?.packages||{}).map(([k,v])=>`<tr><td>${esc(k)}</td><td>${esc(v||'未安装')}</td></tr>`).join('')}</table></section><section class="panel settings-panel"><h2>首版执行边界</h2><div class="guide-box"><p>本地运行的真实功能：</p><ol><li>N-gram 合成目标的逐 token 正确性验证</li><li>C500 RMSNorm 同环境基线与候选计时</li><li>GPT-6.1 只读迁移规划与执行日志</li><li>失败归因、有限复测与证据导出</li></ol><p>已接入自动公开源检索、预算筛选与完整 Macawiki。算子候选使用受限参数生成代码；已接入 Transformers 真实模型 Prompt Lookup 对照与 RoPE；任意仓库代码自动修改、vLLM-MetaX 服务适配尚未完成。RSI 不会修改验收规则。</p></div></section></div>`;
}
function render(){
 if(!state)return;
 document.getElementById('navigation').innerHTML=navItems.map(([id,i,label],idx)=>`${idx===5?'<div class="nav-divider"></div>':''}<button class="nav-button ${id===currentPage?'active':''}" data-action="nav" data-page="${id}" ${id===currentPage?'aria-current="page"':''}>${icon(i)}<span>${label}</span>${id==='rsi'&&state.proposals.filter(p=>p.status!=='retest_passed'&&p.domain!=='infrastructure').length?`<span class="nav-count">${state.proposals.filter(p=>p.status!=='retest_passed'&&p.domain!=='infrastructure').length}</span>`:''}</button>`).join('');
 document.getElementById('breadcrumb-title').textContent=navItems.find(n=>n[0]===currentPage)?.[2]||'概览';
 const renderers={overview,experiments,discovery:()=>window.renderDiscoveryPage(),automation:()=>window.renderAutomationPage(),learning:()=>window.renderLearningPage(),assets:()=>window.renderAssetsPage(),methods:methodsPage,evidence:evidencePage,rsi:rsiPage,knowledge:()=>window.renderKnowledgePage(knowledgePage),settings:settingsPage};
 document.getElementById('main-content').innerHTML=renderers[currentPage]();
 document.getElementById('footer-status').textContent=state.active_id?'● 实验执行中':state.environment_loading?'● 采集环境中':'● 工作台已连接';
 document.title=`${navItems.find(n=>n[0]===currentPage)?.[2]} · MXPilot`;
}
async function refresh(){
 if(polling)return;polling=true;
 try{
  const next=await api('/api/state');
  if(['discovery','automation'].includes(currentPage)&&window.loadResearchData)await window.loadResearchData();
  if(currentPage==='learning'&&window.loadLearning)await window.loadLearning();
  const signature=JSON.stringify([next,currentPage==='discovery'?researchState:null,currentPage==='learning'?learningState:null]);
  state=next;
  if(signature!==lastSignature){
    lastSignature=signature;
    if(document.activeElement?.id!=='search-input'&&!document.activeElement?.closest('#asset-register,#research-settings,#knowledge-search,#automation-form')) render();
  }
  if(selectedRun)await refreshDetail();
 }catch(e){if(!state)document.getElementById('main-content').innerHTML=`<div class="error-state"><h2>工作台暂未连接</h2><p>${esc(e.message)}<br>请确认本地服务已启动。</p><button class="button secondary" data-action="reload">重新连接</button></div>`;}
 finally{polling=false;}
}
function openModal(content,label){
 modalFocus=document.activeElement;
 document.getElementById('modal-root').innerHTML=`<div class="modal-overlay"><section class="modal" role="dialog" aria-modal="true" aria-label="${label||(content.startsWith('<form')?'创建实验':'使用指南')}">${content}</section></div>`;
 document.body.style.overflow='hidden';
 setTimeout(()=>document.querySelector('.modal input,.modal button')?.focus(),0);
}
function closeModal(){document.getElementById('modal-root').innerHTML='';document.body.style.overflow=selectedRun?'hidden':'';modalFocus?.focus();}
function newTask(method='ngram',mode){
 mode=mode||(method==='rope'?'gpu_rope':method==='rmsnorm'?'gpu_triton':method==='ngram'?'cpu_smoke':'codex');
 openModal(`<form id="new-task-form"><div class="modal-head"><div><div class="eyebrow">NEW EXPERIMENT</div><h2>下一次实验，开始了。</h2><p>先固定目标与执行范围，结果由评测器独立记录。</p></div><button type="button" class="icon-button" data-action="close-modal" aria-label="关闭">${icon('close')}</button></div><div class="modal-body"><div class="field"><label for="task-title">实验名称</label><input id="task-title" name="title" maxlength="120" placeholder="例如：C500 推测解码可行性验证" autocomplete="off"></div><div class="form-grid"><div class="field"><label for="task-mode">执行模式</label><select id="task-mode" name="mode">${Object.entries(modeLabels).filter(([id])=>!['agent_rmsnorm','gpu_candidate','gpu_llm'].includes(id)).map(([id,label])=>`<option value="${id}" ${mode===id?'selected':''}>${label}</option>`).join('')}</select></div><div class="field"><label for="task-method">目标方法</label><select id="task-method" name="method">${state.methods.map(m=>`<option value="${m.id}" ${m.id===method?'selected':''}>${m.name}</option>`).join('')}</select></div></div><div class="field"><label for="task-objective">目标与约束 <span class="muted">（可选）</span></label><textarea id="task-objective" name="objective" maxlength="4000" placeholder="描述希望复现的能力、目标模型、显存与正确性要求…"></textarea></div><div class="mode-info" id="mode-info"></div><div id="form-error" class="form-error" role="alert"></div></div><div class="modal-foot"><button type="button" class="button secondary" data-action="close-modal">取消</button><button class="button primary" id="submit-task" type="submit">${icon('play')} 提交实验</button></div></form>`);
 updateModeInfo();
}
function updateModeInfo(){
 const mode=document.getElementById('task-mode').value,m=document.getElementById('task-method');
 if(mode==='cpu_smoke')m.value='ngram';
 if(mode==='gpu_benchmark'||mode==='gpu_triton')m.value='rmsnorm';
 if(mode==='gpu_rope')m.value='rope';
 m.disabled=mode!=='codex';
 document.getElementById('mode-info').textContent={gpu_rope:'MetaX Triton RoPE · 12 组边界检查与 3 组 shape 同机交错计时，固定 split-half 与预计算 cos/sin 契约。',cpu_smoke:'CPU 演练 · 24 组 seed / 3,072 tokens。验证合成目标下的接受与回退，不运行 LLM，不报告性能收益。',gpu_benchmark:'真实 C500 · RMSNorm / FP16 / 3 组 shape。先验证正确性，再交错计时，保存 30 组原始样本。',gpu_triton:'真实 Triton 算子迁移 · 使用本机 MetaX 后端编译 RMSNorm，完成 FP16 正确性与 3 组 shape 计时。首次编译最长 240 秒。',codex:'真实 Codex CLI · gpt-6.1 · 最长 180 秒。仅生成迁移计划，不执行迁移或硬件评测；需要已配置且可用的模型网关。'}[mode];
}
async function submitTask(form){
 const button=document.getElementById('submit-task');button.disabled=true;
 const method=document.getElementById('task-method').value;
 const data=Object.fromEntries(new FormData(form));data.method=method;
 try{const run=await api('/api/runs',data);closeModal();toast('实验已进入队列');await refresh();openDetail(run.id);}
 catch(e){document.getElementById('form-error').textContent=e.message;button.disabled=false;}
}
function guide(){openModal(`<div class="modal-head"><div><div class="eyebrow">FIRST EXPERIMENT</div><h2>欢迎来到 MXPilot。</h2><p>一张卡，也可以开始严谨的迁移研究。</p></div><button class="icon-button" data-action="close-modal" aria-label="关闭">${icon('close')}</button></div><div class="modal-body guide-body"><h3>01 · 先跑通流程</h3><p>新建 CPU 流程演练，查看 N-gram 在合成目标上的 token 对照、原始日志与结果。此模式不提供性能结论。</p><h3>02 · 建立目标卡证据</h3><p>在「环境与设置」确认设备，再提交 C500 RMSNorm 评测。打开「评测证据」查看相对计时并导出 JSON。</p><h3>03 · 让 Agent 理解迁移任务</h3><p>为 EAGLE-3 或 DFlash 创建 Codex 迁移规划，使用固定的 GPT-6.1。连接失败时，RSI 会保留错误与复测入口。</p><h3>04 · 从失败中迭代</h3><p>先根据修复假设处理环境或代码问题，再提交同契约复测。当前不自动改写评测器，也不自动将知识标为 verified。</p></div><div class="modal-foot"><button class="button primary" data-action="close-modal">开始探索 ${icon('arrow')}</button></div>`);}
function reviseProposal(id){
 const p=state.proposals.find(p=>p.id===id);if(!p)return;
 openModal(`<form id="revise-form" data-id="${id}"><div class="modal-head"><div><div class="eyebrow">REFINE THE HYPOTHESIS</div><h2>修订下一步假设</h2><p>保留历史版本，不改变原始实验或评测规则。</p></div><button type="button" class="icon-button" data-action="close-modal" aria-label="关闭">${icon('close')}</button></div><div class="modal-body"><div class="field"><label for="repair-hypothesis">可检验的修复假设</label><textarea id="repair-hypothesis" name="hypothesis" minlength="10" maxlength="2000" required style="min-height:160px">${esc(p.hypothesis)}</textarea><small>复测会携带本轮修订作为上下文。执行模式、方法与正确性门禁保持原契约。</small></div><div id="form-error" class="form-error" role="alert"></div></div><div class="modal-foot"><button type="button" class="button secondary" data-action="close-modal">取消</button><button class="button primary" type="submit">保存修订 ${icon('check')}</button></div></form>`,'修订假设');
}
async function openDetail(id,tab='events'){
 drawerFocus=document.activeElement;selectedRun=id;drawerTab=tab;
 document.body.style.overflow='hidden';
 document.getElementById('drawer-root').innerHTML='<div class="drawer-overlay" data-action="close-drawer"></div><section class="drawer" role="dialog" aria-modal="true" aria-label="实验详情"><div class="initial-loading">正在读取实验…</div></section>';
 await refreshDetail(true);
 document.querySelector('.drawer [data-action="close-drawer"]')?.focus();
}
function closeDrawer(){selectedRun=null;currentDetail=null;document.getElementById('drawer-root').innerHTML='';document.body.style.overflow='';drawerFocus?.focus();}
async function refreshDetail(force=false){
 const id=selectedRun;
 try{
  const detail=await api('/api/runs/'+id);
  if(id!==selectedRun)return;
  if(force||JSON.stringify(detail)!==JSON.stringify(currentDetail)){
   const scroll=document.querySelector('.drawer-content')?.scrollTop||0;
   currentDetail=detail;renderDrawer();
   const el=document.querySelector('.drawer-content');if(el)el.scrollTop=scroll;
  }
 }catch(e){toast(e.message,true);closeDrawer();}
}
function renderDrawer(){
 const r=currentDetail.run,events=currentDetail.events;
 let content='';
 if(drawerTab==='events'){
   const stages=['环境','正确性','计时','证据'];
   const stagesDone=events.map(e=>e.stage);
   content=`<div class="stage-track">${stages.map((s,i)=>`<span class="stage-step ${stagesDone.includes(['environment','correctness','timing','evidence'][i])?'done':''}">${String(i+1).padStart(2,'0')} · ${s}</span>`).join('')}</div>`+
    events.map(e=>`<div class="event ${e.level}"><span class="event-pin"></span><div class="event-body"><div class="event-meta"><span>${esc(e.stage.toUpperCase())}</span><time>${shortTime(e.at)}</time></div><div class="event-message">${esc(e.message)}</div></div></div>`).join('');
   if(r.status==='queued')content='<div class="callout">'+icon('clock')+'<span>任务正在等待单槽执行器。排队时间不计入本轮执行预算；前序任务完成后自动开始。</span></div>'+content;
   if(r.status==='running')content+='<div class="event"><span class="event-pin loading-pulse"></span><div class="event-message">进程执行中，等待新事件…</div></div>';
 }else if(drawerTab==='result'){
   content=r.result?`<div class="result-summary"><div class="scope-label">${scopeName(r.scope)} · recorded · 未审阅</div><h3 style="margin-top:15px">${esc(r.result.conclusion)}</h3>${resultChart(r.result)}${r.result.plan?`<div class="event-message">${esc(r.result.plan)}</div>`:''}</div><div class="report-label"><span>原始结果 JSON</span><a href="/api/runs/${r.id}/export" download class="text-link">导出完整报告 ${icon('download')}</a></div><pre class="code-block">${esc(JSON.stringify(r.result,null,2))}</pre>`:r.error?`<div class="callout warning">${icon('info')}<span>本次执行未生成有效结果。错误已保存在 RSI，未登记性能收益。</span></div><pre class="code-block">${esc(r.error)}</pre><button class="button secondary" data-action="drawer-rsi">查看改进建议 ${icon('arrow')}</button>`:empty('等待实验产物','任务完成后，这里会展示评测器生成的原始结果。');
 }else{
   const contract={id:r.id,method:r.method,mode:r.mode,objective:r.objective||'使用该模式的固定验证契约',model:r.model||r.asset?.model_id||'not-applicable',asset_id:r.asset_id||null,asset_manifest_sha256:r.asset?.manifest_sha256||null,llm_profile:r.llm_profile||null,prompt_suite_sha256:r.prompt_suite_sha256||null,rope_config:r.rope_config||null,budget_seconds:r.budget_seconds,scope:r.scope,parent_id:r.parent_id,repair_context:r.repair_context||null,created_at:r.created_at,started_at:r.started_at,finished_at:r.finished_at,evaluator_policy:'controller-owned / hash checked',verification:'recorded; reviewed=false'};
   content=`<div class="callout">${icon('shield')}<span>本轮任务契约已冻结。复测会创建新实验，并保留与原实验的关联。</span></div><pre class="code-block">${esc(JSON.stringify(contract,null,2))}</pre>`;
 }
 document.getElementById('drawer-root').innerHTML=`<div class="drawer-overlay" data-action="close-drawer"></div><section class="drawer" role="dialog" aria-modal="true" aria-label="实验详情"><div class="drawer-head"><div class="drawer-top">${badge(r.status)}<button class="icon-button" data-action="close-drawer" aria-label="关闭实验详情">${icon('close')}</button></div><div class="drawer-title"><h2>${esc(r.title)}</h2><p>${r.id} · ${modeLabels[r.mode]} · ${duration(r)}</p></div><div class="drawer-actions"><a class="button secondary small" href="/api/runs/${r.id}/export" download>${icon('download')} 导出报告</a><a class="button secondary small" href="/api/runs/${r.id}/artifacts" download>${icon('file')} 实验产物</a>${['running','queued'].includes(r.status)?`<button class="button danger small" data-action="cancel" data-id="${r.id}">停止实验</button>`:''}</div></div><div class="drawer-tabs">${[['events','执行轨迹'],['result','评测结果'],['contract','任务契约']].map(([id,label])=>`<button class="drawer-tab ${drawerTab===id?'active':''}" data-action="drawer-tab" data-tab="${id}">${label}</button>`).join('')}</div><div class="drawer-content">${content}</div></section>`;
}

document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-action]');
 if(!button)return;
 const {action}=button.dataset;
 try{
  if(action==='nav')navigate(button.dataset.page);
  else if(action==='new')newTask();
  else if(action==='method')newTask(button.dataset.method);
  else if(action==='filter'){filter=button.dataset.filter;render();}
  else if(action==='detail')openDetail(button.dataset.id,button.dataset.tab||'events');
  else if(action==='close-modal')closeModal();
  else if(action==='close-drawer')closeDrawer();
  else if(action==='drawer-tab'){drawerTab=button.dataset.tab;renderDrawer();}
  else if(action==='drawer-rsi'){closeDrawer();navigate('rsi');}
  else if(action==='cancel'){await api('/api/runs/'+button.dataset.id+'/cancel',{});toast('已请求停止实验');await refresh();}
  else if(action==='refresh-env'){await api('/api/environment/refresh',{});toast('正在重新采集环境');await refresh();}
  else if(action==='retry'){button.disabled=true;const run=await api('/api/proposals/'+button.dataset.id+'/retry',{});toast('复测已进入队列');await refresh();openDetail(run.id);}
  else if(action==='revise')reviseProposal(button.dataset.id);
  else if(action==='connect'){const run=await api('/api/runs',{mode:'codex',method:'ngram',title:'GPT-6.1 连接与迁移规划检查',objective:'先确认模型能响应，再提供最小 N-gram 迁移计划。'});await refresh();openDetail(run.id);}
  else if(action==='reload')refresh();
 }catch(e){toast(e.message,true);button.disabled=false;}
});
document.addEventListener('submit',async event=>{
 if(event.target.id==='new-task-form'){event.preventDefault();submitTask(event.target);}
 if(event.target.id==='revise-form'){
   event.preventDefault();const form=event.target,button=form.querySelector('button[type="submit"]');button.disabled=true;
   try{await api('/api/proposals/'+form.dataset.id+'/revise',{hypothesis:form.elements.hypothesis.value});closeModal();toast('假设已修订，历史版本已保留');await refresh();}
   catch(e){document.getElementById('form-error').textContent=e.message;button.disabled=false;}
 }
});
document.addEventListener('change',event=>{if(event.target.id==='task-mode')updateModeInfo();});
document.addEventListener('input',event=>{
 if(event.target.id==='search-input'){
   const start=event.target.selectionStart;search=event.target.value;render();
   const el=document.getElementById('search-input');el.focus();el.setSelectionRange(start,start);
 }
});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'){
  if(document.getElementById('modal-root').children.length)closeModal();else if(selectedRun)closeDrawer();
  document.querySelector('.sidebar').classList.remove('open');
 }
 if(event.key==='Enter'&&event.target.matches('tr[data-action="detail"]'))event.target.click();
 if(event.key==='Tab'){
   const container=document.querySelector('.modal')||document.querySelector('.drawer');
   if(!container)return;
   const nodes=[...container.querySelectorAll('button:not([disabled]),input,select:not([disabled]),textarea,a[href]')];
   const first=nodes[0],last=nodes[nodes.length-1];
   if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
   else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
 }
});
document.getElementById('new-task-top').innerHTML=icon('plus')+' 新建实验';
document.getElementById('new-task-top').addEventListener('click',()=>state&&newTask());
document.getElementById('guide-button').addEventListener('click',guide);
document.getElementById('workspace-info').addEventListener('click',()=>navigate('settings'));
document.getElementById('mobile-menu').addEventListener('click',()=>document.querySelector('.sidebar').classList.toggle('open'));
window.addEventListener('hashchange',()=>{const page=location.hash.slice(1);if(page!==currentPage)navigate(page);});
currentPage=navItems.some(n=>n[0]===location.hash.slice(1))?location.hash.slice(1):'overview';
refresh();setInterval(refresh,2200);
