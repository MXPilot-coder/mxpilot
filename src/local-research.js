import { badge, button, empty, h, panelHead, safeLink, when } from './ui.js';

const groups = {
  plans: { heading: '本地迁移计划', create: '新建本地计划', empty: '还没有本地迁移计划' },
  notes: { heading: '本地研究记录', create: '添加研究记录', empty: '还没有本地研究记录' },
  models: { heading: '本地模型清单', create: '登记本地模型', empty: '还没有本地模型条目' },
};

export function renderLocalResearch(data, error, kind) {
  const group = groups[kind];
  const rows = data?.[kind] || [];
  const isPlan = kind === 'plans';
  const caption = isPlan ? '在本机保存项目、目标显存和验收标准。固定后的计划可导出。'
    : kind === 'models' ? '记录公开模型、固定 revision 和已知的权重摘要。'
      : '把发现、判断和待办保存在本机，供后续迁移参考。';
  const create = data ? button(group.create, 'local-research-edit', 'data-value="' + kind + '"', 'secondary', 'plus') : '';
  const content = rows.map(row => {
    const attrs = 'data-value="' + kind + '" data-id="' + h(row.id) + '"';
    const frozen = row.status === 'frozen';
    const details = isPlan
      ? '<p>' + safeLink(row.source_url, '项目来源') + ' · ' + (row.memory_gib === null ? '显存需求待确认' : h(row.memory_gib) + ' GiB（手填）') + '</p>'
        + '<p>源码提交 <code>' + h(row.source_commit || '待填写') + '</code></p>'
        + '<details class="row-details"><summary>验收标准</summary><p class="local-record-text">' + h(row.criteria) + '</p></details>'
      : kind === 'models'
        ? '<p>' + safeLink(row.source_url,'模型仓库') + ' · 本地登记</p><p>Revision <code>' + h(row.revision) + '</code></p><p>SHA-256 <code>' + h(row.sha256||'待核实') + '</code></p>'
        : '<p class="local-record-text">' + h(row.text) + '</p>';
    return '<article class="local-record"><div class="local-record-title"><h3>' + h(row.title) + '</h3>'
      + (isPlan ? badge(frozen ? 'ready' : 'pending', frozen ? '已固定 · 可导出' : '草稿') : '')
      + '</div>' + details + '<small>更新于 ' + h(when(row.updated_at)) + '</small>'
      + '<div class="actions">'
      + (frozen ? button('导出计划', 'local-research-export', attrs, 'secondary', 'download')
        + button('准备 SSH 任务', 'local-maca-prepare', attrs, 'secondary', 'terminal') : button('编辑', 'local-research-edit', attrs, 'secondary'))
      + (isPlan && !frozen && row.source_commit ? button('固定计划', 'local-research-freeze', attrs, 'secondary', 'shield') : '')
      + '</div></article>';
  }).join('');
  return '<section class="panel local-research">' + panelHead(group.heading, caption, create)
    + (error ? '<p class="form-error" role="status">' + h(error) + '</p>' : '')
    + (content ? '<div class="local-record-list">' + content + '</div>' : empty(data ? group.empty : error ? '本地记录暂不可读' : '正在读取本地记录'))
    + '</section>';
}

export function renderMacaWiki(data, error, query) {
  const terms = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = (data?.items || []).filter(card => {
    const haystack = [card.title, card.observation, card.suggestion, ...card.signals, ...card.families,
      card.environment.device, card.environment.maca_version, card.source_url].join(' ').toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
  const form = '<form id="local-maca-wiki-form" class="knowledge-search"><input name="query" value="'+h(query || '')+'" maxlength="120" placeholder="例如 rustbpe、kv-cache、C500" aria-label="搜索本地 MacaWiki"><button class="btn secondary" type="submit">搜索</button></form>';
  const list = rows.map(card => {
    const evidence = card.evidence.map(ref => ref.url
      ? '<a href="'+h(ref.url)+'" target="_blank" rel="noopener">'+h(ref.name)+'</a>'
      : '<span>'+h(ref.name)+' · <code title="'+h(ref.sha256)+'">'+h(ref.sha256.slice(0,12))+'</code></span>');
    return '<article class="local-record"><div class="local-record-title"><h3>'+h(card.title)+'</h3>'
      +badge('ready','有验收证据')+'</div><p>'+h(card.observation)+'</p><p>'+h(card.suggestion)+'</p><small>'
      +h([card.environment.device,'MACA '+card.environment.maca_version,card.environment.framework_version,card.scope==='project'?'原项目':'同环境'].filter(Boolean).join(' · '))
      +'</small><details class="row-details"><summary>适用范围与证据</summary><p>'+h(card.limit)+'</p>'
      +'<p>'+h(card.signals.join(' · '))+'</p><p>'+evidence.join(' · ')+'</p></details></article>';
  }).join('');
  const reviews = (data?.reviews || []).filter(review => terms.every(term =>
    [review.title, review.job_id, review.failure_code].join(' ').toLowerCase().includes(term)));
  const recent = reviews.slice(0, 10).map(review => '<li><strong>'+h(review.title)+'</strong> · '+h(
    review.outcome === 'accepted' ? review.evaluated_checks+' 项通过，'+review.lesson_keys.length+' 条经验候选'
      : ['失败复盘',review.remote_stage,review.failure_code].filter(Boolean).join(' · '))+' <code>'+h(review.job_id)+'</code></li>').join('');
  return '<section class="panel local-research">'+panelHead('本地 MacaWiki','将验收后的踩坑记录带入下一次 SSH 迁移。')
    +(error?'<p class="form-error" role="status">'+h(error)+'</p>':'')+(data?form:'')
    +(recent?'<details class="row-details"><summary>迁移复盘 · '+reviews.length+' 条</summary><ul>'+recent+'</ul></details>':'')
    +(list?'<div class="local-record-list">'+list+'</div>':empty(data?'没有匹配的经验':error?'本地经验暂不可读':'正在读取本地经验'))+'</section>';
}

export function renderLocalGuides(results,query){
  const input='<form id="local-guide-form" class="knowledge-search"><input name="query" value="'+h(query||'')+'" required maxlength="120" placeholder="搜索 MACA、SSH、评测或发布约定…" aria-label="搜索本地文档"><button class="btn secondary" type="submit">搜索</button></form>';
  const content=results?'<div class="knowledge-results">'+results.map(row=>'<article><strong><a href="'+h(row.path)+'" target="_blank" rel="noopener">'+h(row.title)+'</a></strong><p>'+h(row.excerpt)+'</p></article>').join('')+(results.length?'':'<p>没有匹配的本地文档。</p>')+'</div>':'';
  return '<section class="panel local-research">'+panelHead('本机项目文档','脱机查询运行、迁移和验收说明。')+input+content+'</section>';
}
