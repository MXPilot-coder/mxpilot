import {h,icon,badge,button,empty,heading,safeLink} from './ui.js';

export const ARCHIVE_PAGE_SIZE = 12;
const archiveTime = value => {
  const date = value && new Date(value);
  return date && Number.isFinite(date.valueOf()) ? new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/New_York'}).format(date)+' ET' : '未记录';
};
const archiveItems = archive => Array.isArray(archive?.items) ? archive.items : [];
const isAvailable = archive => archive?.available === true && Array.isArray(archive.items);
const kindName = kind => kind === 'paper' ? '论文' : kind === 'repository' ? '代码仓库' : '其他来源';
const infrastructureCategories = new Set(['inference', 'agent-harness']);
const infrastructureWatchlist = new Set(['sgl-project/sglang','metax-maca/vllm-metax','harbor-framework/harbor','karpathy/autoresearch']);

export function filteredArchiveItems(archive, {project = '', archiveKind = 'all'} = {}) {
  const query = String(project).trim().toLowerCase();
  return archiveItems(archive).filter(item => {
    const origins = Array.isArray(item.origins) ? item.origins : [];
    if (archiveKind === 'infra') {
      if (item.kind !== 'repository' || !(infrastructureWatchlist.has(item.repository?.toLowerCase()) ||
        origins.some(origin => infrastructureCategories.has(origin.category)))) return false;
    } else if (archiveKind !== 'all' && item.kind !== archiveKind) return false;
    const searchable = [item.title,item.repository,item.url,item.commit,item.id,...origins.flatMap(origin => [origin.type,origin.query,origin.category])].filter(Boolean).join(' ').toLowerCase();
    return !query || searchable.includes(query);
  });
}

export function archivePage(archive, filters = {}) {
  const items = filteredArchiveItems(archive, filters);
  const pageCount = Math.max(1, Math.ceil(items.length / ARCHIVE_PAGE_SIZE));
  const requested = Number(filters.archivePage);
  const page = Math.min(pageCount, Math.max(1, Number.isFinite(requested) ? Math.floor(requested) : 1));
  return {items:items.slice((page - 1) * ARCHIVE_PAGE_SIZE, page * ARCHIVE_PAGE_SIZE),total:items.length,page,pageCount};
}

export function renderDiscoveryViews(c) {
  const archived = isAvailable(c.discoveryArchive) ? archiveItems(c.discoveryArchive).length : '—';
  const current = c.mode !== 'mock' && c.reachable === true && Array.isArray(c.data?.projects) ? c.data.projects.filter(project => project.demo !== true).length : '—';
  const imported=Array.isArray(c.sourceLibrary?.items)?c.sourceLibrary.items.length:'—';
  const active=c.discoveryView||'current';
  return `<div class="discovery-views" role="group" aria-label="检索数据来源">${[['current','远程项目',current],['archive','已保存检索',archived],['library','我的来源',imported]].map(([key,label,count])=>button(`${label} <b>${count}</b>`,'discovery-view',`data-value="${key}" aria-pressed="${active===key}"`,active===key?'filter active':'filter')).join('')}</div>`;
}

function sourceStatus(item) {
  if (item.source_check?.result === 'reachable') return badge('ready','来源可达 · 历史检查');
  if (item.source_check?.result === 'timeout') return badge('pending','来源检查超时');
  return badge('pending','来源待核实');
}

function archiveCard(item) {
  const origins = Array.isArray(item.origins) ? item.origins : [];
  const check = item.source_check || {};
  const commit = item.commit || null;
  return `<article class="archive-card" data-archive-id="${h(item.id)}"><div class="archive-card-top"><span class="archive-kind">${icon(item.kind === 'paper' ? 'book' : 'git')}${kindName(item.kind)}</span>${sourceStatus(item)}</div><h3>${h(item.title || item.repository || item.id)}</h3><div class="archive-link">${safeLink(item.url,(item.kind === 'paper' ? item.url : item.repository || item.url) || '未记录来源链接')}</div><div class="archive-facts"><span>${commit ? `报告 commit <code title="${h(commit)}">${h(commit.slice(0,12))}</code>` : item.kind === 'paper' ? '论文条目 · 非可执行项目' : '未固定 commit'}</span><span>采集 ${h(archiveTime(item.observed_at))}</span></div>${item.kind==='repository'?button('创建本地计划','source-local-plan','data-value="archive" data-id="'+h(item.id)+'"','text'):''}<details class="archive-evidence"><summary>来源与检查详情</summary><div><p>记录 ID：<code>${h(item.id)}</code></p>${commit ? `<p>报告 commit：<code>${h(commit)}</code>。尚未独立核验提交与源码。</p>` : ''}${origins.length ? `<ul>${origins.map(origin => `<li><strong>${h(origin.type || '未标注来源')}</strong>${origin.category ? ` · ${h(origin.category)}` : ''}${origin.query ? `<p>检索式：<code>${h(origin.query)}</code></p>` : ''}</li>`).join('')}</ul>` : '<p>未记录原始检索式。</p>'}<p>来源检查：${h(check.result || '未记录')}${check.http_status ? ` · HTTP ${h(check.http_status)}` : ''}${check.method ? ` · ${h(check.method)}` : ''}<br>检查时间：${h(archiveTime(check.checked_at))}</p>${check.final_url ? `<p>最终来源：${safeLink(check.final_url,check.final_url)}</p>` : ''}<p>来源可达只说明当时 URL 有响应；代码、许可证、CUDA 相关性和迁移结果仍需核验。</p></div></details></article>`;
}

