import {h,icon,badge,button,empty,heading,safeLink} from './ui.js';

export const SOURCE_PAGE_SIZE = 12;
const sourceItems = library => Array.isArray(library?.items) ? library.items.filter(item => item?.demo !== true) : [];
const sourceTime = value => {
  const date = value && new Date(value);
  return date && Number.isFinite(date.valueOf()) ? new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/New_York'}).format(date)+' ET' : '未记录';
};
const authorNames = authors => Array.isArray(authors) ? authors.map(author => typeof author === 'string' ? author : author?.name || [author?.given,author?.family].filter(Boolean).join(' ')).filter(Boolean) : [];
const providerNames = {github:'GitHub',arxiv:'arXiv',doi:'DOI',web:'论文网页'};
const sourceLink = (url,label) => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return h(label);
    return safeLink(parsed.href,label);
  } catch { return h(label); }
};

export function filteredSourceItems(library,{sourceQuery='',sourceKind='all'}={}) {
  const query = String(sourceQuery).trim().toLowerCase();
  return sourceItems(library).filter(item => {
    if (sourceKind !== 'all' && item.kind !== sourceKind) return false;
    const text = [item.title,item.user_title,item.url,item.canonical_url,item.repository_url,item.doi,item.arxiv_id,item.commit,item.provider,...authorNames(item.authors)].filter(Boolean).join(' ').toLowerCase();
    return !query || text.includes(query);
  });
}

export function sourceLibraryPage(library,filters={}) {
  const items = filteredSourceItems(library,filters);
  const pageCount = Math.max(1,Math.ceil(items.length/SOURCE_PAGE_SIZE));
  const requested = Number(filters.sourcePage);
  const page = Math.min(pageCount,Math.max(1,Number.isFinite(requested)?Math.floor(requested):1));
  return {items:items.slice((page-1)*SOURCE_PAGE_SIZE,page*SOURCE_PAGE_SIZE),total:items.length,page,pageCount};
}

function sourceCard(item) {
  const paper = item.kind === 'paper';
  const verified = item.metadata_status === 'verified';
  const url = item.canonical_url || item.url;
  const title = item.title || item.user_title || '标题待获取';
  const authors = authorNames(item.authors);
  const commit = !paper && verified && /^[a-f0-9]{40}$/i.test(item.commit || '') ? item.commit : null;
  const provenance = item.provenance || {};
  const warnings = Array.isArray(item.warnings) ? item.warnings.filter(value => typeof value === 'string' && value.trim()) : [];
  return `<article class="source-library-card" data-source-id="${h(item.id)}"><div class="source-library-card-top"><span class="source-library-kind">${icon(paper?'book':'git')}${paper?'论文':'代码仓库'}<small>${h(providerNames[item.provider] || '公开来源')}</small></span>${badge(verified?'ready':'pending',verified?'来源元数据已读取':'元数据待补全')}</div><h3>${h(title)}</h3>${item.user_title?`<p class="source-library-user-title">用户填写标题：${h(item.user_title)}${verified?'':' · 来源尚未确认'}</p>`:''}<div class="source-library-link">${sourceLink(url,url || '未记录来源链接')}</div>${authors.length?`<p class="source-library-authors">${h(authors.join('、'))}</p>`:''}${item.description?`<p class="source-library-description">${h(item.description)}</p>`:''}<div class="source-library-facts">${paper?`<span>${item.doi?`DOI <code>${h(item.doi)}</code>`:item.arxiv_id?`arXiv <code>${h(item.arxiv_id)}</code>`:'论文来源 · 尚未登记标识符'}</span>`:`<span>${commit?`已固定 commit <code title="${h(commit)}">${h(commit.slice(0,12))}</code>`:'未固定 commit'}</span><span>${h(item.license || '许可证待核实')}</span>`}<span>导入 ${h(sourceTime(item.created_at))}</span></div>${!paper?button('创建本地计划','source-local-plan','data-value="library" data-id="'+h(item.id)+'"','text'):''}${paper&&item.repository_url?`<div class="source-library-related">${icon('git')}关联代码：${sourceLink(item.repository_url,item.repository_url)}<span>用户关联 · 未验证与论文的对应关系</span></div>`:''}<details class="source-library-provenance"><summary>来源与导入记录</summary><div><p>记录 ID：<code>${h(item.id)}</code></p><p>获取来源：${h(provenance.metadata_source || '尚未取得来源元数据')}<br>获取时间：${h(sourceTime(provenance.fetched_at))}<br>检查结果：${h(provenance.check_result || '未记录')}</p>${provenance.url?`<p>元数据接口：${sourceLink(provenance.url,provenance.url)}</p>`:''}${item.requested_ref?`<p>请求版本：<code>${h(item.requested_ref)}</code></p>`:''}${commit?`<p>完整 commit：<code>${h(commit)}</code></p>`:''}${warnings.length?`<ul class="source-library-warnings" aria-label="来源检查提示">${warnings.map(warning=>`<li>${h(warning)}</li>`).join('')}</ul>`:''}<p>${verified?'来源元数据已读取；代码可执行性、CUDA 相关性与迁移结果仍需另行验证。':'已保存链接，尚未成功读取完整元数据；标题、作者、commit 与许可证中的未知项保留为空。'}</p><p>仅保存研究来源，未创建迁移任务，也未调用远程 GPU。</p></div></details></article>`;
}

