import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const llama = new URL('../adapters/llama-cpp-maca/', import.meta.url);
const projects = new Map([
  ['llama.cpp', llama],
  ['whisper.cpp', new URL('../adapters/whisper-cpp-maca/', import.meta.url)],
]);
const vllm = new URL('../adapters/vllm-metax/', import.meta.url);
const sglang = new URL('../adapters/sglang-metax/', import.meta.url);
const transformers = new URL('../adapters/transformers-maca/', import.meta.url);
const batch = new URL('batch/', vllm);
const models = new Map([
  ['qwen2.5-1.5b-instruct', ['qwen', null]],
  ['qwen3-1.7b', ['qwen', null]],
  ['smollm2-1.7b-instruct', ['smollm2', 'https://github.com/huggingface/smollm/blob/438be18dae658a638f3a6976fdf5190bb6d68619/LICENSE']],
  ['tinyllama-1.1b-chat-v1.0', ['tinyllama', 'https://github.com/jzhang38/TinyLlama/blob/bf122247c486b6b897050e98cbb7bedae8eeba73/LICENSE']],
]);
export const sshModelPresets = [...models.keys()];
const vllmSource = 'https://github.com/vllm-project/vllm';
const vllmCommit = '4fd9d6a85c00ac0186aa9abbeff73fc2ac6c721e';
const decodePresets = {
  'transformers-c500': ['transformers','Transformers 4.57.3','huggingface/transformers','47b0e478f324b54f177ea7998a0791870fdd0324','Apache-2.0'],
  'outlines-c500': ['outlines','Outlines 1.2.8','dottxt-ai/outlines','87234d202924acce84ead694f8d06748608fd5f9','Apache-2.0'],
  'lm-format-enforcer-c500': ['lm-format-enforcer','LM Format Enforcer 0.11.3','noamgat/lm-format-enforcer','29514a40ccc64bdb7fc07b970cd31e5f53d1564e','MIT'],
  'xgrammar-c500': ['xgrammar','XGrammar 0.1.27','mlc-ai/xgrammar','840967751751d17b60a0db3f7d7f12758cbf15be','Apache-2.0'],
  'llguidance-c500': ['llguidance','LLGuidance 1.1.0','microsoft/llguidance','b0d9a9f7d323921c4b9206455d710306d9763f1b','MIT'],
  'guidance-c500': ['guidance','Guidance 0.2.5','guidance-ai/guidance','4bb2b72e8c933558ac23272cb958fa77a1dee073','MIT'],
};
const harnessPresets = {
  'openai-python-c500': ['openai','OpenAI Python 1.109.1','openai/openai-python','a1493f92a7cd4399d57046aadc943aeadda5b8e7','Apache-2.0'],
  'langchain-c500': ['langchain-openai','LangChain OpenAI 0.3.35','langchain-ai/langchain','f95669aa0aee8df05b55765a5d5ea3000fd61dfe','MIT'],
  'instructor-c500': ['instructor','Instructor 1.11.3','instructor-ai/instructor','a2f1ce6ca1dab2636350e6d76ef657568e3b53af','MIT'],
  'pydantic-ai-c500': ['pydantic-ai-slim','Pydantic AI 1.0.0','pydantic/pydantic-ai','78f3b7a64556d25414739fa6f2379730952ca251','MIT'],
  'openai-agents-c500': ['openai-agents','OpenAI Agents SDK 0.3.3','openai/openai-agents-python','a450c21bfe642eff8383eda807ce5c402eb7792e','MIT'],
};

function bundledRecipe(prefix,template,files) {
  const encoded=Object.fromEntries(Object.entries(files).map(([name,data])=>[name,data.toString('utf8')]));
  const payload=gzipSync(JSON.stringify(encoded)).toString('base64');
  const bytes=Buffer.from(template.replace('PAYLOAD = ""',`PAYLOAD = "${payload}"`));
  const sha256=createHash('sha256').update(bytes).digest('hex');
  return {recipe:{id:prefix+sha256.slice(0,16),sha256},files:{'recipe.py.gz':gzipSync(bytes).toString('base64')}};
}

