import {h,icon,badge,safeLink} from './ui.js';

const directory = '/docs/trials/vectoradd-20261117';
const inferenceDirectory = '/docs/trials/transformers-maca-20261120';
const number = value => Number.isFinite(value) ? new Intl.NumberFormat('en-US').format(value) : '—';
const documentLink = (name,label) => `<a href="${directory}/${name}" target="_blank" rel="noopener noreferrer">${label}${icon('external')}</a>`;
const checkTime = value => {
  const date = value && new Date(value);
  return date && Number.isFinite(date.valueOf()) ? date.toISOString().replace('T',' ').slice(0,19)+' UTC' : '未记录';
};

export function renderNanochatTrial(trial, publisher, error) {
  const publication = publisher?.publications?.find(item =>
    item.run_id === 'nanochat-maca-20261123-reviewed' && item.status === 'completed' && item.remote_verified === true);
  const report = `<a href="/docs/trials/nanochat-maca-20261123/REPORT.md" target="_blank" rel="noopener noreferrer">迁移报告${icon('external')}</a>`;
  const header = `<div class="verified-trial-heading"><span class="verified-trial-icon">${icon('cpu')}</span>
    <div><h2 id="nanochat-trial-title">NanoChat 推理引擎 · MACA</h2></div></div>`;
  if (!trial || error) return `<section class="verified-trial verified-trial-unavailable" aria-labelledby="nanochat-trial-title">
    ${header}<p role="status">${h(error || '正在核对本机 NanoChat 试跑记录…')}</p><div class="verified-trial-links">${report}</div></section>`;
  const {summary,evaluation,decode}=trial;
  const publishLink=publication ? safeLink(publication.repository_url,'Gitlink 仓库')+'<code>'+h(publication.branch)+'</code>' : '';
  return `<section class="verified-trial" aria-labelledby="nanochat-trial-title">
    <div class="verified-trial-top">${header}${badge('verified',publication?'Gitlink 提交已核验':'本机证据摘要一致')}</div>
    <p class="verified-trial-provenance">SSH 历史试跑 · ${h(summary.requested_model)} · ${h(evaluation.device)}</p>
    <div class="verified-trial-metrics"><div><strong>${h(evaluation.cases_passed)} / ${h(evaluation.cases.length)}</strong><span>独立 GPU 验收</span></div><div><strong>${h(decode.max_abs_error.toExponential(2))}</strong><span>解码最大绝对误差</span></div></div>
    <div class="verified-trial-tags"><span>固定输入与随机初始化权重</span><span>性能基线未测</span></div>
    <div class="verified-trial-links">${report}
    <a href="/docs/trials/nanochat-maca-20261123/evaluation.json" target="_blank" rel="noopener noreferrer">GPU 验收结果${icon('external')}</a>
    ${publishLink}</div>
  </section>`;
}

export function renderInferenceTrial(trial, error) {
  const header = '<div class="verified-trial-heading"><span class="verified-trial-icon">'+icon('cpu')+'</span><div><span class="verified-trial-eyebrow">历史实测</span><h2 id="inference-trial-title">Transformers 推理服务 · MACA</h2></div></div>';
  const report = '<a href="'+inferenceDirectory+'/REPORT.md" target="_blank" rel="noopener">试跑报告'+icon('external')+'</a>';
  if (!trial || error) {
    return '<section class="verified-trial verified-trial-unavailable" aria-labelledby="inference-trial-title">'+header
      +'<p role="status">'+h(error || '正在核对本机推理试跑记录…')+'</p><div class="verified-trial-links">'+report+'</div></section>';
  }
  const {result,evaluation} = trial;
  const checks = Object.values(evaluation.checks);
  const gpu = evaluation.checks.health.gpu;
  const facts = [
    [checks.filter(check=>check.passed).length+' / '+checks.length,'HTTP 验收用例'],
    [gpu.name,'执行设备'],
    [gpu.maca,'MACA 版本'],
    [evaluation.checks.health.model.split('/').at(-1),'模型'],
  ];
  const files = [
    ['result.json','执行回执'],['evaluation.json','完整 HTTP 评测'],['service.log','服务日志'],['evaluation.log','验收日志'],
  ];
  return '<section class="verified-trial" aria-labelledby="inference-trial-title"><div class="verified-trial-top">'+header
    +badge('verified','本机证据摘要一致')+'</div><p class="verified-trial-provenance">'+h(checkTime(result.finished_at))+' · SSH 执行记录</p>'
    +'<div class="verified-trial-metrics">'+facts.map(([value,label])=>'<div><strong>'+h(value)+'</strong><span>'+h(label)+'</span></div>').join('')+'</div>'
    +'<div class="verified-trial-tags"><span>FP16 · C500</span><span>流式与非流式结果一致</span><span>性能基线未测</span></div>'
    +'<div class="verified-trial-links">'+report+files.map(([name,label])=>'<a href="'+inferenceDirectory+'/attempt-20261120-02/'+name+'" target="_blank" rel="noopener">'+label+icon('external')+'</a>').join('')+'</div></section>';
}

