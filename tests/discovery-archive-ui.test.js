import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ARCHIVE_PAGE_SIZE,archivePage,filteredArchiveItems,renderDiscoveryArchive} from '../src/discovery-archive.js';

const source = JSON.parse(await readFile(new URL('../docs/source-audit-2026-11-17.json',import.meta.url),'utf8'));
const archive = {available:true,captured_at:source.source.fetched_at,source:{file:'docs/source-audit-2026-11-17.json'},items:source.candidates};
const context = (overrides = {}) => ({discoveryArchive:archive,discoveryView:'archive',filters:{project:'',archiveKind:'all',archivePage:1},data:{projects:[{id:'mock-project'}]},mode:'mock',...overrides});

test('推理与 Agent 筛选保留待选仓库的来源，并排除论文和单算子候选', () => {
  const repos = filteredArchiveItems(archive,{archiveKind:'infra'});
  assert.ok(repos.some(item=>item.repository==='jmaczan/tiny-vllm'));
  assert.ok(repos.some(item=>item.repository==='harbor-framework/harbor'));
  assert.ok(repos.every(item=>item.kind==='repository'));
  assert.ok(!repos.some(item=>item.repository==='Dao-AILab/flash-attention'));
  assert.match(renderDiscoveryArchive(context()),/推理与 Agent/);
});

test('完整 74 条档案通过分页全部可达，论文和仓库均保持原始身份', () => {
  assert.equal(archive.items.length,74);
  assert.equal(filteredArchiveItems(archive,{archiveKind:'repository'}).length,59);
  assert.equal(filteredArchiveItems(archive,{archiveKind:'paper'}).length,15);
  const seen = [];
  const pageCount = archivePage(archive).pageCount;
  for (let page = 1; page <= pageCount; page++) {
    const result = archivePage(archive,{archivePage:page});
    assert.ok(result.items.length <= ARCHIVE_PAGE_SIZE);
    seen.push(...result.items.map(item => item.id));
    const html = renderDiscoveryArchive(context({filters:{archivePage:page}}));
    for (const item of result.items) assert.ok(html.includes(`data-archive-id="${item.id}"`));
  }
  assert.deepEqual(seen,archive.items.map(item => item.id));
  assert.equal(new Set(seen).size,74);
  assert.equal(archivePage(archive,{archivePage:999}).page,pageCount);
});

test('搜索覆盖所有页与原始检索式，筛选后页数正确收敛', () => {
  const last = archive.items.at(-1);
  const searched = archivePage(archive,{project:last.id,archivePage:999});
  assert.deepEqual(searched.items.map(item => item.id),[last.id]);
  assert.equal(searched.page,1);
  assert.equal(searched.pageCount,1);
  const query = archive.items.find(item => item.origins?.some(origin => origin.query))?.origins.find(origin => origin.query).query;
  assert.ok(filteredArchiveItems(archive,{project:query}).length > 0);
  assert.equal(archivePage(archive,{project:'no-matching-local-source-001'}).total,0);
});

test('档案保留未知 commit 与历史超时含义，不提供迁移执行动作', () => {
  const timeout = archive.items.find(item => item.source_check?.result === 'timeout');
  const html = renderDiscoveryArchive(context({filters:{project:timeout.id}}));
  assert.match(html,/来源检查超时/);
  assert.match(html,/未固定 commit/);
  assert.doesNotMatch(html,/HTTP 0|data-select-project|data-action="(?:estimate|estimate-selected|import|scan|create-batch|publication)"/);
  assert.doesNotMatch(html,/可执行适配器|迁移完成|迁移成功/);
  const allHtml = renderDiscoveryArchive(context());
  assert.match(allHtml,/74<small> 条已保存检索/);
  assert.match(allHtml,/59 个代码仓库 · 15 篇论文/);
  assert.match(allHtml,/ET/);
});

test('归档标题、链接标签、检索式与错误按文本展示，危险 URL 不生成链接', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const custom = {available:true,items:[{id:'item-1',kind:'repository',title:hostile,repository:hostile,url:'javascript:alert(1)',commit:null,origins:[{type:hostile,category:hostile,query:hostile},{type:'second-origin',query:'other query'}],source_check:{result:'reachable',http_status:200,final_url:'https://example.com/'}}]};
  const html = renderDiscoveryArchive(context({discoveryArchive:custom,discoveryArchiveError:hostile}));
  assert.doesNotMatch(html,/<img|href="javascript:/);
  assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html,/second-origin/);
  assert.match(html,/other query/);
  assert.match(html,/保留上次读取的本地档案/);
});

test('无档案和读取错误不冒充零结果，不回退为 Mock 项目', () => {
  const missing = renderDiscoveryArchive(context({discoveryArchive:{available:false,items:[]}}));
  assert.match(missing,/尚无已保存检索档案/);
  assert.match(missing,/已保存检索 <b>—<\/b>/);
  assert.doesNotMatch(missing,/0<small> 条已保存检索|data-archive-id="mock-project"/);
  const error = renderDiscoveryArchive(context({discoveryArchive:null,discoveryArchiveError:'读取失败'}));
  assert.match(error,/检索档案读取失败/);
  assert.match(error,/检索档案暂不可读/);
  assert.doesNotMatch(error,/正在读取检索档案/);
  assert.doesNotMatch(error,/data-archive-id=/);
});

test('论文即使附有仓库字段仍显示论文链接与研究线索身份', () => {
  const paper = archive.items.find(item => item.kind === 'paper' && item.repository);
  assert.ok(paper);
  const html = renderDiscoveryArchive(context({filters:{project:paper.id}}));
  assert.match(html,/论文条目 · 非可执行项目/);
  assert.ok(html.includes(paper.url));
  assert.doesNotMatch(html,/data-select-project|data-action="estimate"/);
});