export function renderDiscoveryArchive(c) {
  const archive = c.discoveryArchive;
  const title = heading('','项目发现','已保存的检索项目与论文，断开 SSH 也可查看。');
  const views = renderDiscoveryViews(c);
  const docs = `<div class="archive-document-links"><a href="/docs/source-audit-2026-11-17.json" target="_blank" rel="noopener">完整检索清单 JSON ${icon('external')}</a><a href="/docs/source-audit-2026-11-17.md" target="_blank" rel="noopener">来源审计报告 ${icon('external')}</a><a href="/docs/run-audit-2026-11-17.md" target="_blank" rel="noopener">历史运行审计 ${icon('external')}</a></div>`;
  const error = c.discoveryArchiveError ? `<p class="archive-error" role="status">检索档案读取失败：${h(c.discoveryArchiveError)}${isAvailable(archive) ? '；保留上次读取的本地档案。' : ''}</p>` : '';
  if (!isAvailable(archive)) return title+views+error+`<section class="panel archive-empty">${empty(c.discoveryArchiveError ? '检索档案暂不可读' : archive?.available === false ? '尚无已保存检索档案' : '正在读取检索档案','原始审计文件仍可查看；档案尚未读取时不计为零个结果。')}${docs}</section>`;
  const all = archiveItems(archive);
  const repositories = all.filter(item => item.kind === 'repository').length;
  const papers = all.filter(item => item.kind === 'paper').length;
  const filters = c.filters || {};
  const pagination = archivePage(archive, filters);
  const kind = filters.archiveKind || 'all';
  return title+views+error+`<section class="archive-summary"><div><strong>${all.length}<small> 条已保存检索</small></strong><p>${repositories} 个代码仓库 · ${papers} 篇论文 · 本地只读档案</p></div><span>${icon('clock')} 来源快照 ${h(archiveTime(archive.captured_at))}</span></section><div class="discovery-toolbar archive-toolbar"><label class="search-box">${icon('search')}<input id="project-query" placeholder="搜索项目、论文、仓库或检索式…" value="${h(filters.project || '')}" aria-label="搜索项目"></label><div class="filter-group">${[['all','全部'],['infra','推理与 Agent'],['repository','代码仓库'],['paper','论文']].map(([value,label]) => button(label,'archive-kind',`data-value="${value}" aria-pressed="${kind === value}"`,kind === value?'filter active':'filter')).join('')}</div></div><p class="archive-boundary">候选来源保留原始采集与检查信息；未核验的 commit 保持未核验，论文只作为研究线索。</p><div class="archive-list">${pagination.items.map(archiveCard).join('') || empty('没有匹配结果','尝试其他关键词或切换来源类型。')}</div><div class="archive-pagination"><span>匹配 ${pagination.total} / ${all.length} 条 · 第 ${pagination.page} / ${pagination.pageCount} 页</span><div>${button('上一页','archive-page',`data-page="${pagination.page - 1}" ${pagination.page === 1 ? 'disabled' : ''}`,'secondary')}${button('下一页','archive-page',`data-page="${pagination.page + 1}" ${pagination.page === pagination.pageCount ? 'disabled' : ''}`,'secondary')}</div></div><details class="disclosure archive-provenance"><summary>档案来源与历史运行</summary><div class="disclosure-body"><p>本地检索档案独立于远程服务；切换连接模式不删除档案。</p><p>来源文件：<code>${h(archive.source?.file || 'source-audit-2026-11-17.json')}</code>${archive.source?.sha256 ? `<br>SHA-256：<code>${h(archive.source.sha256)}</code>` : ''}</p><p>“11 条已完成”属于历史运行报告，包含 GPU 与流程检查；原审计保留未复核范围，未合并为新完成任务。</p>${docs}</div></details>`;
}