async function loadDecodePreset(key) {
  const harness=Object.hasOwn(harnessPresets,key);
  const [project,name,repo,commit,license]=(harness?harnessPresets:decodePresets)[key];
  const url=`https://github.com/${repo}`;
  const http=project==='transformers';
  const names=(http || harness) ? ['serve.py','evaluate.py','run_trial.py','model-manifest.json','download_model.py']
    : ['evaluate_structured.py','install-decode.sh'];
  if (harness) names.push('evaluate_harness.py','install-harness.sh');
  const shared=http || harness ? [] : ['model-manifest.json','download_model.py','run_trial.py','evaluate.py'];
  const [template,licenseText,...values]=await Promise.all([
    readFile(new URL('ssh-batch-recipe.py',transformers),'utf8'),readFile(new URL(`licenses/${project}.LICENSE`,transformers)),
    ...names.map(name=>readFile(new URL(name,transformers))),
    ...shared.map(name=>readFile(new URL(name,vllm))),
  ]);
  const files={LICENSE:licenseText,'profile.json':Buffer.from(JSON.stringify({project,name,url,commit,license,harness})),
    ...Object.fromEntries([...names,...shared].map(
      (name,i)=>[name.endsWith('.sh')?name+'.txt':name,values[i]]))};
  return {project:key,source_kind:harness?'harness':'decode',parallel_preparation:true,license,timeout_seconds:1800,
    plan:{title:name+(harness?' · C500 接入':http?' · C500 推理服务':' · C500 结构化解码'),source_url:url,source_commit:commit,memory_gib:64,
      criteria:http?'Pass the fixed C500 model placement, model list, HTTP errors and greedy SSE parity suite.':
        harness?'Run the pinned client or harness against a real loopback Qwen model and require its fixed cases and device allocation.':
        'Run three fixed JSON Schema constraints with greedy Qwen generation and confirm MetaX C500 allocation.'},
    environment:{family:http?'inference-engine':harness || project==='guidance'?'harness':'inference-service',device:'MetaX C500',maca_version:'3.3.0.15',
      framework_version:'2.8.0+metax3.3.0.2',signals:http?['transformers','sse']:harness?
        ['transformers','loopback','openai-compatible',project]:['transformers','decode','structured-output',project]},
    ...bundledRecipe('decode-engine-',template,files)};
}

async function loadSglangPreset() {
  const names=['LICENSE','migration.patch','run_trial.py','evaluate.py','model-manifest.json','install.sh'];
  const [template,...contents]=await Promise.all([readFile(new URL('ssh-batch-recipe.py',sglang),'utf8'),
    ...names.map(name=>readFile(new URL(name,sglang))),readFile(new URL('download_model.py',vllm))]);
  const files=Object.fromEntries([...names,'download_model.py'].map((name,index)=>[
    name==='install.sh'?'install.sh.txt':name,contents[index],
  ]));
  return {project:'sglang-c500',source_kind:'sglang',license:'Apache-2.0',timeout_seconds:1800,
    plan:{title:'SGLang-MetaX 0.5.7 · C500 BF16 确定性推理',source_url:'https://github.com/MetaX-MACA/sglang',
      source_commit:'0900c2e1cb5cea1ef75a3e8ed31c016a51830e5a',memory_gib:64,
      criteria:'Build the frozen patched SGLang source in a fresh environment. Require all nine fixed BF16 Triton deterministic HTTP and GPU checks.'},
    environment:{family:'inference-engine',device:'MetaX C500',maca_version:'3.3.0.15',framework_version:'2.8.0+metax3.3.0.2',
      signals:['sglang','mcoplib','triton','sse']},...bundledRecipe('sglang-engine-',template,files)};
}

