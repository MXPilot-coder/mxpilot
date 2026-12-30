import {h,icon,money,when,sampleTime,short,badge,button,empty,heading,panelHead,field,safeLink,projectName,phases,labels,capability,metrics} from './ui.js';
import {renderDiscoveryArchive,renderDiscoveryViews} from './discovery-archive.js';
import {realDisplayContext,remoteResourceTiers} from './connection-mode.js';
import {renderSourceLibrary} from './source-library-ui.js';

export const toolchainProviders = Object.freeze({codex:'Codex',claude:'Claude Code'});

const gib=value=>typeof value==='number'&&Number.isFinite(value)?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(value):'—';
const availableGib=(gpu,c)=>{if(!gpu||c.reachable!==true||c.stale)return '未确认';const value=gpu.available_gib,quota=gpu.visible_quota_gib??gpu.allocated_gib??gpu.tier_gib;if(typeof value!=='number'||!Number.isFinite(value)||value<0)return '未提供';if(typeof quota==='number'&&Number.isFinite(quota)&&value>quota)return '待重新核验';return value;};
function legacyHostSnapshot(c){
  if(c.mode!=='legacy')return '';
  const env=c.data.legacyEnvironment;
  const boundary='环境数据来自旧版控制面保存的快照。';
  if(!env)return '';
  const stale=c.stale||c.reachable!==true;
  const facts=[['采集时间',env.captured_at],['MACA / 驱动',`${env.maca||'未提供'} / ${env.driver||'未提供'}`],['系统 / Python',`${env.os||'未提供'} / ${env.python||'未提供'}`],['Torch / Triton',`${env.packages?.torch||'未提供'} / ${env.packages?.triton||'未提供'}`],['环境指纹',env.fingerprint],['模型 / 执行器',`${env.model||'未提供'} / ${env.executor||'未提供'}`],['Codex CLI',env.codex_installed===true?'已安装':env.codex_installed===false?'未安装':'未报告'],['采集时 Agent 状态',env.agent_status]];
  return `<section class="panel">${panelHead('控制面主机环境','历史快照 · 非实时',badge(stale?'pending':'ready',stale?'快照待刷新':'已读取快照'))}<div class="table-wrap"><table><thead><tr><th>设备</th><th>API 可见显存</th><th>序号</th></tr></thead><tbody>${env.devices.map(device=>`<tr><td>${h(device.name||'未提供设备名称')}</td><td>${gib(device.memory_gib)} GiB</td><td>${h(device.index??'—')}</td></tr>`).join('')||'<tr><td colspan="3">未提供设备信息</td></tr>'}</tbody></table></div><details class="disclosure"><summary>环境与来源详情</summary><div class="disclosure-body"><div class="cap-list">${facts.map(([key,value])=>`<div class="fact-row"><span>${h(key)}</span><strong>${h(value||'未提供')}</strong></div>`).join('')}</div><p>API 可见显存不代表空闲显存或物理总量。${h(boundary)} Agent 状态不代表当前模型渠道可用。</p></div></details></section>`;
}
const count=(d,s)=>d.runs.filter(r=>s.includes(r.status)).length;
const avatar=p=>`<span class="project-icon">${h((p?.name||'MX').replace(/[^a-zA-Z]/g,'').slice(0,2).toUpperCase())}</span>`;
const runName=(d,r)=>d.projects.find(p=>p.id===r.project_id)?.name||r.title||r.name||r.project_id||'未关联项目';
const moneyRun=r=>r.cost?.amount_minor==null?'未提供':money(r.cost.amount_minor,r.cost.currency);
const evidenceLabel=()=> '历史报告 · 未重测';
const resultLabel=m=>m.correctness!=='passed'?'正确性未通过或未验证':Number(m.speedup)>1?'正确且加速':'正确但无收益';
const itemName=(d,r)=>`<div class="project-name">${avatar(d.projects.find(p=>p.id===r.project_id))}<div><strong>${h(runName(d,r))}</strong><small>${h(r.id)}</small></div></div>`;
function runTable(d,list,small=false){return `<div class="table-wrap"><table><thead><tr><th>项目 / 运行</th><th>阶段与状态</th>${small?'':'<th>节点 / attempt</th><th>费用</th>'}<th>研究结果</th><th></th></tr></thead><tbody>${list.map(r=>{const m=metrics(r);return `<tr><td>${itemName(d,r)}</td><td>${badge(r.status)}<small class="cell-sub">${h(labels[r.stage]||r.stage||'等待派发')}</small></td>${small?'':`<td>${h(d.workers.find(w=>w.id===r.worker_id)?.name||'按需分配')}<small class="cell-sub">${h(r.attempt_id||'尚未领取租约')}</small></td><td>${moneyRun(r)}<small class="cell-sub">预留 ${r.cost?.reserved_minor==null?'未提供':money(r.cost.reserved_minor,r.cost.currency)}</small></td>`}<td>${m.speedup!==null?`<strong class="${m.correctness==='passed'&&Number(m.speedup)>1?'positive':'muted'}">${Number(m.speedup).toFixed(2)}×</strong><small class="cell-sub">${resultLabel(m)} · ${evidenceLabel(r)}</small>`:'<span class="muted">等待独立评测</span>'}</td><td>${button('详情','run',`data-id="${h(r.id)}"`,'text','arrow')}</td></tr>`;}).join('')||`<tr><td colspan="6">${empty('暂无运行','从项目预估与计划开始创建批次。')}</td></tr>`}</tbody></table></div>`;}
function overview(c){
  const d=c.data,spent=d.runs.reduce((n,r)=>n+(r.cost?.amount_minor||0),0),reserved=d.runs.reduce((n,r)=>n+(r.cost?.reserved_minor||0),0),pending=d.decisions.filter(v=>v.status==='pending').length,loaded=c.reachable===true||Boolean(c.lastSync)||d.runs.length>0;
  return heading('','研究概览','查看项目、运行和待处理事项。',button('导入来源','source-import','','secondary','link')+button('发现项目','navigate','data-route="discover"','primary','search'))+`<div class="stats-grid"><div class="stat"><span>正在运行</span><strong>${loaded?count(d,['provisioning','preparing','building','smoke_testing','validating','benchmarking']):'—'}<small> / ${d.policy.resources?.max_concurrent_runs??'—'} 槽位</small></strong><p>${loaded?'排队 '+count(d,['queued','retry_wait'])+' 个':'等待读取任务状态'}</p></div><div class="stat"><span>已完成运行</span><strong>${loaded?count(d,['completed']):'—'}</strong><p>包含无收益结果</p></div><div class="stat"><span>待决策</span><strong>${loaded?pending:'—'}</strong><p>${button('查看消息','navigate','data-route="messages"','text','arrow')}</p></div><div class="stat"><span>已花费 / 预留</span><strong class="cost-stat">${c.mode==='legacy'||!loaded?'未提供':money(spent)}<small> / ${c.mode==='legacy'||!loaded?'未提供':money(reserved)}</small></strong><p>${c.reachable===true?'控制面汇总':'尚未读取真实费用'}</p></div></div><section class="panel">${panelHead('最近运行','',button('全部运行','navigate','data-route="runs"','text','arrow'))}${loaded?runTable(d,d.runs.slice(0,5),true):empty('运行数据未读取','恢复远端连接后刷新。')}</section><details class="disclosure panel" style="margin-top:24px"><summary>执行策略与算力</summary><div class="disclosure-body"><div class="two-col"><div class="cap-list"><div class="fact-row"><span>执行模型</span><strong>${h(d.policy.executor_model||'gpt-6.1')}</strong></div><div class="fact-row"><span>自动化策略</span><strong>${d.policy.enabled?'已启用':'未启用'}</strong></div><div class="fact-row"><span>单次预算</span><strong>${d.policy.budget?.per_run_minor==null?'未配置':money(d.policy.budget.per_run_minor)}</strong></div></div><div class="cap-list"><div class="fact-row"><span>在线 Worker</span><strong>${c.reachable===true&&!c.stale?d.workers.filter(w=>['online','idle'].includes(w.status)).length:'未确认'}</strong></div><div class="fact-row"><span>云资源管理</span>${badge(capability(d,'cloud_power'))}</div></div></div><div class="actions">${button('策略设置','navigate','data-route="settings"','secondary','settings')}${button('算力管理','navigate','data-route="compute"','secondary','cpu')}</div></div></details>`;
}
function discover(c){return c.discoveryView === 'current' ? discoverCurrent(c) : c.discoveryView === 'library' ? renderSourceLibrary(c) : renderDiscoveryArchive(c);}
function discoverCurrent(c){const d=c.data,q=c.filters.project.toLowerCase(),list=d.projects.filter(p=>(p.name+' '+p.repository_url+' '+p.category).toLowerCase().includes(q)&&(c.filters.category==='全部'||(p.category||'待分类')===c.filters.category));return heading('','项目发现','检索候选项目，核对来源后创建计划。',button('导入来源','source-import','','secondary','link')+button('立即扫描','scan','','primary','search'))+renderDiscoveryViews(c)+`<div class="discovery-toolbar"><label class="search-box">${icon('search')}<input id="project-query" placeholder="搜索项目、算子、CUDA 依赖…" value="${h(c.filters.project)}" aria-label="搜索项目"></label><div class="filter-group">${['全部',...new Set(d.projects.map(p=>p.category||'待分类'))].map(v=>button(h(v),'category',`data-value="${h(v)}" aria-pressed="${v===c.filters.category}"`,v===c.filters.category?'filter active':'filter')).join('')}</div></div><div class="source-strip"><span>${icon('clock')} 来源观察 ${when(d.projects[0]?.source_observed_at)} · ${h(d.projects[0]?.provider||'远程来源')}</span><span>适配器就绪 ${d.projects.filter(p=>p.execution_support==='adapter_available').length} / ${d.projects.length}</span></div><div class="selection-bar"><span><strong>${c.selected.size}</strong> 个项目已选 <span class="muted">· 先预估，再冻结计划</span></span><div>${button('清空','clear-selection','','text')}${button('预估所选项目','estimate-selected','', 'primary','arrow')}</div></div><div class="project-grid">${list.map(p=>`<article class="project-card ${c.selected.has(p.id)?'selected':''}"><div class="project-top">${avatar(p)}<label class="select-label"><input type="checkbox" data-select-project="${h(p.id)}" aria-label="选择 ${h(p.name)}" ${c.selected.has(p.id)?'checked':''}></label></div><div class="project-category">${h(p.category||'待分类')} <span>${h(p.provider||'GitHub')}</span></div><h3>${h(p.name)}</h3><div class="repo-link">${safeLink(p.repository_url,p.repository_url?.replace(/^https?:\/\//,''))}</div><p>${h(p.description||p.score_reasons?.[0]||'候选项目已登记，等待锁定版本与分析依赖。')}</p><div class="tags"><span>${h(p.license||'许可证待核实')}</span><code>${short(p.resolved_commit)}</code></div><details class="row-details project-evidence"><summary>筛选依据</summary><p>${h(p.score_reasons?.[0]||'等待预检证据')}</p></details><div class="project-bottom"><div class="score"><strong>${p.score??'—'}</strong><small>迁移价值 · 规则推断</small></div>${badge(p.execution_support)}</div><div class="project-actions">${button('查看依据','project',`data-id="${h(p.id)}"`,'text')}${button('资源预估','estimate',`data-id="${h(p.id)}"`,'text','arrow')}</div></article>`).join('')||empty('没有匹配项目','尝试修改关键词或扫描条件。')}</div>`;}
function plans(c){const d=c.data,estimate=d.estimates.find(e=>e.id===c.estimateId)||d.estimates[0],p=estimate&&d.projects.find(p=>p.id===estimate.project_id),mem=estimate?.memory_gib||{};return heading('','预估与计划','核对显存和预算，冻结执行计划。',button('新建资源预估','choose-estimate','','primary','plus'))+`<div class="plan-project-bar"><span>当前预估</span><select id="estimate-select" aria-label="选择资源预估">${d.estimates.map(e=>`<option value="${h(e.id)}" ${e.id===estimate?.id?'selected':''}>${h(projectName(d,e.project_id))} · revision ${e.revision||1}</option>`).join('')}</select><code>${short(estimate?.source_commit)}</code>${badge('ready',estimate?'已冻结源版本':'等待预估')}</div>${estimate?`<div class="estimate-layout"><section class="panel"><div class="panel-head"><div><h2>显存预算拆解</h2><p>${h(p?.name)} · ${h(estimate.method||'static_plus_rules')} · ${h(estimate.confidence||'medium')} confidence</p></div><span class="tiny-label">GiB</span></div><div class="memory-visual"><strong>${gib(mem.required_with_headroom)}<small>GiB · 含预留</small></strong><div class="memory-stack">${[['weights','权重'],['kv_cache','KV'],['activations','激活'],['workspace','工作空间'],['framework','框架']].map(([k])=>`<span style="flex:${Number(mem[k]||.1)}" class="mem-${k}"></span>`).join('')}</div><div class="memory-legend">${[['weights','权重'],['kv_cache','KV cache'],['activations','激活'],['workspace','工作空间'],['framework','框架常驻']].map(([k,l])=>`<span><i class="mem-${k}"></i>${l}<b>${gib(mem[k])}</b></span>`).join('')}</div></div><div class="estimate-range"><span>预估区间</span><strong>${gib(mem.range_low)}–${gib(mem.range_high)} GiB</strong><span>CPU ${estimate.cpu_ram_gib||'—'} GiB · 磁盘 ${estimate.disk_gib||'—'} GiB</span></div></section><section class="panel estimate-recommend"><span class="kicker">推荐资源</span><h3>${estimate.recommended_tier_gib} GiB <small>× ${estimate.gpu_count||1} 卡</small></h3><p>需求估算不代表已接入资源。<br>仅列出远端已确认的显存档位。</p>${(estimate.unknowns||[]).map(v=>`<div class="unknown">${icon('alert')}${h(v)}</div>`).join('')}<div class="actions">${button('受限探测','probe-estimate',`data-id="${h(estimate.id)}"`,'secondary','search')}${button('冻结执行计划','freeze-plan',`data-id="${h(estimate.id)}"`,'primary','shield')}</div></section></div><div class="tier-grid">${remoteResourceTiers(c).map(tier=>{const candidate=estimate.candidates?.find(x=>x.tier_gib===tier),worker=d.workers.find(w=>w.gpus?.some(g=>g.tier_gib===tier)),gpu=worker?.gpus?.[0],recommended=tier===estimate.recommended_tier_gib;return `<section class="tier ${recommended?'recommended':''}"><div class="tier-head"><span>MX GPU</span>${recommended?'<b>推荐档位</b>':''}</div><h3>${tier}<small>GiB</small></h3><p>${h(worker?.name||'无已有关联节点')}</p><div class="fact-row"><span>分配配额</span><strong>${gpu?.visible_quota_gib??gpu?.allocated_gib??'未确认'} GiB</strong></div><div class="fact-row"><span>当前可用</span><strong>${availableGib(gpu,c)} GiB</strong></div><div class="tier-reason">${h(candidate?.reason||({'preferred':'满足当前预估，保留必要余量。','probe_only':'实际配额需先探测。','unnecessary_for_current_estimate':'当前负载无需这一档位。'}[candidate?.decision])||'等待资源能力探测')}</div></section>`;}).join('')}</div>`:empty('还没有资源预估','先在项目发现中选择需要评估的项目。')}<section class="panel" style="margin-top:24px">${panelHead('冻结的执行计划','固定 commit、镜像、evaluator 和策略版本；批量任务只引用 plan ID',button('批量排队','create-batch','','primary','layers'))}<div class="table-wrap"><table><thead><tr><th>计划 / 项目</th><th>资源档位</th><th>预算</th><th>执行边界</th><th>策略</th></tr></thead><tbody>${d.plans.map(v=>`<tr><td><label class="plan-check"><input type="checkbox" data-select-plan="${h(v.id)}" ${c.planSelection.has(v.id)?'checked':''} ${v.status==='analysis_only'||v.policy_version!==d.policy.version?'disabled':''}><span><strong>${h(projectName(d,v.project_id))}</strong><small>${h(v.id)} · ${short(v.source_commit)}</small></span></label></td><td>${v.resource_constraints?.tier_gib||'—'} GiB × 1</td><td>${money(v.budget?.amount_minor)}</td><td>${badge(v.execution_support||'adapter_available',v.status==='analysis_only'?'只读分析':'可执行计划')}</td><td>v${v.policy_version}${v.policy_version!==d.policy.version?' · 需重新冻结':''}</td></tr>`).join('')||'<tr><td colspan="5">暂无冻结计划</td></tr>'}</tbody></table></div></section>`;}
function isRecentObservation(item) {
  const age=Date.now()-Date.parse(item.observation?.observed_at);
  return item.connected===true && item.can_observe===true && age>=-30_000 && age<=30_000;
}

function connectionObservation(item, failed) {
  const {observation}=item;
  const current=!failed && isRecentObservation(item);
  const status=failed?'采集失败，等待重试':!item.connected?'SSH 未连接':item.can_observe!==true?'当前连接方式不支持探测':'等待 SSH 采样';
  if (!observation) return item.connected?`<div class="compute-observation"><p>${h(status)}</p></div>`:'';
  const total = observation.memory_total_mib;
  const used = observation.memory_used_mib;
  const facts = [];
  if (observation.gpu_name) facts.push(['设备', observation.gpu_name]);
  if (Number.isFinite(total) && total > 0) facts.push(['物理显存', `${gib(total / 1024)} GiB`]);
  if (Number.isFinite(used) && used >= 0) facts.push(['显存占用', `${used.toLocaleString('zh-CN')} MiB`]);
  const utilization = observation.gpu_utilization_pct;
  if (Number.isFinite(utilization) && utilization >= 0 && utilization <= 100) facts.push(['GPU 利用率', `${utilization}%`]);
  if (observation.maca_version) facts.push(['MACA', observation.maca_version]);
  if (observation.driver_version) facts.push(['驱动', observation.driver_version]);
  const captured = sampleTime(observation.observed_at);
  const title=current?'SSH 环境 · 每 10 秒更新':`上次 SSH 快照 · ${status}`;
  return `<div class="compute-observation"><p>${h(title)}${captured ? ` · <time datetime="${h(observation.observed_at)}">${h(captured)}</time>` : ''}</p><dl>
    ${facts.map(([label,value]) => `<div><dt>${h(label)}</dt><dd>${h(value)}</dd></div>`).join('')}
  </dl>${observation.gpu_name?'':'<p>此快照未读取到设备明细。</p>'}</div>`;
}

function nodeToolchain(connections, failed) {
  const [node]=connections;
  const setupConnection = connections.find(item => item.connected === true && item.trust_status === 'trusted' && item.can_setup_toolchain === true);
  const operations = connections.flatMap(item => Object.entries(item.toolchain_operations || {}));
  const stages = [['installed','已安装','安装未通过'],['configured','已配置','配置未通过'],['model_verified','模型接口已验证','模型接口未通过']];
  const statuses = Object.entries(toolchainProviders).map(([provider,label]) => {
    const operation = operations.filter(([name]) => name === provider).map(([,value]) => value)
      .sort((a,b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0];
    const observed=provider==='codex'?node.observation:null;
    const live=!failed && isRecentObservation(node);
    const installed=observed?.codex_installed;
    const cli=typeof installed==='boolean'
      ? badge(live&&installed?'ready':'pending',`${live?'节点探测':'上次探测'} · ${installed?`已找到 CLI${observed.codex_version?' '+observed.codex_version:''}`:'未找到 CLI'}`)
      : badge('pending','待探测 CLI');
    if (!operation && !observed) return '';
    const result = operation?.result || {};
    const firstFailure = stages.findIndex(([name])=>result[name]===false);
    const badges = stages.map(([name,passed,failed],index) => result[name] === true ? badge('ready',passed) : index===firstFailure ? badge('pending',failed) : '').join(' ');
    const error = operation?.error?.message;
    const time = sampleTime(operation?.finished_at || operation?.updated_at || operation?.created_at);
    const active = operation && ['queued','running'].includes(operation.status);
    return `<div><dt>${h(label)}</dt><dd>${observed?cli:''}${active?badge(operation.status):''}
      ${operation?`<details class="row-details" data-compute-details="${h(node.id)}-${provider}-setup"><summary>${active?'安装与配置进行中':'上次安装与配置记录'} · ${h(labels[operation.status]||operation.status)}</summary>
      ${badges}
      ${result.model ? `<p>模型 ${h(result.model)}</p>` : ''}
      ${error ? `<p>${h(error)}</p>` : ''}
      ${time ? `<p>${h(time)}</p>` : ''}</details>`:''}
    </dd></div>`;
  }).join('');
  const active = operations.some(([,operation]) => ['queued','running'].includes(operation.status));
  const actions = setupConnection ? `<div class="actions" style="margin-top:12px">${Object.entries(toolchainProviders).map(([provider,label]) =>
    button(`安装与配置 ${label}`,'setup-toolchain',`data-id="${h(setupConnection.id)}" data-value="${provider}"${active?' disabled':''}`,'secondary','terminal')
  ).join('')}</div>` : '';
  return `<section class="compute-observation" aria-label="远程开发工具"><p>远程开发工具</p>${statuses ? `<dl aria-live="polite">${statuses}</dl>` : ''}${actions||'<p>连接受信任的 SSH 节点后可安装、配置并验证开发工具。</p>'}</section>`;
}

function groupSshConnections(connections, settings) {
  const groups = new Map();
  for (const item of connections) {
    if (!item || item.demo === true) continue;
    // The gateway can host several VMs. The SSH username identifies the instance.
    const groupable = item.transport === 'ssh' && item.trust_status === 'trusted' &&
      item.trusted_fingerprint && item.username && item.host && item.port && item.control_plane_target;
    const key = groupable ? JSON.stringify([
      item.username, item.host.toLowerCase(), item.port, item.control_plane_target, item.trusted_fingerprint
    ]) : item;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const rank = item => {
    if (!item.connected || !item.local_forward_url) return 0;
    if (item.local_forward_url === settings.target_url) return 4;
    if (item.control_plane?.status === 'ready') return 3;
    if (item.control_plane?.checked_at) return 2;
    return 1;
  };
  return [...groups.values()].map(items => {
    const item = items.reduce((best, candidate) => rank(candidate) > rank(best) ? candidate : best);
    const named = items.find(value => value.label && value.label !== value.host);
    return { item, label: named?.label || item.label || item.host, duplicates: items.filter(value => value !== item) };
  });
}

function sshConnectionRow({item, label, duplicates}, settings, failed) {
  const action = `data-id="${h(item.id)}"`;
  const trusted = item.trust_status === 'trusted';
  const changed = item.trust_status === 'changed';
  const ssh = item.transport === 'ssh';
  const connected = item.connected === true;
  const live = ssh && connected && trusted && Boolean(item.local_forward_url);
  const selected = live && item.local_forward_url === settings.target_url;
  const api = item.control_plane;
  const apiReady = live && api?.status === 'ready' && ['legacy','v1'].includes(api.mode);
  const selectedProtocolMatches = selected && api?.mode === settings.mode;
  const apiFailed = live && api?.status === 'unreachable';
  const sshStatus = changed ? badge('pending','主机指纹已变化') : connected ? badge('ready',ssh?'SSH 隧道已建立':'HTTPS 已连接') : trusted || !ssh ? badge('disconnected',ssh?'SSH 未连接':'HTTPS 未连接') : badge('untrusted','待核实主机指纹');
  const protocol = api?.mode === 'v1' ? 'V1' : 'Legacy';
  const apiStatus = apiReady ? badge('ready',`API 可用 · ${protocol}`) : apiFailed ? badge('pending','调度 API 未连通') : badge('pending',live?'API 待检查':'API 待连接后检查');
  const address = ssh ? `ssh ${item.username}@${item.host} -p ${item.port}` : `${item.host}:${item.port}`;
  const endpoint = item.control_plane_target || '127.0.0.1:8000';
  const key = item.observed_fingerprint || item.trusted_fingerprint || item.fingerprint;
  const lastConnection = item.last_ssh_connection;
  const lastConnectionTime = sampleTime(lastConnection?.connected_at);
  let actions = '';
  if (live) {
    if (item.can_observe === true) actions += button('立即采样','observe-connection',action,'secondary','cpu');
    actions += button(duplicates.some(other=>other.connected)?'断开当前隧道':'断开 SSH','disconnect-connection',action,'text');
  } else if (connected && ssh) {
    actions = button('断开 SSH','disconnect-connection',action,'secondary');
  } else if (!connected && (trusted || !ssh)) {
    actions = button('连接','connect-connection',action,'secondary','link');
  } else if (item.observed_fingerprint) {
    actions = button('核实指纹','trust-connection',action,'secondary','shield');
  } else if (ssh) {
    actions = button('探测指纹','probe-connection',action,'secondary','search');
  }
  const checked = live ? sampleTime(api?.checked_at) : '';
  const apiDetail = apiReady ? `远端 ${endpoint} 已通过 ${protocol} API 检查。`
    : apiFailed ? (api.message || `远端 ${endpoint} 未通过控制面 API 检查。`)
      : '检查远端 API 后，才可将此节点设为当前控制面。';
  return `<article class="compute-node"><div class="compute-node-head">
    <span class="compute-icon">${icon('terminal')}</span>
    <div class="compute-node-identity"><h3>${h(label)}</h3><code>${h(address)}</code></div>
  </div><div class="compute-links">
    <div><span>${ssh?'SSH 连接':'HTTPS 连接'}</span>${sshStatus}</div>
  </div>${ssh?connectionObservation(item,failed):''}${ssh ? nodeToolchain([item,...duplicates],failed) : ''}
  <div class="compute-node-footer">${key || ssh ? `<details class="row-details" data-compute-details="${h(item.id)}"><summary>连接详情</summary>
    ${key ? `<p>主机指纹 <code>${h(key)}</code></p>` : ''}
    ${ssh && lastConnectionTime ? `<p>上次成功连接 <time datetime="${h(lastConnection.connected_at)}">${h(lastConnectionTime)}</time> · ${lastConnection.authentication==='ephemeral_password'?'密码登录':'本机 SSH 密钥'}</p>` : ''}
    ${ssh ? `<details class="row-details compute-node-api" data-compute-details="${h(item.id)}-api"><summary>自动调度 API</summary>
      <p>远端 API 地址 <code>${h(endpoint)}</code></p>
      <div class="actions">${apiStatus}${selected ? badge(selectedProtocolMatches?'ready':'pending',apiReady&&!selectedProtocolMatches?'当前控制面协议不匹配':'已选为控制面') : ''}</div>
      ${live ? `<p>${h(apiDetail)}${checked ? ` <time datetime="${h(api.checked_at)}">${h(checked)}</time>` : ''}</p>` : ''}
      <div class="actions">${live ? button(apiFailed?'重新检查 API':'检查 API','check-connection-api',action,'secondary','retry') : ''}
        ${apiReady && !selectedProtocolMatches ? button(selected?'修正控制面协议':'设为当前控制面','activate-connection',action,'primary','arrow') : ''}
        ${button('修改 API 端口','edit-connection-target',action,'text','settings')}
      </div></details>` : ''}
    ${duplicates.length ? `<details class="row-details"><summary>同节点其他连接记录 · ${duplicates.length} 条</summary>
      ${duplicates.map(other => `<div class="compute-duplicate"><span>${h(other.label || other.host)} · ${other.connected ? 'SSH 已连接' : 'SSH 未连接'}${other.local_forward_url ? ` · ${h(other.local_forward_url)}` : ''}</span>
      ${button(other.connected ? '断开此记录的 SSH' : '连接此记录',other.connected ? 'disconnect-connection' : 'connect-connection',`data-id="${h(other.id)}"`,'text')}</div>`).join('')}
    </details>` : ''}
  </details>` : ''}
    <div class="actions">${actions}</div></div></article>`;
}

function currentControlPlane(c) {
  if(c.controlPlaneEnabled===false)return `<section class="panel compute-control" aria-label="控制面配置">
    <p>当前使用 SSH 直连。可手动启用 API 查看旧控制面的任务和运行记录。</p>
    <div class="actions">${button('连接配置','configure','','secondary','settings')}</div>
  </section>`;
  const target = c.settings.target_url;
  const managed = target && c.connections.find(item => item.connected === true && item.local_forward_url === target);
  const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/.test(target || '');
  const check = c.controlPlaneStatus?.target_url === target && c.controlPlaneStatus?.mode === c.mode ? c.controlPlaneStatus : null;
  const status = !target ? 'unconfigured' : check?.status || (c.reachable === true ? 'ready' : c.reachable === false ? 'unreachable' : 'unchecked');
  const selectedStatus = status === 'ready' ? badge('ready',managed?'API 已验证 · Bridge SSH 隧道':loopback?'API 已验证 · 本地转发地址':'API 已验证')
    : status === 'unreachable' ? badge('failed','当前控制面 API 不可达')
      : badge('pending',status === 'unconfigured'?'未配置 API 地址':'当前控制面 API 待检查');
  const details = c.controlPlaneStatusError || check?.message || (status === 'unreachable' ? '无法读取这个已配置的 API 地址。' : '项目、运行和 Worker 数据会从此地址读取。');
  const checked = sampleTime(check?.checked_at);
  return `<section class="panel compute-control" aria-label="当前控制面">
    <div class="compute-control-head"><span class="compute-icon">${icon('network')}</span><div><h2>当前真实控制面 · ${h(c.mode.toUpperCase())}</h2>
    ${target ? `<code>${h(target)}</code>` : ''}</div>${selectedStatus}</div>
    <p>${h(details)}${checked ? ` <time datetime="${h(check.checked_at)}">${h(checked)}</time>` : ''}</p>
    <div class="actions">${button('检查当前 API','check-current-api','','secondary','retry')}${button('连接配置','configure','','text','settings')}</div>
  </section>`;
}

function computeWorker(w,c) {
  const gpu = w.gpus?.[0] || {};
  const available = availableGib(gpu,c);
  const quota = gpu.visible_quota_gib ?? gpu.allocated_gib ?? gpu.tier_gib;
  const usedPercent = typeof available === 'number' && Number.isFinite(quota) && quota > 0 ? Math.min(100, Math.max(0, (1 - available / quota) * 100)) : null;
  const active = c.reachable === true && !c.stale;
  const id = `data-id="${h(w.id)}"`;
  return `<section class="panel worker"><div class="worker-top"><div class="gpu-tile">${icon('cpu')}</div>${badge(active?w.status:'pending',active?undefined:'历史记录 · 待刷新')}</div>
    <h3>${h(w.name || w.id)}</h3><p>${h(w.id)} · ${w.control_plane_host?'控制面宿主 · 禁止自动停机':'GPU Worker'}</p>
    <div class="gpu-memory"><strong>${h(gpu.tier_gib ?? '未确认')}<small>GiB 档位</small></strong><span>报告总量 ${h(gpu.total_gib ?? '未提供')} GiB<br>分配配额 ${h(gpu.visible_quota_gib ?? gpu.allocated_gib ?? '未确认')} GiB<br>可用 ${h(available)} GiB</span></div>
    ${usedPercent === null ? '' : `<div class="utilization"><span style="width:${usedPercent}%"></span></div>`}
    <div class="worker-facts"><span>MACA <b>${h(w.maca_version || '待探测')}</b></span><span>槽位 <b>${h(active?w.available_slots ?? '未提供':'未确认')}</b></span><span>环境 <code>${h(short(w.environment_fingerprint))}</code></span></div>
    <div class="worker-footer">${button('查看环境','worker',id,'text')}${button('排空节点','drain',id,'secondary','pause')}</div></section>`;
}

function compute(c) {
  const settings = {...c.settings,mode:c.mode};
  const content = groupSshConnections(c.connections,settings).map(group => sshConnectionRow(group,settings,c.computeObservationErrors?.has(group.item.id))).join('');
  const emptyNodes = c.settings.target_url && c.reachable === true ? '暂无由 Bridge 管理的 SSH 节点。' : '粘贴算力平台提供的 SSH 指令并核实主机指纹后，可以连接节点。';
  return heading('','算力管理','查看节点连接、GPU 和镜像环境。可在算力平台的 Jupyter Notebook 中运行代码。',button('添加 SSH 连接','connection','','primary','plus')) + `<div class="compute-layout">
    <section aria-label="SSH 节点"><div class="compute-section-heading"><h2>SSH 节点</h2></div>
    ${c.connectionsError?`<p class="form-note" role="status">节点列表更新失败，暂时显示上次记录。</p>`:''}
    <div class="compute-node-list">${content || `<div class="panel quiet-empty">${h(emptyNodes)}</div>`}</div></section>
    <div data-compute-preflight></div>
    <details class="panel disclosure compute-scheduling" data-compute-details="scheduling"><summary>${c.controlPlaneEnabled===false?'可选控制面设置':'自动调度设置'}</summary>
    <div class="disclosure-body compute-scheduling-body">
    ${currentControlPlane(c)}${legacyHostSnapshot(c)}
    <section aria-label="调度 Worker"><div class="worker-grid">${c.data.workers.map(w => computeWorker(w,c)).join('') || `<div class="panel compute-worker-empty">${empty('尚无已确认的远程 Worker','控制面需要登记可调度的 Worker，控制台才能分配任务。')}</div>`}</div></section>
    <details class="disclosure"><summary>控制面能力</summary><div class="disclosure-body"><div class="cap-list">
    ${[['cloud_power','云开关机'],['lease_worker','任务租约'],['artifact_upload','产物上传'],['gitlink_create','Gitlink 建仓'],['gitlink_push','Gitlink 推送']].map(([key,label])=>`<div class="fact-row"><span>${label}</span>${badge(c.reachable===true?capability(c.data,key):'pending',c.reachable===true?undefined:'待连接后读取')}</div>`).join('')}
    </div></div></details></div></details></div>`;
}
function batches(c){const d=c.data;return heading('','批量任务','查看批次进度，暂停派发或取消任务。',button('从计划创建批次','navigate','data-route="plans"','primary','plus'))+`<div class="batch-grid">${d.batches.map(v=>{const runs=d.runs.filter(r=>r.batch_id===v.id);return `<section class="panel batch-card"><div class="batch-header"><div><span class="tiny-label">BATCH / ${h(v.id)}</span><h3>${h(v.label||'迁移研究批次')}</h3></div>${badge(v.status)}</div><div class="batch-counts"><span><b>${runs.length}</b>实验</span><span><b>${runs.filter(r=>r.status==='completed').length}</b>完成</span><span><b>${runs.filter(r=>r.status==='waiting_decision').length}</b>待决策</span><span><b>${money(runs.reduce((a,r)=>a+(r.cost?.amount_minor||0),0))}</b>已花费</span></div><div class="batch-actions">${button(v.status==='paused'?'恢复派发':'暂停新派发','batch-action',`data-id="${h(v.id)}" data-value="${v.status==='paused'?'resume':'pause'}"`,'secondary',v.status==='paused'?'play':'pause')}${button('取消批次','batch-action',`data-id="${h(v.id)}" data-value="cancel"`,'text','stop')}</div>${runTable(d,runs,true)}</section>`;}).join('')||(c.reachable===true?empty('还没有批次','选择远端已冻结的执行计划后可排队。'):empty('暂未读取远端批次'))}</div>`;}

function evidenceSummary(c,run){
  const r=run.result||{},correct=r.correctness||{},perf=r.performance||{},m=metrics(run);
  const rows=Array.isArray(perf.groups)?perf.groups:Array.isArray(perf.measurements)?perf.measurements:[];
  const num=v=>typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('zh-CN',{maximumFractionDigits:6}):'未提供';
  const baseline=r.baseline_ms??perf.baseline_ms??perf.baseline_latency_ms,candidate=r.candidate_ms??perf.candidate_ms??perf.target_latency_ms;
  return `<section class="panel evidence-summary">${panelHead('独立评测记录','控制面历史报告；本次未重新运行评测')}<div class="evidence-grid"><div><span>测试用例</span><strong>${num(r.cases_passed??correct.cases_passed??correct.passed_cases)} / ${num(r.cases_total??correct.cases_total??correct.total_cases)}</strong></div><div><span>最大绝对误差</span><strong>${num(r.max_abs_error??correct.max_abs_error)}</strong></div><div><span>CUDA baseline / ms</span><strong>${num(baseline)}</strong></div><div><span>MACA candidate / ms</span><strong>${num(candidate)}</strong></div></div>${rows.length?`<div class="table-wrap"><table><thead><tr><th>工作负载</th><th>基线 / ms</th><th>目标 / ms</th><th>测量条件</th></tr></thead><tbody>${rows.map(v=>`<tr><td>${h(v.name||v.workload||v.task||'独立测试')}</td><td>${h(num(v.baseline_ms))}</td><td>${h(num(v.candidate_ms??v.target_ms))}</td><td>${h(v.dtype||'')} ${h(v.device||'条件未提供')}</td></tr>`).join('')}</tbody></table></div>`:''}<div class="panel-foot">证据来源：${h(r.provenance||run.provenance?.source||'控制面报告')} · ${m.correctness==='passed'?'报告正确性通过':'正确性尚未通过或未验证'} · ${r.target_measured===true?'报告含目标设备测量':'缺少本次目标设备实测证据'}</div></section>`;
}
function runs(c){const d=c.data,run=d.runs.find(v=>v.id===c.runId)||d.runs[0];if(!run)return heading('','运行详情','查看迁移试跑、运行日志和产物。')+empty(c.reachable===true?'当前控制面暂无任务':'暂未读取远端任务');const m=metrics(run),art=d.artifacts,env=run.environment||d.workers.find(w=>w.id===run.worker_id);return heading('',h(runName(d,run)),'查看日志、评测与产物。',button('取消运行','run-action',`data-id="${h(run.id)}" data-value="cancel" ${['completed','failed','cancelled'].includes(run.status)?'disabled':''}`,'secondary','stop')+button('重试为新 attempt','run-action',`data-id="${h(run.id)}" data-value="retry" ${!['failed','cancelled'].includes(run.status)?'disabled':''}`,'primary','retry'))+`<div class="run-selector"><select id="run-select" aria-label="选择运行">${d.runs.map(v=>`<option value="${h(v.id)}" ${v.id===run.id?'selected':''}>${h(runName(d,v))} · ${h(v.id)} · ${labels[v.status]||v.status}</option>`).join('')}</select>${badge(run.status)}<span>attempt ${h(run.attempt_id)} · ${run.elapsed_seconds||0} sec</span><code>gpt-6.1</code></div><div class="run-phases">${phases.map((p,i)=>`<div class="${phases.indexOf(run.status)>=i?'passed':''} ${run.status===p?'current':''}"><span>${i+1}</span><small>${labels[p]}</small></div>`).join('')}</div><div class="result-grid"><section class="result-card"><span>正确性</span><strong>${['passed','pass',true].includes(m.correctness)?'通过':h(m.correctness)}</strong><p>独立 evaluator · ${c.mode==='legacy'?'旧服务历史报告 · 未重测':'控制面评测报告'}</p></section><section class="result-card"><span>性能收益</span><strong class="${m.correctness==='passed'&&Number(m.speedup)>1?'positive':''}">${m.speedup!==null?Number(m.speedup).toFixed(2)+'×':'未测量'}</strong><p>${m.speedup!==null?resultLabel(m):'基线或目标报告尚未完成'}</p></section><section class="result-card"><span>环境与契约</span><strong>${h(env?.name||(['completed','failed','cancelled'].includes(run.status)?'历史环境未记录':'待分配'))}</strong><p>MACA ${h(env?.maca_version||'未探测')} · ${short(env?.environment_fingerprint)}</p></section></div><div class="run-tabs">${[['logs','执行日志'],['diff','源码差异'],['evidence','评测与产物'],['rsi','RSI 轨迹'],['contract','原始输入']].map(([k,l])=>button(l,'run-tab',`data-value="${k}"`,c.runTab===k?'filter active':'filter')).join('')}</div>${c.runTab==='logs'?`<section class="log-panel"><div class="log-head"><span><i></i> WORKER LOG / ${h(run.id)}</span><span>只追加 · 脱敏 · 远程日志</span></div><pre id="run-logs">${h((Array.isArray(run.logs)?run.logs.map(l=>typeof l==='string'?l:l.message||l.text):[run.logs||'等待日志事件…']).join('\n'))}</pre></section>`:c.runTab==='diff'?`<section class="panel">${panelHead('源码差异','候选修改与受保护 evaluator 分离')}<pre class="diff-panel">${h(typeof run.diff==='string'?run.diff:JSON.stringify(run.diff||'暂无 diff',null,2))}</pre></section>`:c.runTab==='rsi'?`<section class="panel">${panelHead('有限 RSI 迭代','每轮单独保留假设、失败输入与保留 / 回退依据')}<div class="timeline">${(run.rsi_history||run.rsi?.rounds||[]).map((v,i)=>`<div><i>${i+1}</i><section><h3>${h(v.hypothesis||v.title||'候选优化')}</h3><p>${h(v.reason||v.retention_reason||v.decision||'等待独立评测')}</p><code>${h(v.patch_digest||v.patch||'')}</code></section></div>`).join('')||empty('本运行没有 RSI 轮次')}</div></section>`:c.runTab==='contract'?`<section class="panel">${panelHead('冻结输入','commit、镜像与 evaluator 均固定，实验参数变化需要新计划')}<div class="definition-grid">${Object.entries(d.plans.find(p=>p.id===run.plan_id)||{plan_id:run.plan_id,attempt_id:run.attempt_id}).map(([k,v])=>`<div><span>${h(k)}</span><strong>${h(typeof v==='object'?JSON.stringify(v):v)}</strong></div>`).join('')}</div></section>`:`${evidenceSummary(c,run)}<section class="panel">${panelHead('证据与交付文件','固定 artifact ID 和 SHA256，不把临时下载 URL 提交到 Git')}<div class="artifact-list">${art.map(a=>`<div><span class="file-icon">${icon('plan')}</span><section><strong>${h(a.name||a.kind||a.id)}</strong><p>${h(a.kind)} · ${short(a.sha256||a.digest)} · ${a.size_bytes||0} bytes</p></section>${button(a.demo&&typeof a.content!=='string'?'历史元数据':'取回','artifact',`data-id="${h(a.id)}" ${a.demo&&typeof a.content!=='string'?'disabled title="此条仅保存历史元数据，尚无可取回文件"':''}`,'secondary','download')}</div>`).join('')||empty('等待可取回的持久化产物')}</div><div class="panel-foot">CUDA baseline 与 MACA 的设备、版本、输入和计时条件必须显式列出。</div></section>`}<div class="attempt-history"><strong>历史 attempts</strong>${(run.attempts||[]).map(a=>`<span>${h(typeof a==='string'?a:a.id||a.attempt_id)} ${typeof a==='object'?badge(a.status):''}</span>`).join('')||'<span>首个 attempt · 暂无历史重试</span>'}</div>`;}
function decisionCard(d,decision){const run=d.runs.find(r=>r.id===decision.run_id),a=decision.action||{};return `<article class="decision-card"><div class="decision-title"><span class="decision-symbol">${icon('shield')}</span><div><span class="tiny-label">DECISION / ${h(decision.reason_code)}</span><h3>${h(decision.title)}</h3></div>${badge(decision.status)}</div><p>${h(decision.summary)}</p><div class="action-diff"><div><span>当前资源</span><strong>${h(a.from_tier_gib??'未提供')} GiB</strong></div>${icon('arrow')}<div><span>请求资源</span><strong>${h(a.to_tier_gib??'未提供')} GiB</strong></div><div><span>额外预留</span><strong>${money(a.additional_reserved_cost?.amount_minor,a.additional_reserved_cost?.currency)}</strong></div></div><div class="decision-meta"><span>${h(projectName(d,run?.project_id))} · ${h(decision.run_id)}</span><span>有效至 ${when(decision.expires_at)}</span></div><div class="digest-line">动作 SHA256 <code>${short(decision.action_digest)}</code> · v${decision.version}</div><div class="decision-options">${(decision.options||[]).map(o=>button(h(o.label),'decision',`data-id="${h(decision.id)}" data-option="${h(o.id)}"`,o.id==='approve_once'?'primary':'secondary',o.id==='approve_once'?'check':'')).join('')}</div><p class="decision-note">拒绝将结束本轮；稍后保持阻塞。等待期间不新增费用，自由聊天不构成授权。</p></article>`;}
function messages(c){const d=c.data,thread=d.threads.find(t=>t.id===c.threadId)||d.threads[0],pending=d.decisions.filter(v=>v.status==='pending');return heading('','消息与决策','聊天用于讨论，授权通过决策卡确认。')+`<div class="message-layout"><section class="thread-list panel"><div class="panel-head"><h2>研究会话</h2><span class="number-pill">${d.threads.length}</span></div>${d.threads.map(t=>`<button class="thread ${t.id===thread?.id?'active':''}" data-action="thread" data-id="${h(t.id)}"><span>${icon('chat')}</span><div><strong>${h(t.title||t.label||t.id)}</strong><p>${h(t.summary||'查看任务上下文与消息')}</p></div></button>`).join('')||'<div class="quiet-empty">暂无会话</div>'}<div class="thread-caption">${icon('shield')}聊天中的“好的”不会被视为扣费或发布授权。</div></section><section class="conversation panel"><div class="panel-head"><div><h2>${h(thread?.title||'控制台会话')}</h2><p>连接状态与任务状态相互独立</p></div><span class="badge neutral">控制面消息</span></div><div class="conversation-body">${pending.filter(v=>!thread||v.thread_id===thread.id).map(v=>decisionCard(d,v)).join('')}${c.messages.map(m=>`<div class="message ${m.role==='user'||m.sender==='user'?'from-user':''}"><span class="message-avatar">${m.role==='user'||m.sender==='user'?'你':'MX'}</span><div><small>${h(m.role||m.sender||'控制面')} · ${when(m.created_at||m.occurred_at)}</small><p>${h(m.text)}</p></div></div>`).join('')}${!c.messages.length&&!pending.length?empty(c.reachable!==true?'暂未读取控制面消息':thread?'当前会话暂无消息或待决策':'暂无任务会话'):''}</div><form id="message-form" class="message-composer"><label class="sr-only" for="message-text">发送研究消息</label><textarea id="message-text" name="text" maxlength="4000" placeholder="询问进度、讨论迁移方案，或提出新的研究目标…" required></textarea><div><span>消息不会修改资源授权</span><button class="btn primary" type="submit">发送消息 ${icon('arrow')}</button></div></form></section></div><section class="panel" style="margin-top:24px">${panelHead('决策审计','精确动作、版本和一次性授权记录')}<div class="audit-list">${d.decisions.map(v=>`<div><strong>${h(v.title)}</strong><span>${h(v.id)} · v${v.version}</span><code>${short(v.action_digest)}</code>${badge(v.status)}</div>`).join('')}</div></section>`;}
function publishing(c){
  const d=c.data,legacy=c.mode==='legacy';
  const remote=`<div class="actions">${button('配置远端目标','publish-target','','secondary','git')}${button('创建远端发布','publication','','primary','publish')}</div><div class="two-col" style="margin-top:16px"><section class="panel">${panelHead('远端发布目标')}<div class="target-list">${d.targets.map(v=>`<div class="target"><span class="target-icon">${icon('git')}</span><div><strong>${h(v.namespace||'专用命名空间')}</strong><p>${h(v.repo_prefix||'mxpilot-')} · ${h(v.visibility||'private')}</p><code>${h(v.branch_pattern||'mxpilot/<source-sha>/<run-id>')}</code></div>${button('权限测试','test-target',`data-id="${h(v.id)}"`,'secondary')}</div>`).join('')||empty('暂无远端发布目标')}</div></section><section class="panel">${panelHead('远端发布策略')}<div class="cap-list"><div class="fact-row"><span>策略</span>${badge(d.policy.publishing?.enabled?'ready':'unconfigured',d.policy.publishing?.enabled?'已启用':'未启用')}</div></div><div class="panel-foot">只发布审核后的代码与报告，不自动合并。远端配置与本机 Publisher 独立。</div></section></div><section class="panel" style="margin-top:16px">${panelHead('远端发布记录')}<div class="table-wrap"><table><thead><tr><th>运行</th><th>仓库 / 分支</th><th>阶段</th><th>状态</th><th></th></tr></thead><tbody>${d.publications.map(v=>`<tr><td><strong>${h(v.run_id)}</strong><details class="row-details"><summary>产物摘要</summary><code>${h(v.artifact_manifest_digest||'未提供')}</code></details></td><td>${v.repository_url?safeLink(v.repository_url,'查看仓库'):h(v.repository_id||'尚未建仓')}<small class="cell-sub">${h(v.branch||'等待分支')}</small></td><td>${h(v.stage||'等待处理')}</td><td>${badge(v.status)}</td><td>${button('重试','retry-publication',`data-id="${h(v.id)}" ${!['failed','push_failed'].includes(v.status)?'disabled':''}`,'secondary','retry')}</td></tr>`).join('')||'<tr><td colspan="5">暂无远端发布记录</td></tr>'}</tbody></table></div></section>`;
  const status=legacy?'Legacy 未实现':c.reachable===true?'V1':'等待连接';
  return heading('','研究发布','审核产物并发布到 Gitlink。')+`<details class="disclosure legacy-publishing"><summary>远端发布 · ${status}</summary><div class="disclosure-body">${remote}</div></details>`;
}
function settings(c){const d=c.data,p=d.policy,r=p.resources||{},b=p.budget||{},tiers=remoteResourceTiers(c);return heading('','策略与资产','设置执行范围，管理模型与知识来源。',button('连接服务配置','configure','','secondary','network')+button('查看 OpenAPI','open-contract','','secondary','plan'))+`<div class="settings-layout"><section class="panel">${panelHead('自动化策略',p.version?`当前 v${h(p.version)}`:'尚未读取远端策略')}<form id="policy-form" class="policy-form"><div class="form-grid">${field('并发运行上限','max_concurrent_runs',r.max_concurrent_runs??'','number','min="1" max="16" required')}${field('单次运行预算 / 元','per_run',b.per_run_minor==null?'':b.per_run_minor/100,'number','min="1" step="0.01" required')}${field('每日预算 / 元','daily',b.daily_minor==null?'':b.daily_minor/100,'number','min="1" step="0.01" required')}${field('每运行最大 attempts','max_attempts_per_run',r.max_attempts_per_run??'','number','min="1" max="10" required')}${field('单运行时限 / 秒','max_run_seconds',r.max_run_seconds??'','number','min="60" max="86400" required')}${field('空闲回收 / 分钟','idle',p.power?.auto_stop_idle_minutes??'','number','min="1" max="120" required')}</div><div class="policy-inline"><span>远端已确认档位</span>${tiers.length?tiers.map(v=>`<label><input type="checkbox" name="tiers" value="${v}" ${(r.gpu_tiers_gib||[]).includes(v)?'checked':''}>${v} GiB</label>`).join(''):'<span class="muted">显存档位待远端确认</span>'}</div><label class="switch-row"><span><strong>启用限定范围自动化</strong><small>按计划和预算派发，有限重试；当前作用于所连接控制面</small></span><input type="checkbox" name="enabled" ${p.enabled?'checked':''}></label><label class="switch-row"><span><strong>允许在已授权范围内升级显存档位</strong><small>不改变 dtype、token 上限或实验输入</small></span><input type="checkbox" name="escalation" ${r.allow_tier_escalation?'checked':''}></label><label class="switch-row"><span><strong>启用私有研究分支发布</strong><small>需要目标及发布能力；不会自动合并主分支</small></span><input type="checkbox" name="publishing" ${p.publishing?.enabled?'checked':''}></label><div class="field"><span>执行模型 · 保留用户指定版本</span><input value="gpt-6.1" readonly></div><p class="form-note">日预算时区：${h(b.timezone||'UTC')}。模型渠道可用性以能力测试为准，不静默更换模型。</p><button class="btn primary" type="submit" ${!p.version?'disabled title="尚未读取远端策略"':''}>${icon('shield')}保存并应用策略版本</button><p id="policy-error" class="form-error" role="alert"></p></form></section><div class="side-stack"><section class="panel">${panelHead('模型资产','revision 与权重哈希明确保留',button('登记','model-import','','text','plus'))}<div class="asset-list">${d.models.map(v=>`<div>${icon('box')}<section><strong>${h(v.name||v.id)}</strong><p>${h(v.revision||'未指定 revision')} · ${h(v.dtype||'float16')}</p><code>${short(v.sha256||v.hash)}</code></section>${badge(v.status||'ready')}</div>`).join('')||'<div class="quiet-empty">暂无模型资产</div>'}</div></section><section class="panel">${panelHead('Macawiki 知识库','公开固定来源，版本与引用可追溯',button('同步','sync-knowledge','','text','retry'))}<form id="knowledge-form" class="knowledge-search"><input name="q" placeholder="检索 MACA 文档…" aria-label="检索知识库" required><button class="btn secondary" type="submit">检索</button></form><div id="knowledge-results" class="knowledge-results">${(c.knowledge||[]).map(v=>`<article><strong>${h(v.title||v.name)}</strong><p>${h(v.excerpt||v.summary||v.text||'')}</p><small>${h(v.version||v.source||'来源待查询')}</small></article>`).join('')||'<p>搜索结果将保留公开来源范围与版本。</p>'}</div></section><details class="panel disclosure"><summary>协议与设计文档</summary><div class="doc-links disclosure-body"><a href="/openapi.json" target="_blank" rel="noopener">OpenAPI 3.1 ${icon('external')}</a><a href="/docs/CONSOLE_API_V1.md" target="_blank" rel="noopener">协议说明 ${icon('external')}</a><a href="/docs/IMPLEMENTATION_STATUS.md" target="_blank" rel="noopener">实现边界 ${icon('external')}</a><a href="/docs/REMOTE_AGENT_GUIDE.md" target="_blank" rel="noopener">远程 Agent 工作约定 ${icon('external')}</a><a href="/docs/RSI_EXPERIENCE_DESIGN.md" target="_blank" rel="noopener">RSI 与经验库设计 · 设计稿 ${icon('external')}</a><a href="/docs/CLAUDE_RSI_DESIGN_TASK.md" target="_blank" rel="noopener">Claude 设计任务书 ${icon('external')}</a></div></details></div></div>`;}
export const pages=Object.fromEntries(Object.entries({overview,discover,plans,compute,batches,runs,messages,publish:publishing,settings}).map(([key,render])=>[key,c=>render(realDisplayContext(c))]));
export {decisionCard};
