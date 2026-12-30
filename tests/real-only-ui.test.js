import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pages,decisionCard} from '../src/pages.js';
import {renderDiscoveryArchive} from '../src/discovery-archive.js';
import {realDisplayContext,remoteResourceTiers} from '../src/connection-mode.js';

const collections=['projects','workers','runs','batches','decisions','estimates','plans','models','threads','targets','publications','offers','connectors','scans','artifacts'];
const data=()=>({...Object.fromEntries(collections.map(key=>[key,[]])),policy:{},capabilities:{},legacyEnvironment:null});
const context=(overrides={})=>({data:data(),mode:'legacy',reachable:false,stale:false,lastSync:null,settings:{},connections:[],messages:[],knowledge:[],selected:new Set(),planSelection:new Set(),filters:{project:'',category:'全部',archiveKind:'all',archivePage:1},discoveryView:'archive',...overrides});
const audit=JSON.parse(await readFile(new URL('../docs/source-audit-2026-11-17.json',import.meta.url),'utf8'));
const archive={available:true,items:audit.candidates,captured_at:audit.source.fetched_at};

test('saved discovery stays complete and no demonstration selector is offered',()=>{
  const html=renderDiscoveryArchive(context({mode:'mock',discoveryArchive:archive,data:{...data(),projects:[{id:'sample',demo:true}]}}));
  assert.match(html,/74<small> 条已保存检索/);
  assert.match(html,/远程项目 <b>—<\/b>/);
  assert.doesNotMatch(html,/演示项目|当前控制面|Mock|data-action="demo"/);
});

test('a lingering old Mock session cannot turn saved examples into remote resources or counts',()=>{
  const original=context({mode:'mock',reachable:true,data:{...data(),workers:[{id:'fake32',name:'fake32',gpus:[{tier_gib:32}]}],runs:[{id:'fake-run',status:'completed'}],policy:{budget:{per_run_minor:5000}}}});
  const safe=realDisplayContext(original);
  assert.equal(safe.reachable,false);
  assert.equal(safe.mode,'legacy');
  assert.deepEqual(safe.data.workers,[]);
  assert.deepEqual(safe.data.policy,{});
  assert.equal(original.data.workers.length,1);
  const html=pages.compute(original);
  assert.doesNotMatch(html,/fake32|32<small>|64<small>|事件流已连接/);
  assert.match(html,/尚无已确认的远程 Worker/);
  assert.match(html,/未配置 API 地址/);
});

test('only confirmed non-demo remote resources produce selectable tiers',()=>{
  const c=context({mode:'v1',reachable:true,data:{...data(),workers:[{id:'real16',name:'C500 slice',status:'idle',gpus:[{tier_gib:16,total_gib:15.25,available_gib:14}],available_slots:1},{id:'fake32',name:'fake32',demo:true,gpus:[{tier_gib:32}]}],offers:[{demo:true,status:'available',tier_gib:64}],policy:{version:2,resources:{gpu_tiers_gib:[16,32,64]}}}});
  assert.deepEqual(remoteResourceTiers(c),[16]);
  const html=pages.settings(c);
  assert.match(html,/name="tiers" value="16"/);
  assert.doesNotMatch(html,/name="tiers" value="(?:32|64)"/);
  const compute=pages.compute(c);
  assert.match(compute,/C500 slice/);
  assert.match(compute,/报告总量 15.25 GiB/);
  assert.doesNotMatch(compute,/fake32/);
});

test('offline workers retain historical capacity without claiming live availability',()=>{
  const c=context({mode:'v1',stale:true,data:{...data(),workers:[{id:'real16',name:'C500 saved',status:'online',gpus:[{tier_gib:16,total_gib:15.25,available_gib:14}],available_slots:1}]}});
  const html=pages.compute(c);
  assert.match(html,/C500 saved/);
  assert.match(html,/历史记录 · 待刷新/);
  assert.match(html,/可用 未确认/);
  assert.deepEqual(remoteResourceTiers(c),[]);
});

test('physical card memory does not become allocated capacity or an available tier',()=>{
  const c=context({mode:'v1',reachable:true,data:{...data(),workers:[{id:'slice16',name:'C500 16G slice',status:'idle',gpus:[{tier_gib:16,total_gib:64,visible_quota_gib:15.625,available_gib:15.25}]},{id:'physical-only',name:'Card inventory',status:'online',gpus:[{total_gib:64}]}]}});
  assert.deepEqual(remoteResourceTiers(c),[16]);
  const html=pages.compute(c);
  assert.match(html,/报告总量 64 GiB/);
  assert.match(html,/分配配额 15.625 GiB/);
  assert.match(html,/可用 15.25 GiB/);
  assert.doesNotMatch(html,/64<small>GiB 档位|分配配额 64|可用 64/);
  c.data.workers[0].gpus[0].available_gib=64;
  assert.match(pages.compute(c),/可用 待重新核验/);
});