export function renderSourceLibrary(c) {
  const library = c.sourceLibrary;
  const loaded = Array.isArray(library?.items);
  const error = c.sourceLibraryError;
  const title = heading('','项目发现','导入真实论文与代码来源，资料保存在本机。',button('导入来源','source-import','','primary','plus'));
  const notice = error ? `<p class="source-library-error" role="status">导入库读取失败：${h(error)}${loaded?'；保留上次读取的来源。':''}</p>` : '';
  if (!loaded) return title+notice+`<section class="panel source-library-empty">${empty(error?'导入库暂不可读':'正在读取手动导入来源','既有检索档案与远程项目仍独立保留。')}</section>`;
  const all = sourceItems(library);
  const filters = c.filters || {};
  const page = sourceLibraryPage(library,filters);
  const kind = filters.sourceKind || 'all';
  const papers = all.filter(item=>item.kind==='paper').length;
  const repositories = all.filter(item=>item.kind==='repository').length;
  return title+notice+`<section class="source-library-summary"><div><strong>${all.length}<small> 条手动导入来源</small></strong><p>${repositories} 个代码仓库 · ${papers} 篇论文</p></div><span>${icon('shield')}本机保存 · 导入不启动迁移</span></section><div class="discovery-toolbar source-library-toolbar"><label class="search-box">${icon('search')}<input id="source-query" placeholder="搜索标题、作者、GitHub 或 DOI…" value="${h(filters.sourceQuery || '')}" aria-label="搜索导入来源"></label><div class="filter-group">${[['all','全部'],['repository','代码仓库'],['paper','论文']].map(([value,label])=>button(label,'source-kind',`data-value="${value}" aria-pressed="${kind===value}"`,kind===value?'filter active':'filter')).join('')}</div></div><p class="source-library-boundary">支持 GitHub、arXiv、DOI 和公开论文网址。元数据未取得时明确标记，论文只作为研究来源。</p><div class="source-library-list">${page.items.map(sourceCard).join('') || empty(all.length?'没有匹配来源':'还没有手动导入来源',all.length?'试试其他关键词或切换类型。':'点击“导入来源”，粘贴论文或 GitHub 链接。')}</div><div class="source-library-pagination"><span>匹配 ${page.total} / ${all.length} 条 · 第 ${page.page} / ${page.pageCount} 页</span><div>${button('上一页','source-page',`data-page="${page.page-1}" ${page.page===1?'disabled':''}`,'secondary')}${button('下一页','source-page',`data-page="${page.page+1}" ${page.page===page.pageCount?'disabled':''}`,'secondary')}</div></div>`;
}
