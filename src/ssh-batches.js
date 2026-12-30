import {badge,button,empty,h,panelHead,safeLink,when} from './ui.js';

const labels={
  running:'进行中',blocked:'已暂停',completed:'已走完',queued:'排队',migrating:'迁移执行',
  self_review:'自审',waiting_gpu:'等待 GPU 验收',acceptance:'独立验收',collecting:'取回验收产物',awaiting_review:'等待内容审核',
  awaiting_publication:'等待发布',publishing:'Gitlink 推送中',publication_failed:'发布失败',
  failed:'任务失败',skipped:'已跳过',passed:'远端验收通过',missing:'远端记录缺失',
};
const progressLabels={fetching_source:'获取固定源码',configuring_build:'配置编译',compiling:'编译推理引擎',
  loading_model:'加载验收模型',checking_cpu_gpu:'比较 CPU 与 GPU 结果',checking_kv_cache:'验收 KV 缓存',
  checking_http:'验收 HTTP 推理',agent_running:'远端 Agent 正在执行'};
const presetScopes={
  'llama.cpp':'验收范围 · GGML mcBLAS 矩阵乘法，固定 GGUF 的 HTTP 推理与缓存续跑',
  'whisper.cpp':'验收范围 · GGML mcBLAS 矩阵乘法，固定模型与英文音频的 CLI 转录',
};
const syncLabels={
  ssh_disconnected:'SSH 已断开，等待重连',ssh_sync_failed:'拉取失败，正在重试',invalid_receipt:'回执格式不匹配',
  remote_update_stale:'远端最近更新过期',artifact_sync_failed:'取件失败，正在重试',artifact_import_unavailable:'本机导入暂不可用',
};

export function renderSshBatches(batches,error,publisher) {
  const sourcePublications = new Map((publisher?.bundles||[]).filter(bundle=>bundle.evidence?.original_run_id).map(bundle=>[bundle.id,bundle.evidence.original_run_id]));
  const body=(batches||[]).map(batch=>{
    const rows=batch.jobs.map(job=>{
      const artifacts=job.bundle_id
        ? button(job.status==='awaiting_review'?'审核产物':'查看产物','local-publisher-review','data-id="'+h(job.bundle_id)+'"','secondary') : '';
      const retry=job.status==='publication_failed' ? '<a href="#publish">打开研究发布</a>' : '';
      const skip=batch.status==='blocked' && job.status==='failed'
        ? button('跳过这一项','ssh-batch-skip','data-id="'+h(batch.id)+'" data-value="'+h(job.id)+'"','secondary') : '';
      const release=publisher?.publications?.find(row=>row.default_branch_verified===true&&row.status==='completed'&&
        row.repository_url===job.publication?.repository_url&&sourcePublications.get(row.bundle_id)===job.id);
      const published=release||job.publication;
      const destination=published?.repository_url
        ? safeLink(published.repository_url+'/tree/'+encodeURIComponent(published.commit),release?'Gitlink 源码提交':'Gitlink 固定提交')
          +' <code>'+h(published.commit.slice(0,12))+'</code>' : '';
      const feedback=job.remote_events?.length || job.remote_at
        ? '<details class="row-details" data-ssh-receipt="'+h(job.id)+'"><summary>远端回执</summary>'
          +(job.remote_at?'<p>节点更新 '+h(when(job.remote_at))+'</p>':'')
          +(job.remote_synced_at?'<p>本机收到 '+h(when(job.remote_synced_at))+'</p>':'')
          +'<ol>'+ (job.remote_events||[]).map(event=>'<li>'+h(when(event.at))+' · '+h(labels[event.stage]||event.stage)+'</li>').join('')
          +'</ol></details>' : '';
      const scope=presetScopes[job.preset];
      const review=job.rsi?.outcome==='accepted' ? 'RSI 复盘 · '+job.rsi.lesson_keys.length+' 条经验候选'
        : job.rsi?.outcome==='failed' ? 'RSI 复盘 · 已记录失败' : '';
      return '<tr><td><strong>'+h(job.plan.title)+'</strong>'+(scope?'<small class="cell-sub">'+h(scope)+'</small>':'')
        +'<small class="cell-sub"><code>'+h(job.id)+'</code></small></td><td>'
        +badge(['failed','publication_failed'].includes(job.status)?'failed':job.status==='completed'?'ready':'pending',
          job.status==='completed'&&job.publication?'已核验发布':labels[job.status]||job.status)
        +'<small class="cell-sub">'+h([progressLabels[job.remote_progress],syncLabels[job.sync_status],job.error].filter(Boolean).join(' · '))+'</small></td><td>'+h(when(job.updated_at))+feedback
        +'</td><td>'+(job.acceptance?'<small class="cell-sub">'+h(job.acceptance.device)+' · '+h(job.acceptance.checks_passed)+' 项通过</small>':'')
        +(review?'<small class="cell-sub">'+h(review)+'</small>':'')
        +[artifacts,retry,skip,destination].filter(Boolean).join(' ')+'</td></tr>';
    }).join('');
    return '<article class="panel">'+panelHead(h(batch.title),null,badge(batch.status,labels[batch.status]))
      +'<div class="table-wrap"><table><thead><tr><th>项目</th><th>阶段</th><th>最近更新</th><th>结果</th></tr></thead><tbody>'+rows+'</tbody></table></div></article>';
  }).join('');
  return '<section class="local-research"><section class="panel">'
    +panelHead('SSH 迁移队列','各批次可同时准备。每个节点依次验收，核验发布后继续同批次下一项。',
      Array.isArray(batches)?button('创建 SSH 批次','ssh-batch-create','','primary','plus'):'')
    +(error?'<p class="form-note" role="status">'+h(error)+'</p>':'')+'</section>'
    +(body||empty(Array.isArray(batches)?'暂无 SSH 批次':'正在读取 SSH 批次'))+'</section>';
}