test('a verified loopback API is visible independently of saved Bridge connections',()=>{
  const c=context({reachable:true,settings:{target_url:'http://127.0.0.1:48173'},connections:[]});
  const html=pages.compute(c);
  assert.match(html,/当前真实控制面 · LEGACY/);
  assert.match(html,/http:\/\/127\.0\.0\.1:48173/);
  assert.match(html,/API 已验证 · 本地转发地址/);
  assert.match(html,/暂无由 Bridge 管理的 SSH 节点/);
  assert.equal(c.connections.length,0);
});

test('a connected SSH node shows its own failed API check and measured GPU separately from the selected target',()=>{
  const mode='v1', target_url='http://127.0.0.1:48173';
  const html=pages.compute(context({mode,reachable:true,settings:{target_url},
    controlPlaneStatus:{status:'unreachable',target_url,mode,message:'旧地址的 API 未响应'},
    connections:[{id:'mx',transport:'ssh',trust_status:'trusted',connected:true,local_forward_url:'http://127.0.0.1:11838',
      label:'新节点',host:'host.example',port:22,username:'root',control_plane_target:'127.0.0.1:8000',can_observe:true,
      control_plane:{status:'unreachable',mode:null,checked_at:'2026-11-19T08:30:16Z',message:'此节点的 API 未响应'},
      observation:{observed_at:'2026-11-19T08:30:16Z',gpu_name:'MetaX C500',memory_total_mib:65536,memory_used_mib:826,codex_installed:false}
    }]
  }));
  assert.match(html,/SSH 隧道已建立/);
  assert.match(html,/此节点的 API 未响应/);
  assert.match(html,/<details class="row-details compute-node-api"[^>]*><summary>自动调度 API<\/summary>[\s\S]*?此节点的 API 未响应/);
  assert.match(html,/当前控制面 API 不可达/);
  assert.match(html,/<details class="panel disclosure compute-scheduling"[^>]*><summary>自动调度设置<\/summary>[\s\S]*?当前控制面 API 不可达/);
  assert.match(html,/旧地址的 API 未响应/);
  assert.match(html,/data-action="check-connection-api"/);
  assert.match(html,/data-action="observe-connection"/);
  assert.match(html,/物理显存<\/dt><dd>64 GiB/);
  assert.match(html,/上次探测 · 未找到 CLI/);
  assert.doesNotMatch(html,/data-action="activate-connection"|64<small>GiB 档位/);
});

test('activation is available only for a live trusted tunnel with a verified API protocol',()=>{
  const node={id:'mx',transport:'ssh',trust_status:'trusted',connected:true,local_forward_url:'http://127.0.0.1:11838',
    host:'host.example',port:22,username:'root',control_plane:{status:'ready',mode:'legacy'}};
  assert.match(pages.compute(context({connections:[node]})),/data-action="activate-connection"/);
  const activeSettings={target_url:node.local_forward_url};
  assert.doesNotMatch(pages.compute(context({mode:'legacy',settings:activeSettings,connections:[node]})),/data-action="activate-connection"/);
  assert.match(pages.compute(context({mode:'v1',settings:activeSettings,connections:[node]})),/data-action="activate-connection"[^>]*>[^<]*<svg[^>]+><path [^>]+\/><\/svg>修正控制面协议/);
  for (const connection of [{...node,connected:false},{...node,trust_status:'changed'},{...node,control_plane:{status:'ready',mode:null}}]) {
    assert.doesNotMatch(pages.compute(context({connections:[connection]})),/data-action="activate-connection"/);
  }
});

