import test from 'node:test';
import assert from 'node:assert/strict';
import {renderSourceLibrary,filteredSourceItems,sourceLibraryPage,SOURCE_PAGE_SIZE} from '../src/source-library-ui.js';

const context=(items=[],overrides={})=>({sourceLibrary:{schema_version:1,items},sourceLibraryError:null,filters:{sourceQuery:'',sourceKind:'all',sourcePage:1},...overrides});
const repository={id:'source-repo',kind:'repository',provider:'github',url:'https://github.com/example/kernel',title:'Kernel research',commit:'a'.repeat(40),license:'MIT',metadata_status:'verified',created_at:'2026-11-18T06:00:00Z',provenance:{fetched_at:'2026-11-18T06:00:00Z',metadata_source:'GitHub API',check_result:'reachable'}};
const paper={id:'source-paper',kind:'paper',provider:'doi',url:'https://doi.org/10.1000/example',title:'A kernel paper',authors:['Ada Researcher'],doi:'10.1000/example',metadata_status:'verified',repository_url:'https://github.com/example/kernel'};

test('manual source library presents repository and paper metadata without claiming a migration',()=>{
  const html=renderSourceLibrary(context([repository,paper]));
  assert.match(html,/2<small> 条手动导入来源/);
  assert.match(html,/1 个代码仓库 · 1 篇论文/);
  assert.match(html,/data-action="source-import"/);
  assert.match(html,/已固定 commit/);
  assert.match(html,/aaaaaaaaaaaa/);
  assert.match(html,/Ada Researcher/);
  assert.match(html,/用户关联 · 未验证与论文的对应关系/);
  assert.match(html,/导入不启动迁移/);
  assert.doesNotMatch(html,/迁移成功|迁移完成|GPU 正确性通过|data-action="(?:estimate|run-action|create-batch|publication|demo)"/);
});

test('pending or missing metadata preserves unknown fields and identifies user-provided titles',()=>{
  const pending={...repository,id:'pending',title:null,user_title:'My saved link',metadata_status:'pending_metadata',commit:'a'.repeat(40),license:null};
  const html=renderSourceLibrary(context([pending]));
  assert.match(html,/My saved link/);
  assert.match(html,/用户填写标题/);
  assert.match(html,/来源尚未确认/);
  assert.match(html,/元数据待补全/);
  assert.match(html,/未固定 commit/);
  assert.match(html,/许可证待核实/);
  assert.doesNotMatch(html,/已固定 commit|aaaaaaaaaaaa|来源元数据已读取/);
});

test('search and type filters span all saved sources and pagination clamps after filtering',()=>{
  const items=Array.from({length:27},(_,index)=>({...repository,id:'repo-'+index,title:'Kernel '+index})).concat(paper);
  const library={items};
  assert.equal(filteredSourceItems(library,{sourceKind:'paper'}).length,1);
  assert.equal(filteredSourceItems(library,{sourceQuery:'Ada Researcher'}).length,1);
  assert.equal(filteredSourceItems(library,{sourceQuery:'10.1000/example'}).length,1);
  const seen=[];
  for(let index=1;index<=sourceLibraryPage(library).pageCount;index++){
    const page=sourceLibraryPage(library,{sourcePage:index});
    assert.ok(page.items.length<=SOURCE_PAGE_SIZE);
    seen.push(...page.items.map(item=>item.id));
  }
  assert.deepEqual(seen,items.map(item=>item.id));
  assert.equal(sourceLibraryPage(library,{sourceQuery:'Ada',sourcePage:999}).page,1);
  assert.equal(sourceLibraryPage(library,{sourcePage:-99}).page,1);
});

test('unreadable library is distinct from empty data and demonstration rows are never included',()=>{
  const missing=renderSourceLibrary(context([],{sourceLibrary:null}));
  assert.match(missing,/正在读取手动导入来源/);
  assert.doesNotMatch(missing,/0<small>/);
  const failed=renderSourceLibrary(context([],{sourceLibrary:null,sourceLibraryError:'read error'}));
  assert.match(failed,/导入库暂不可读/);
  assert.doesNotMatch(failed,/0<small>/);
  assert.match(renderSourceLibrary(context([])),/还没有手动导入来源/);
  assert.equal(filteredSourceItems({items:[{...repository,demo:true}]}).length,0);
});

test('source text and provenance are escaped and hostile links cannot become clickable',()=>{
  const hostile='<img src=x onerror=alert(1)>';
  const item={...paper,title:hostile,user_title:hostile,url:'javascript:alert(1)',authors:[hostile],repository_url:'https://user:secret@example.com/path',doi:hostile,provenance:{metadata_source:hostile,url:'data:text/html,test',check_result:hostile}};
  const html=renderSourceLibrary(context([item],{sourceLibraryError:hostile}));
  assert.doesNotMatch(html,/<img|href="(?:javascript:|data:|https:\/\/user:secret)/);
  assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('metadata warnings remain visible as escaped source-check details',()=>{
  const item={...repository,metadata_status:'pending_metadata',warnings:['来源请求超时，请稍后重试。','<script>alert(1)</script>',null,17,'']};
  const html=renderSourceLibrary(context([item]));
  assert.match(html,/aria-label="来源检查提示"/);
  assert.match(html,/来源请求超时，请稍后重试。/);
  assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<script>|<li>null<\/li>|<li>17<\/li>|<li><\/li>/);
});
