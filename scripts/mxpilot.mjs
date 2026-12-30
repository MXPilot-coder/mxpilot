import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { sshModelPresets } from '../backend/ssh-preset.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const port=Number(process.env.MXPILOT_PORT || 4173);
const destination=`http://127.0.0.1:${port}`;
const consoleUrl=destination+'/#batches';
const discoveryUrl=destination+'/#discover';
const hash=value=>createHash('sha256').update(value).digest('hex');

async function apiSession() {
  const response=await fetch(destination+'/local/v1/session',{signal:AbortSignal.timeout(2500)});
  if (!response.ok) throw new Error('本机 Bridge 会话不可用。');
  const session=await response.json();
  const cookie=response.headers.get('set-cookie')?.split(';')[0];
  if (!cookie?.startsWith('mxpilot_session=') || !session.csrf_token) throw new Error('4173 端口上的服务缺少 MXPilot 会话。');
  return async (route, body, key) => {
    const request=await fetch(destination+'/local/v1'+route,{method:body?'POST':'GET',
      signal:AbortSignal.timeout(30000),headers:{Cookie:cookie, ...(body?{'Content-Type':'application/json',
        'X-CSRF-Token':session.csrf_token,'Idempotency-Key':key}:{})}, body:body?JSON.stringify(body):undefined});
    const result=await request.json();
    if (!request.ok) throw new Error(result.error?.message || `Bridge HTTP ${request.status}`);
    return result;
  };
}

async function bridge() {
  try { return await apiSession(); }
  catch (error) {
    if (error.cause?.code!=='ECONNREFUSED') throw error;
  }
  const child=spawn(process.execPath,['server.mjs'],{cwd:root,detached:true,stdio:'ignore',windowsHide:true,
    env:{...process.env,MXPILOT_NO_OPEN:'1',MXPILOT_PORT:String(port)}});
  child.unref();
  for (let attempt=0;attempt<25;attempt++) {
    await delay(250);
    try { return await apiSession(); }
    catch (error) { if (error.cause?.code!=='ECONNREFUSED') throw error; }
  }
  throw new Error('无法启动本机 Bridge。请在工作台目录运行 npm start 查看错误。');
}

function openConsole(url=consoleUrl) {
  const commands={win32:['rundll32.exe',['url.dll,FileProtocolHandler',url]],
    darwin:['open',[url]],linux:['xdg-open',[url]]};
  const command=commands[process.platform];
  if (!command) return;
  const child=spawn(command[0],command[1],{stdio:'ignore',detached:true});
  child.on('error',()=>{});
  child.unref();
}

async function main() {
  const [verb, ...args]=process.argv.slice(2);
  if (!['open','status','start','infra'].includes(verb)) {
    throw new Error('用法：node scripts/mxpilot.mjs open | status | infra [--dispatch] | start <inference-models|llama.cpp|whisper.cpp|sglang-c500|vllm-pd-c500> [--node ID] [--auto-publish] [--no-open]；批次文件用 start --batch <JSON 文件>。');
  }
  const call=await bridge();
  if (verb==='open') {
    openConsole();
    return {console_url:consoleUrl};
  }
  if (verb==='status') return {console_url:consoleUrl,batches:(await call('/ssh-batches')).items};
  if (verb==='infra' && !args.includes('--dispatch')) {
    if(args.includes('--auto-publish'))throw new Error('Infra 自动发布需要 --dispatch。');
    if (!args.includes('--no-open')) openConsole(discoveryUrl);
    return {console_url:discoveryUrl,scan:await call('/discovery/infra',{dispatch:false},randomUUID())};
  }

  if (!args.includes('--no-open')) openConsole(verb==='infra'?discoveryUrl:consoleUrl);
  const {items:connections}=await call('/connections');
  const explicitNode=args.includes('--node') ? args[args.indexOf('--node')+1] : null;
  const nodes=connections.filter(node=>node.can_run_ssh_batch && (!explicitNode || explicitNode===node.id));
  if (nodes.length!==1) throw new Error(nodes.length
    ? '已有多台已连通节点。请用 --node 指定控制台上的连接 ID。'
    : '请在算力管理连接并核验目标 SSH 节点后重试。');
  if(verb==='infra'){
    const auto_publish=args.includes('--auto-publish');
    const policy=auto_publish?(await call('/publisher/status')).policy:null;
    const scan=await call('/discovery/infra',{dispatch:true,connection_id:nodes[0].id,auto_publish,
      ...(policy?{policy_version:policy.version}:{})},randomUUID());
    return {console_url:scan.batch_id?consoleUrl:discoveryUrl,scan};
  }
  const descriptor=args[0]==='--batch' && args[1] ? JSON.parse(await readFile(args[1],'utf8')) :
    args[0]==='inference-models' ? {title:'vLLM-MetaX · 单卡模型部署批次',jobs:sshModelPresets.map(preset=>({preset}))} :
    args[0]==='sglang-c500' ? {title:'SGLang-MetaX · 单卡重建与验收',jobs:[{preset:args[0]}]} :
    args[0]==='vllm-pd-c500' ? {title:'vLLM-MetaX · 单卡 Prefill / Decode',jobs:[{preset:args[0]}]} :
    ['llama.cpp','whisper.cpp'].includes(args[0]) ? {title:args[0]+' · MACA BLAS',jobs:[{preset:args[0]}]} : null;
  if (!descriptor) throw new Error('提供 inference-models、llama.cpp、whisper.cpp、sglang-c500、vllm-pd-c500 或 --batch <JSON 文件>。');
  const {policy}=await call('/publisher/status');
  if (Array.isArray(descriptor.batches)) {
    if (!descriptor.batches.length || descriptor.batches.length>10 ||
        descriptor.batches.some(batch=>typeof batch.title!=='string' || !Array.isArray(batch.jobs) || !batch.jobs.length)) {
      throw new Error('并行任务文件需要 1–10 个包含名称和 jobs 的批次。');
    }
    const batches=[];
    for (const lane of descriptor.batches) {
      const body={title:lane.title,jobs:lane.jobs,connection_id:nodes[0].id,auto_publish:args.includes('--auto-publish'),
        ...(args.includes('--auto-publish') ? {policy_version:policy.version} : {})};
      batches.push(await call('/ssh-batches',body,'mxpilot-cli-'+hash(JSON.stringify(body)).slice(0,42)));
    }
    return {console_url:consoleUrl,batches};
  }
  const body={title:descriptor.title,jobs:descriptor.jobs,connection_id:nodes[0].id,auto_publish:args.includes('--auto-publish'),
    ...(args.includes('--auto-publish') ? {policy_version:policy.version} : {})};
  const key='mxpilot-cli-'+hash(JSON.stringify(body)).slice(0,42);
  const batch=await call('/ssh-batches',body,key);
  return {console_url:consoleUrl,batch};
}

try { console.log(JSON.stringify(await main(),null,2)); }
catch (error) { console.error(error.message); process.exitCode=1; }
