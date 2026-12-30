export const h = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icons = {
 grid:'M3 3h7v7H3V3Zm11 0h7v7h-7V3ZM3 14h7v7H3v-7Zm11 0h7v7h-7v-7Z',
 search:'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM16 16l5 5',
 plan:'M5 3h14v18H5V3ZM8 8h8m-8 4h8m-8 4h5',
 cpu:'M6 6h12v12H6V6ZM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4M9 9h6v6H9V9Z',
 layers:'m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
 terminal:'m4 6 6 6-6 6m9 0h7',chat:'M3 3h18v14H9l-6 4V3ZM7 8h10M7 12h7',
 publish:'M12 16V3m-5 5 5-5 5 5M4 14v7h16v-7',
 settings:'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h5m4 0h9M7 4h4v4H7V4Zm7 6h4v4h-4v-4Zm-6 6h4v4H8v-4Z',
 arrow:'M4 12h16m-6-6 6 6-6 6',chevron:'m9 5 7 7-7 7',plus:'M12 5v14M5 12h14',
 check:'m5 12 4 4L19 6',x:'m6 6 12 12M6 18 18 6',play:'m8 4 12 8-12 8V4Z',
 clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2',
 star:'m12 3 3 6 6 1-5 4 1 7-5-3-5 3 1-7-5-4 6-1 3-6Z',
 trend:'m3 17 6-6 4 4 8-10m-6 0h6v6',
 shield:'m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Zm-4 9 3 3 5-6',
 link:'m10 13 4-4m-7 6-2 2a4 4 0 0 0 6 5l4-4a4 4 0 0 0 0-6m2-3 2-2a4 4 0 0 0-6-5L9 6a4 4 0 0 0 0 6',
 retry:'M3 11a9 9 0 1 1 3 8M3 4v7h7',download:'M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6',
 external:'M14 3h7v7m0-7L10 14m0-11H3v18h18v-7',alert:'m12 3 10 18H2L12 3Zm0 6v5m0 3h.01',
 book:'M12 5C7 2 3 3 2 4v16c4-2 7-1 10 1 3-2 6-3 10-1V4c-3-2-7-1-10 1Zm0 0v16',
 sparkle:'m12 2 2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7L12 2Z',
 pause:'M7 4v16M17 4v16',stop:'M5 5h14v14H5V5Z',git:'M6 3v12a4 4 0 0 0 4 4h2m6-16v6a4 4 0 0 1-4 4H6M4 3h4M16 3h4m-8 14v4',
 network:'M3 4h6v6H3V4Zm12 0h6v6h-6V4Zm-6 12h6v6H9v-6ZM6 10v3h12v-3m-6 3v3'
};
export const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]||icons.plan}"/></svg>`;
export const money = (value, currency='CNY') => {const digits=new Intl.NumberFormat('zh-CN',{style:'currency',currency}).resolvedOptions().maximumFractionDigits;return new Intl.NumberFormat('zh-CN',{style:'currency',currency,maximumFractionDigits:digits}).format(Number(value||0)/10**digits);};
const localTimeOptions = {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'shortOffset'};
const localDateFormat = new Intl.DateTimeFormat('zh-CN',localTimeOptions);
const sampleTimeFormat = new Intl.DateTimeFormat('zh-CN',{...localTimeOptions,second:'2-digit'});
export const when = value => value && Number.isFinite(Date.parse(value)) ? localDateFormat.format(new Date(value)) : '未观察';
export const sampleTime = value => value && Number.isFinite(Date.parse(value)) ? sampleTimeFormat.format(new Date(value)) : '';
export const short = value => String(value||'未锁定').replace(/^sha256:/,'').slice(0,8);
export const labels = {queued:'排队中',provisioning:'分配资源',preparing:'准备环境',building:'编译构建',smoke_testing:'冒烟测试',validating:'正确性验证',benchmarking:'性能评测',completed:'已完成',waiting_decision:'等待决策',retry_wait:'等待重试',failed:'失败',cancelling:'取消中',cancelled:'已取消',running:'运行中',paused:'已暂停',ready:'已就绪',pending:'待处理',approved:'已批准',rejected:'已拒绝',deferred:'稍后处理',online:'在线',idle:'空闲',lost:'失联',reconciling:'对账恢复',draining:'排空中',succeeded:'成功',push_failed:'推送失败',published:'已发布',unsupported:'不支持',plan_only:'只读分析',adapter_available:'可执行适配器',unconfigured:'未配置',unavailable:'不可用',supported:'已支持',verified:'已核实',untrusted:'待核实',disconnected:'未连接'};
export function badge(value,text){const good=['completed','succeeded','online','ready','approved','published','adapter_available','supported','verified'];const bad=['failed','push_failed','lost','rejected'];const warn=['waiting_decision','pending','reconciling','untrusted'];return `<span class="badge ${good.includes(value)?'good':bad.includes(value)?'bad':warn.includes(value)?'warn':'neutral'}"><span></span>${h(text||labels[value]||value||'未知')}</span>`;}
export function button(text,action,extra='',style='secondary',ic=''){return `<button class="btn ${style}" data-action="${action}" ${extra}>${ic?icon(ic):''}${text}</button>`;}
export const empty = (text,sub='') => `<div class="empty">${icon('search')}<strong>${text}</strong>${sub?`<p>${sub}</p>`:''}</div>`;
export const heading = (over,title,sub,actions='') => `<div class="page-heading"><div><div class="eyebrow">${over}</div><h1>${title}</h1><p>${sub}</p></div><div class="actions">${actions}</div></div>`;
export const panelHead = (title,sub='',right='') => `<div class="panel-head"><div><h2>${title}</h2>${sub?`<p>${sub}</p>`:''}</div>${right}</div>`;
export const field = (label,name,value='',type='text',extra='') => `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${h(value)}" ${extra}></label>`;
export function safeLink(url,text){try{const u=new URL(url);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)return h(text);return `<a href="${h(u.href)}" target="_blank" rel="noopener noreferrer">${h(text)}${icon('external')}</a>`;}catch{return h(text);}}
export function projectName(data,id){return data.projects.find(p=>p.id===id)?.name||id||'待选择';}
export const phases = ['queued','provisioning','preparing','building','smoke_testing','validating','benchmarking','completed'];
export const capability = (data,key) => {const c=data.capabilities?.capabilities||data.capabilities?.features||data.capabilities||{};const value=c[key];return typeof value==='string'?value:value?.status||'unavailable';};
export function metrics(run){const r=run.result||{};const raw=r.correctness?.status??r.correctness;const correctness=raw===true?'passed':raw===false?'failed':typeof raw==='string'?raw:'未验证';const speed=Number(r.speedup??r.performance?.speedup);return {correctness,speedup:(r.speedup??r.performance?.speedup)!=null&&Number.isFinite(speed)&&speed>0?speed:null,outcome:r.outcome||'pending'};}
