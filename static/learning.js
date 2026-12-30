'use strict';
(() => {
  let loadedAt = 0, loading = null;
  const verdicts = {gain_candidate: ['待复测的收益', 'running'], no_gain: ['收益证据不足', 'neutral'], regression: ['退化', 'failed'], not_measured: ['未测量', 'neutral'], no_interval: ['无置信区间', 'neutral']};
  const decisions = {
    table_lookup: '少数配置明显更优且可复现：直接使用实测表，不需要学习器。',
    no_separation: '最优配置与典型配置的差距在 2σ 之内：当前测量无法可靠区分。',
    large_tie_set: '8 个以上配置落入 2σ 启发式候选集；这不是统计等效性证明。',
    noise_dominated: '两轮独立测量的排名不一致（Spearman < 0.5）：当前差异不可复现，不能据此选配置。',
    insufficient_data: '有效测量不足，无法下结论。',
  };
  const fmt = (v, d = 3) => v == null ? '—' : Number(v).toFixed(d);

  window.loadLearning = async () => {
    if (loading) return loading;
    if (Date.now() - loadedAt < 4000 && learningState) return;
    loading = api('/api/learning').then(r => { learningState = r; loadedAt = Date.now(); }).finally(() => loading = null);
    return loading;
  };

  function health(h) {
    if (!h) return '';
    const blocked = h.blocked;
    return `<section class="panel asset-register"><div class="section-heading"><div><span class="scope-label">MODEL ID · ${esc(h.id)}</span><h2>模型 id 路由状态</h2></div><span class="pill ${blocked ? 'failed' : h.successes ? 'success' : 'neutral'}">${blocked ? '已暂停模型调用' : h.successes ? '最近可用' : '尚无成功记录'}</span></div>
      <div class="tags"><span class="tag">连续被拒 ${h.consecutive_failures} / ${h.threshold}</span><span class="tag">累计成功 ${h.successes}</span><span class="tag">累计被拒 ${h.failures}</span><span class="tag">最近成功：${h.last_success_at ? fullTime(h.last_success_at) : '从未'}</span></div>
      <p class="muted">${blocked ? `网关连续拒绝了 ${esc(h.id)}，之后没有成功记录。系统不会自动更换模型：先在网关的模型列表里核对该 id 是否存在，或到「Agent 自动化」运行最小连接探针确认已恢复，探针成功后会自动解除。` : '连续被网关拒绝达到阈值后，会停止新的多轮模型任务，避免重复占用预算；最小连接探针始终可用。'}</p></section>`;
  }

  function incidents(list) {
    if (!list?.length) return `<section class="panel asset-register"><div class="section-heading"><h2>环境故障 <small>0</small></h2></div><p class="muted">没有记录到环境类故障。</p></section>`;
    return `<section style="margin-top:28px"><div class="section-heading"><h2>环境故障 <small>${list.length}</small></h2><span class="muted">合并统计，不进入迁移待办，不注入 Agent 提示</span></div><div class="stack">${list.map(i => `<article class="panel asset-register"><div class="section-heading"><div><span class="scope-label">${esc(i.category)} · ${esc(i.id)}</span><h2>${esc(i.title)}</h2></div><span class="pill neutral">${i.count} 次</span></div><p class="muted">首次 ${fullTime(i.first_seen_at)} · 最近 ${fullTime(i.last_seen_at)} · 关联 ${i.refs.map(esc).join('、')}</p><details><summary>证据摘录</summary><pre class="code-block">${esc(i.evidence)}</pre></details></article>`).join('')}</div></section>`;
  }

  function sweepTable(analysis) {
    const rows = [...analysis.table].sort((a, b) => (a.median_ms ?? 1e9) - (b.median_ms ?? 1e9)).map(r => {
      const best = analysis.best && analysis.best.key === r.key, tied = (analysis.top_tied_set || []).includes(r.key);
      return `<tr><td class="mono">${esc(r.key)}</td><td>${r.config.num_warps}</td><td>${r.config.rows_per_program}</td><td class="mono">${fmt(r.median_ms, 4)}</td><td class="mono">${r.relative_spread == null ? '—' : (r.relative_spread * 100).toFixed(1) + '%'}</td><td>${r.n}${r.failed ? ` · 失败 ${r.failed}` : ''}${(r.failure_reasons||[]).length ? `<br><small class="muted" title="${esc(r.failure_reasons[0])}">${esc(r.failure_reasons[0].slice(0,70))}</small>` : ''}</td><td>${best ? '<span class="pill success">本轮最低</span>' : tied ? '<span class="pill source">接近最低</span>' : ''}</td></tr>`;
    }).join('');
    return `<div style="overflow:auto"><table class="task-table"><thead><tr><th>配置</th><th>warps</th><th>rows</th><th>候选耗时中位 ms</th><th>相对离散</th><th>样本</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function sweepCard(sweep) {
    const a = sweep.analysis;
    return `<section class="panel asset-register"><div class="section-heading"><div><span class="scope-label">${esc(sweep.id)} · ${esc(sweep.adapter)} · 无模型参与</span><h2>RMSNorm 配置穷举扫描</h2></div><span class="pill ${sweep.status === 'completed' ? 'success' : sweep.status === 'running' ? 'running' : 'failed'}">${esc(sweep.status)}</span></div>
      <div class="tags"><span class="tag">${sweep.completed}/${sweep.planned_runs} 次成功</span><span class="tag">${sweep.rounds} 轮 × ${sweep.repeats} 次重复</span><span class="tag">按候选绝对耗时排序</span></div>
      ${a ? `<div class="callout">${icon('info')}<span><strong>${esc(a.decision)}</strong> · ${esc(decisions[a.decision] || a.reason)}${a.spearman_between_rounds == null ? '' : ` 两轮排名 Spearman = ${fmt(a.spearman_between_rounds, 2)}。`}${a.gap_vs_median_config == null ? '' : ` 最优比中位配置快 ${(a.gap_vs_median_config * 100).toFixed(1)}%，典型离散 ${(a.sigma_relative * 100).toFixed(1)}%。`}</span></div>${sweepTable(a)}<p class="tiny muted">${esc(a.champion_needs || '')} 结果为 recorded，未审阅，不是 verified。</p>` : '<p class="muted">扫描进行中，完成后给出分析。</p>'}
      ${sweep.error ? `<p class="form-error">${esc(sweep.error)}</p>` : ''}
      ${sweep.status === 'running' ? `<button class="button danger small" data-action="sweep-cancel" data-id="${sweep.id}">停止扫描</button>` : ''}</section>`;
  }

  function telemetryTable(t) {
    if (!t.count) return `<section class="panel asset-register"><h2>运行遥测</h2><p class="muted">还没有遥测记录。</p></section>`;
    const counts = Object.entries(t.verdicts).map(([k, n]) => `<span class="tag">${esc((verdicts[k] || [k])[0])} ${n}</span>`).join('');
    const rows = t.recent.map(r => {
      const v = verdicts[r.verdict] || [r.verdict, 'neutral'];
      return `<tr data-action="detail" data-id="${esc(r.run_id)}" tabindex="0" role="button"><td class="mono">${esc(r.run_id)}</td><td>${esc(modeLabels[r.mode] || r.mode)}</td><td><span class="pill ${v[1]}">${esc(v[0])}</span></td><td class="mono">${r.speedup_ci ? `${fmt(r.speedup, 3)}× [${fmt(r.speedup_ci.low, 2)}, ${fmt(r.speedup_ci.high, 2)}]` : r.speedup == null ? '—' : fmt(r.speedup, 3) + '×'}</td><td class="hide-mobile">${r.failure_domain ? esc(r.failure_category) + ' · ' + esc(r.failure_domain) : '—'}</td><td class="mono hide-mobile">${r.gpu_before ? r.gpu_before.xcore_mhz + ' MHz · ' + r.gpu_before.board_power_w + ' W' : r.backfilled ? '补录，无 GPU 状态' : '—'}</td></tr>`;
    }).join('');
    return `<section style="margin-top:28px"><div class="section-heading"><h2>运行遥测 <small>${t.count}</small></h2><a class="text-link" href="/api/telemetry?limit=200" target="_blank" rel="noopener">查看 JSON ${icon('external')}</a></div><div class="tags">${counts}</div><div class="panel"><div style="overflow:auto"><table class="task-table"><thead><tr><th>运行</th><th>模式</th><th>判定</th><th>加速比 [95% 区间]</th><th class="hide-mobile">失败类别</th><th class="hide-mobile">GPU 状态</th></tr></thead><tbody>${rows}</tbody></table></div><div class="table-bottom">${icon('shield')} 区间只反映单次运行内的配对波动；同一代码两次独立运行曾相差 12.8%，所以「待复测的收益」必须在新进程里复测。</div></div></section>`;
  }

  function configReference(r) {
    if(!r)return '';
    const candidates=(r.recommended||[]).map(c=>`<span class="tag">${esc(c.key)} · ${fmt(c.median_ms,4)} ms · ${c.n} 次</span>`).join('');
    return `<section class="panel asset-register"><div class="section-heading"><h2>复用实测配置表</h2><span class="pill ${r.usable?'source':'neutral'}">${r.usable?'环境与评测契约匹配':'当前不可复用'}</span></div><p>${r.usable?'这组候选在本轮 2σ 启发式范围内接近最优，可作为下次独立复测的起点。':'没有可用于当前环境的稳定记录：'+esc(r.reason)}</p><div class="tags">${candidates}</div>${(r.avoid||[]).length?`<p class="muted">建议避开：${r.avoid.map(c=>`${esc(c.key)}（${c.failed} 次失败）`).join('、')}。这是当前版本下的重复观察，尚未证明硬件根因。</p>`:''}<p class="muted">只适用于记录中的 RMSNorm 输入、设备切片与版本。仍需检查时钟、配额与负载；不会自动替换实现，也不授予 verified。</p><a class="text-link" href="/api/config-reference" target="_blank" rel="noopener">查看来源、契约与候选 JSON ${icon('external')}</a></section>`;
  }

  window.renderLearningPage = () => {
    const l = learningState;
    if (!l) return titleBlock('学习与经验', '把运行记录整理成可复核的结论。', 'LEARNING & EXPERIENCE') + '<div class="initial-loading">正在读取…</div>';
    const active = l.sweep.active_id;
    return titleBlock('学习与经验', '区分环境故障与迁移结论，用置信区间而不是单次数字判断收益。', 'LEARNING & EXPERIENCE',
      `<button class="button primary" data-action="sweep-start" ${active ? 'disabled' : ''}>${icon('play')} ${active ? '扫描进行中…' : '启动穷举扫描'}</button>`) +
      `<div class="callout">${icon('shield')}<span><strong>本页全部是 recorded 数据的派生视图。</strong> 没有任何条目会被标为 verified；强化学习暂不启用，先用穷举表判断这个配置空间是否值得学习。</span></div>` +
      health(l.model_health) +
      configReference(l.config_reference) +
      `<div class="stat-grid">${[['运行遥测', l.telemetry.count, '条'], ['环境故障', l.incidents.length, '类'], ['迁移待办', l.proposals.findings, '项'], ['已归类为环境', l.proposals.infrastructure, '项']].map(([label, n, unit]) => `<div class="stat-card"><div class="stat-label">${label}</div><div class="stat-value">${String(n).padStart(2, '0')}<small>${unit}</small></div></div>`).join('')}</div>` +
      (l.sweep.latest ? sweepCard(l.sweep.latest) : `<section class="panel asset-register"><div class="section-heading"><h2>RMSNorm 配置穷举扫描</h2></div><p class="muted">尚未运行。16 个配置 × 3 次重复 × 2 轮 ≈ 96 次评测，每次约 12 秒，预计 20 分钟。扫描需要独占 GPU 槽，队列非空时无法启动；约在 5–20 分钟内不可做其他实验。</p></section>`) +
      telemetryTable(l.telemetry) + incidents(l.incidents);
  };

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-action]');
    if (!b || !['sweep-start', 'sweep-cancel'].includes(b.dataset.action)) return;
    b.disabled = true;
    try {
      if (b.dataset.action === 'sweep-start') {
        if (!confirm('穷举扫描会独占 GPU 槽，约 20 分钟，期间无法提交其他实验。继续？')) { b.disabled = false; return; }
        await api('/api/sweeps', {repeats: 3, rounds: 2}); toast('穷举扫描已启动');
      } else { await api('/api/sweeps/' + b.dataset.id + '/cancel', {}); toast('已请求停止扫描'); }
      loadedAt = 0; await refresh(); await window.loadLearning(); render();
    } catch (err) { toast(err.message, true); b.disabled = false; }
  });
})();