export function renderVerifiedTrial(trial,error,{compact=false}={}) {
  const header = `<div class="verified-trial-heading"><span class="verified-trial-icon">${icon('cpu')}</span><div><span class="verified-trial-eyebrow">真实试跑</span><h2 id="verified-trial-title">NVIDIA cuda-samples / vectorAdd</h2></div></div>`;
  if (!trial || error) return `<section class="verified-trial verified-trial-unavailable" data-testid="verified-trial" aria-labelledby="verified-trial-title">${header}<p role="status">${h(error || '正在读取并核对本地保存的实测产物…')}</p><div class="verified-trial-links">${documentLink('REPORT.md','查看原始试跑报告')}</div></section>`;

  const {manifest,result,verification,environment} = trial;
  const correctness = result.correctness;
  const date = String(result.started_at || '').slice(0,10);
  const device = environment.devices?.[0]?.name || '未记录设备';
  const resultSummary = `<div class="verified-trial-metrics"><div><strong>${h(correctness.cases_passed)} / ${h(correctness.cases_total)}</strong><span>正确性用例通过</span></div><div><strong>${number(correctness.elements_checked)}</strong><span>核对元素</span></div><div><strong>${h(correctness.max_abs_error)}</strong><span>最大绝对误差</span></div><div><strong>${h(device)}</strong><span>历史执行设备</span></div></div>`;
  const tags = `<div class="verified-trial-tags">${badge('verified','GPU 正确性通过')}<span>性能未测</span><span>未公开发布</span><span>本地 Codex 经 SSH 编排</span></div>`;
  const provenance = `<p class="verified-trial-provenance">历史实测 · ${h(date)} UTC · 非实时远程状态</p>`;
  const documents = `<div class="verified-trial-links">${documentLink('REPORT.md','运行报告')}${documentLink('vectorAdd.maca.cpp','MACA 源码')}${documentLink('evaluator.cpp','独立评测程序')}${documentLink('run_evaluator.stdout.log','原始评测日志')}</div>`;
  if (compact) return `<section class="verified-trial verified-trial-compact" data-testid="verified-trial" aria-labelledby="verified-trial-title"><div class="verified-trial-top">${header}<a class="btn secondary" href="#runs">查看真实试跑${icon('arrow')}</a></div>${provenance}${resultSummary}${tags}<p class="verified-trial-check">${icon('shield')}源码与日志摘要核对通过 · ${h(checkTime(trial.checked_at))}</p>${documents}</section>`;

  const original = `${manifest.source_repository}/blob/${manifest.source_commit}/${manifest.source_path}`;
  const steps = result.steps.map(step => `<tr><td>${h(step.name)}</td><td>${h(step.exit_code)}</td><td>${step.timed_out ? '是' : '否'}</td></tr>`).join('');
  const details = `<details class="verified-trial-details"><summary>来源、执行步骤与证据文件${icon('chevron')}</summary><div class="verified-trial-detail-body"><dl class="verified-trial-facts"><div><dt>原始来源</dt><dd>${safeLink(original,'NVIDIA 官方 vectorAdd 源文件')}</dd></div><div><dt>固定提交</dt><dd><code>${h(manifest.source_commit)}</code></dd></div><div><dt>测试向量长度</dt><dd>${h(manifest.limits.cases.join('、'))}</dd></div><div><dt>本次摘要核对</dt><dd>${h(trial.integrity?.public_artifacts_verified ?? '—')} 个公开产物；二进制未在浏览器复核<br>${h(checkTime(trial.checked_at))}</dd></div><div><dt>历史回读核验记录</dt><dd>${h(verification.artifact_count)} 个产物 · ${h(checkTime(verification.checked_at))}</dd></div></dl><div class="verified-trial-table-wrap"><table><thead><tr><th>真实执行步骤</th><th>退出码</th><th>超时</th></tr></thead><tbody>${steps}</tbody></table></div><h3>原始评测输出</h3><pre>${h(trial.evaluator_stdout || '未提供原始输出')}</pre><div class="verified-trial-links">${documentLink('vectorAdd.upstream.cu','原始 CUDA 源码')}${documentLink('manifest.json','输入清单')}${documentLink('result.json','执行结果')}${documentLink('environment.json','环境快照')}${documentLink('verification.json','历史回读核验')}</div><p class="verified-trial-limit">这是已保存的小算子受限正确性验证，未迁移整个 cuda-samples 仓库。未测 CUDA GPU 基线或性能收益；日志中的宿主进程墙钟时间不代表 kernel 性能。镜像 digest 尚未验证，远程 Agent 自动生产流程尚未验收。</p></div></details>`;
  return `<section class="verified-trial" data-testid="verified-trial" aria-labelledby="verified-trial-title"><div class="verified-trial-top">${header}${badge('verified','保存的真实 GPU 试跑')}</div>${provenance}${resultSummary}${tags}<p class="verified-trial-check">${icon('shield')}源码与日志摘要核对通过 · ${h(checkTime(trial.checked_at))}</p>${documents}${details}</section>`;
}