async function loadModelPreset(project) {
  const pd=project==='vllm-pd-c500';
  const engine=pd || project==='vllm-c500';
  const settings=engine ? ['vllm', `${vllmSource}/blob/${vllmCommit}/LICENSE`] : models.get(project);
  if (!settings) return null;
  const [licenseName, licenseSource]=settings;
  const [template, config, license, runner, evaluator, installer, downloader] = await Promise.all([
    readFile(new URL('ssh-batch-recipe.py',batch),'utf8'), readFile(engine ? new URL('model-manifest.json',vllm) : new URL(`models/${project}.json`,batch),'utf8'),
    readFile(new URL(`models/${licenseName}.LICENSE`,batch)), readFile(new URL('run_trial.py',vllm)),
    readFile(new URL('evaluate.py',batch)), readFile(new URL('install.sh',vllm)), readFile(new URL('download_model.py',vllm)),
  ]);
  const model=JSON.parse(config);
  const modelUrl='https://huggingface.co/'+model.model;
  const source_url=engine ? vllmSource : modelUrl;
  const source_commit=engine ? vllmCommit : model.revision;
  const license_sha256=createHash('sha256').update(license).digest('hex');
  if (!licenseSource && model.files.find(file=>file.path==='LICENSE')?.sha256!==license_sha256) {
    throw new Error('Frozen model license differs from the supplied copy');
  }
  const manifest={...model,source_url,source_commit,license_sha256,license_url:licenseSource ?? `${modelUrl}/blob/${model.revision}/LICENSE`};
  const files={'model-manifest.json':Buffer.from(JSON.stringify(manifest,null,2)+'\n'),'LICENSE':license,
    'run_trial.py':runner,'evaluate.py':evaluator,'install.sh.txt':installer,'download_model.py':downloader};
  if (pd) files['evaluate_pd.py']=await readFile(new URL('evaluate_pd.py',vllm));
  return {project, source_kind:engine?'engine':'model', license:'Apache-2.0', timeout_seconds:1800,
    plan:{title:pd?'vLLM 0.12.0 · 单卡 Prefill / Decode KV 交接':engine?'vLLM 0.12.0 · C500 推理服务':model.model+' · vLLM-MetaX FP16',source_url,source_commit,memory_gib:64,
      criteria:pd?'Pass the vLLM HTTP suite and prove a filesystem KV handoff between independent C500 processes with cold token parity.':
        'Verify the frozen snapshot, run a single C500 vLLM-MetaX FP16 service, and require both serial requests, SSE, concurrent consistency, errors, metrics and observed GPU memory.'},
    environment:{family:engine?'inference-engine':'inference-service',device:'MetaX C500',maca_version:'3.3.0.15',framework_version:'2.8.0+metax3.3.0.2',
      signals:pd?['vllm','kv-cache','prefill','decode']:['vllm','mcoplib','flash-attn','sse']},
    ...bundledRecipe(pd?'vllm-pd-':engine?'vllm-engine-':'vllm-model-',template,files)};
}

export async function loadSshPreset(project) {
  if (Object.hasOwn(decodePresets,project) || Object.hasOwn(harnessPresets,project)) return loadDecodePreset(project);
  if(project==='sglang-c500')return loadSglangPreset();
  const base=projects.get(project);
  if (!base) return loadModelPreset(project);
  const [config, runner, patch, evaluator] = await Promise.all([
    readFile(new URL('preset.json',base)), readFile(new URL('ssh-batch-recipe.py',llama)),
    readFile(new URL('migration.patch',llama)), readFile(new URL('evaluate.py',base)),
  ]);
  const sha256 = createHash('sha256').update(runner).digest('hex');
  return { ...JSON.parse(config), recipe: { id:project.replace('.','-')+'-'+sha256.slice(0,16), sha256 },
    files:{'recipe.py':runner.toString('base64'),'migration.patch':patch.toString('base64'),'evaluate.py':evaluator.toString('base64')} };
}
