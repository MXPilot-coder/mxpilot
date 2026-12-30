'use strict';
(() => {
 const labels={ready:'已校验',verifying:'校验中',downloading:'下载中',failed:'失败',interrupted:'已中断'};
 window.renderAssetsPage=()=>{
  const assets=state.assets?.assets||[],latest=state.runs.find(r=>r.mode==='gpu_llm');
  return titleBlock('模型资产','先锁定权重与版本，再进行真实推理对照。','MODEL ASSETS',`<button class="button primary" data-action="asset-download">${icon('download')} 获取小模型</button>`)+
  `<div class="callout">${icon('shield')}<span>只加载本地 safetensors，关闭 remote code。每次评测重新核对全部模型与 tokenizer 文件哈希。下载来源、版本、许可证与校验结果随任务保存。</span></div>`+
  `<div class="research-stats"><article class="panel"><span>可评测资产</span><strong>${assets.filter(a=>a.status==='ready').length}</strong><small>FP16 · 未量化 · 本地权重</small></article><article class="panel"><span>首版对照</span><strong>Prompt Lookup</strong><small>同模型 · greedy · KV cache · batch 1</small></article><article class="panel"><span>最近模型实验</span><strong>${latest?statusLabels[latest.status]:'尚未运行'}</strong><small>${latest?esc(latest.id):'权重就绪后提交真实 C500 任务'}</small></article></div>`+
  `<section class="panel asset-register"><h2>登记本机已有模型</h2><form id="asset-register"><div class="form-grid"><label>模型 ID<input name="model_id" placeholder="owner/model" required></label><label>固定 revision<input name="revision" placeholder="上游 commit 或明确的本地版本" required></label><label>本地绝对路径<input name="local_path" placeholder="/data/models/model" required></label><label>许可证<input name="license" placeholder="例如 apache-2.0" required></label></div><p class="muted">登记后后台校验权重与 tokenizer；不上传权重。首版仅接受 FP16、未量化、safetensors。</p><button class="button secondary" type="submit">登记并校验</button></form></section>`+
  `<div class="asset-list">${assets.map(a=>`<article class="panel asset-card"><div class="candidate-top"><div><div class="scope-label">${esc(a.id)} · ${esc(a.source_kind||'local')}</div><h2>${esc(a.model_id)}</h2></div><span class="pill ${a.status==='ready'?'success':a.status==='failed'?'failed':'queued'}">${labels[a.status]||esc(a.status)}</span></div><div class="tags"><span class="tag">${esc(a.license||'许可证未知')}</span><span class="tag">${esc(a.dtype||'float16')} / ${esc(a.quantization||'none')}</span><span class="tag">${a.weight_bytes?(a.weight_bytes/2**30).toFixed(3)+' GiB 权重':'权重校验待完成'}</span></div><p class="mono asset-path">${esc(a.local_path||'等待本地路径')}</p><p class="muted">revision ${esc(a.revision)}<br>tokenizer ${esc(a.tokenizer_revision)}</p>${a.status==='downloading'?`<p>下载 ${((a.downloaded_bytes||0)/2**20).toFixed(1)} / ${a.total_bytes?(a.total_bytes/2**20).toFixed(1):'?'} MiB · ${esc(a.current_file||'元数据')}</p>`:''}${a.error?`<pre class="code-block">${esc(a.error)}</pre>`:''}<details><summary>文件清单与来源校验</summary><pre class="code-block">${esc(JSON.stringify({manifest_sha256:a.manifest_sha256,source:a.endpoint||a.provenance,source_checks:a.source_checks,files:a.files},null,2))}</pre></details><div class="asset-actions"><button class="button primary small" data-action="asset-benchmark" data-id="${esc(a.id)}" ${a.status!=='ready'?'disabled':''}>${icon('play')} 真实模型 A/B 对照</button><button class="button secondary small" data-action="rope-benchmark">RoPE 独立评测</button></div></article>`).join('')||`<div class="panel">${empty('还没有模型资产','获取固定版本的小模型，或登记本地已有权重。')}</div>`}</div>`+
  (state.framework_preflight?`<section class="panel asset-register"><h2>vLLM-MetaX 下一阶段</h2><p>前置检查：${esc(state.framework_preflight.status)} · ${esc(fullTime(state.framework_preflight.captured_at))}</p><p>当前需要匹配版本的厂商 C500 镜像与可用的容器 Worker。现有权重和评测输入可继续复用。</p><details><summary>查看前置检查与来源</summary><pre class="code-block">${esc(JSON.stringify(state.framework_preflight,null,2))}</pre></details></section>`:'')+
  `<section class="panel asset-register"><h2>固定评测范围</h2><p>4 类输入：英文复制、代码、问答、中文复制。每类最多 48 个新 token，3 次交错 A/B 重复。记录逐 token 一致性、草稿接受率、TTFT、TPOT、输出吞吐与峰值显存。</p><p class="muted">本地同步计时，包含生成调度与 streamer 回调，不含网络、权重加载和分词。辅助解码可能成组交付 token，因此 TPOT 是分块交付时间指标，不是每个 token 的独立 GPU 耗时。小模型与复制任务的结果不外推为服务并发收益。</p></section>`;
 };
 document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-action]');if(!b)return;const action=b.dataset.action;
  if(!['asset-download','asset-download-confirm','asset-benchmark','rope-benchmark'].includes(action))return;
  if(action==='asset-download'){
   openModal(`<form id="asset-download-form"><div class="modal-head"><div><div class="eyebrow">PINNED MODEL ASSET</div><h2>获取真实模型权重</h2><p>Qwen2.5-0.5B-Instruct · Apache-2.0 · 约 1 GB</p></div><button type="button" class="icon-button" data-action="close-modal" aria-label="关闭">${icon('close')}</button></div><div class="modal-body"><p>固定 revision：<span class="mono">7ae557604adf67be50417f59c2c2f167def9a775</span></p><label>下载来源<select name="endpoint"><option value="mirror">Hugging Face 公开镜像 · hf-mirror.com</option><option value="official">Hugging Face 官方</option></select></label><p>来源元数据的权重 SHA256 与 Git blob 哈希会逐文件核对，并保存本地 SHA256。下载失败保留错误，已有完整文件可复用。</p></div><div class="modal-foot"><button class="button primary" type="submit">开始下载</button></div></form>`,'模型下载');return;
  }
  b.disabled=true;
  try{
   const run=await api('/api/runs',action==='asset-benchmark'?{mode:'gpu_llm',method:'ngram',asset_id:b.dataset.id,title:'真实模型 · Greedy / Prompt Lookup'}:{mode:'gpu_rope',method:'rope',title:'C500 RoPE · split-half 融合适配'});
   await refresh();openDetail(run.id);
  }catch(e){toast(e.message,true);}finally{b.disabled=false;}
 });
 document.addEventListener('submit',async e=>{
  if(!['asset-register','asset-download-form'].includes(e.target.id))return;
  e.preventDefault();const form=e.target,b=form.querySelector('button[type="submit"]');b.disabled=true;
  try{
   if(form.id==='asset-register'){await api('/api/assets/register',Object.fromEntries(new FormData(form)));toast('模型登记已进入哈希校验');}
   else{await api('/api/assets/download',{preset:'qwen25-05b',endpoint:form.elements.endpoint.value});closeModal();toast('固定版本权重下载已开始');}
   await refresh();
  }catch(e){toast(e.message,true);}finally{b.disabled=false;}
 });
})();