test('remote development tools follow the SSH capability and preserve partial installation evidence',()=>{
  const connection={id:'mx',transport:'ssh',trust_status:'trusted',connected:true,can_setup_toolchain:true,
    local_forward_url:'http://127.0.0.1:11838',host:'host.example',port:22,username:'root',control_plane:{status:'unreachable'},
    toolchain_operations:{
      codex:{id:'codex-1',status:'succeeded',result:{version:'0.167.2',installed:true,configured:true,model_verified:true,model:'gpt-6.2-sol'}},
      claude:{id:'claude-1',status:'failed',result:{installed:true,configured:true,model_verified:false},
        error:{message:'网关返回 <unauthorized>'}}
    }
  };
  const html=pages.compute(context({connections:[connection]}));
  assert.match(html,/安装与配置 Codex/);
  assert.match(html,/安装与配置 Claude Code/);
  assert.match(html,/已安装[\s\S]*已配置[\s\S]*模型接口已验证/);
  assert.match(html,/Claude Code[\s\S]*模型接口未通过[\s\S]*&lt;unauthorized&gt;/);
  assert.doesNotMatch(html,/<unauthorized>/);
  const offline=pages.compute(context({connections:[{...connection,connected:false}]}));
  assert.match(offline,/模型接口已验证/);
  assert.doesNotMatch(offline,/data-action="setup-toolchain"/);
  connection.toolchain_operations.claude={id:'claude-2',status:'running'};
  assert.match(pages.compute(context({connections:[connection]})),/data-action="setup-toolchain"[^>]*disabled/);
});

test('live CLI telemetry and a historical package download failure are shown independently',()=>{
  const connection={id:'mx',transport:'ssh',trust_status:'trusted',connected:true,can_observe:true,
    local_forward_url:'http://127.0.0.1:11838',host:'host.example',port:22,username:'root',
    observation:{observed_at:new Date().toISOString(),gpu_name:'MetaX C500',memory_used_mib:826,
      codex_installed:true,codex_version:'0.167.2'},
    toolchain_operations:{codex:{status:'failed',result:{installed:false,configured:false,model_verified:false},
      error:{message:'节点下载官方 npm 安装包超时。'}}}};
  const html=pages.compute(context({connections:[connection]}));
  assert.match(html,/SSH 环境 · 每 10 秒更新/);
  assert.match(html,/节点探测 · 已找到 CLI 0\.167\.2[\s\S]*上次安装与配置记录 · 失败/);
  assert.doesNotMatch(html,/配置未通过|模型接口未通过/);
  const stale=pages.compute(context({connections:[connection],computeObservationErrors:new Set(['mx'])}));
  assert.match(stale,/上次 SSH 快照 · 采集失败，等待重试/);
  assert.match(stale,/上次探测 · 已找到 CLI 0\.167\.2/);
});

test('the same trusted SSH target appears once and keeps each tunnel accessible',()=>{
  const node={id:'mx',label:'沐曦 C500',transport:'ssh',trust_status:'trusted',trusted_fingerprint:'SHA256:example',connected:true,
    local_forward_url:'http://127.0.0.1:11838',host:'host.example',port:32222,username:'root+vm1',control_plane_target:'127.0.0.1:8000',
    control_plane:{status:'unreachable',checked_at:'2026-11-19T08:30:16Z',message:'此节点的 API 未响应'}};
  const duplicate={...node,id:'duplicate',label:node.host,local_forward_url:'http://127.0.0.1:11839'};
  const other={...node,id:'other',username:'root+vm2',label:'另一台实例',connected:false,local_forward_url:undefined};
  const separatePort={...other,id:'separate-port',username:node.username,control_plane_target:'127.0.0.1:9000'};
  const settings={target_url:duplicate.local_forward_url};
  const html=pages.compute(context({settings,connections:[node,other,duplicate,separatePort]}));
  assert.equal((html.match(/<article class="compute-node">/g)||[]).length,3);
  assert.equal((html.match(/调度 API 未连通/g)||[]).length,1);
  assert.match(html,/<h3>沐曦 C500<\/h3>/);
  assert.match(html,/同节点其他连接记录 · 1 条/);
  assert.match(html,/data-action="check-connection-api" data-id="duplicate"/);
  assert.match(html,/data-action="disconnect-connection" data-id="mx"[^>]*>断开此记录的 SSH/);
  assert.match(html,/root\+vm2@host.example/);
});

test('no policy defaults, fabricated tiers or demo progression are displayed',()=>{
  const c=context();
  const settings=pages.settings(c);
  assert.match(settings,/显存档位待远端确认/);
  assert.match(settings,/name="per_run" type="number" value=""/);
  assert.match(settings,/disabled title="尚未读取远端策略"/);
  assert.doesNotMatch(settings,/name="tiers" value="(?:16|32|64)"/);
  assert.doesNotMatch(pages.batches(c),/演示推进|data-action="demo"/);
  const decision=decisionCard(c.data,{id:'d',version:1,title:'待确认资源',action:{},options:[]});
  assert.doesNotMatch(decision,/>16 GiB|>32 GiB/);
  assert.match(decision,/未提供 GiB/);
});
