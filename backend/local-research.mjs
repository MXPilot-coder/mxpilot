import { AdapterError } from './adapters.mjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const guides = [
  ['MIGRATION_ENVIRONMENT.md','项目与镜像预检'],
  ['trials/transformers-maca-20261120/REPORT.md','C500 Transformers 推理试跑'],
  ['SSH_CODEX_BOOTSTRAP.md','SSH 工具链安装'],
  ['TASK_SPEC.md','迁移任务约定'],
  ['REMOTE_AGENT_GUIDE.md','Agent 工作约定'],
  ['EVENT_PROTOCOL.md','事件与产物协议'],
  ['RSI_EXPERIENCE_DESIGN.md','迁移经验与 RSI 设计'],
  ['MACA_WIKI_WORKFLOW.md','本地 MacaWiki 与 SSH 迁移'],
  ['CODEX_HEARTBEAT.md','远端心跳与恢复约定'],
];

function inputText(value, label, maximum, required = false) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > maximum ||
      (required && !value.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
    throw new AdapterError(422, 'LOCAL_RESEARCH_INVALID', label + '格式不正确');
  }
  return value.trim();
}

export function validateResearch(body, kind) {
  if (kind === 'notes') {
    return { title: inputText(body.title, '标题', 120, true), text: inputText(body.text, '记录内容', 4000, true) };
  }
  const source = inputText(body.source_url, '项目来源', 2048, true);
  let url;
  try { url = new URL(source); } catch {}
  if (url?.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new AdapterError(422, 'LOCAL_RESEARCH_INVALID', '项目来源需要 HTTPS 链接，链接中不能含凭据、查询参数或片段。');
  }
  if (kind === 'models') {
    const revision=inputText(body.revision,'模型 revision',64,true).toLowerCase();
    const sha256=inputText(body.sha256,'权重摘要',64).toLowerCase();
    if (url.hostname !== 'huggingface.co' || url.port || !/^\/[\w.-]+\/[\w.-]+\/?$/.test(url.pathname) ||
        !/^[a-f0-9]{40}$/.test(revision) || (sha256 && !/^[a-f0-9]{64}$/.test(sha256))) {
      throw new AdapterError(422, 'LOCAL_MODEL_INVALID', '请提供 Hugging Face 模型仓库、完整 revision 和可选的 SHA-256。');
    }
    return { title:inputText(body.title,'模型名称',120,true), source_url:url.href, revision, sha256:sha256||null };
  }
  const commit = inputText(body.source_commit, '源码提交', 64).toLowerCase();
  if (commit && !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(commit)) {
    throw new AdapterError(422, 'LOCAL_RESEARCH_INVALID', '请填写完整的 Git 提交哈希，或留空作为草稿。');
  }
  const memory = body.memory_gib;
  if (memory != null && (typeof memory !== 'number' || !Number.isFinite(memory) || memory <= 0 || memory > 1048576)) {
    throw new AdapterError(422, 'LOCAL_RESEARCH_INVALID', '显存需求须为正数，未知时请留空。');
  }
  return {
    title: inputText(body.title, '计划名称', 120, true),
    source_url: url.href,
    source_commit: commit || null,
    memory_gib: memory ?? null,
    criteria: inputText(body.criteria, '验收标准', 4000, true),
  };
}

export async function searchLocalGuides(root, value) {
  const query=inputText(value,'文档检索词',120,true).toLowerCase();
  const tokens=query.split(/\s+/);
  const results=await Promise.all(guides.map(async ([file,title])=>{
    const lines=(await readFile(path.join(root,'docs',file),'utf8')).split(/\r?\n/);
    const match=lines.find(line=>line.trim()&&tokens.every(token=>line.toLowerCase().includes(token)));
    const titleMatches=tokens.every(token=>title.toLowerCase().includes(token));
    return match||titleMatches ? {title,path:'/docs/'+file,excerpt:(match || lines.find(line=>line.trim()&&!line.startsWith('#')) || '').trim().slice(0,360)} : null;
  }));
  return {items:results.filter(Boolean)};
}
