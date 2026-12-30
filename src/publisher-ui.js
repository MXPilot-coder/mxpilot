import { h, button, badge, safeLink, panelHead, empty, when } from './ui.js';

const list = value => Array.isArray(value) ? value : [];
const digest = value => value ? `<code title="${h(value)}">${h(String(value).slice(0,12))}…</code>` : '<span class="muted">未提供</span>';
const fact = (label,value) => `<div class="fact-row"><span>${h(label)}</span><strong>${h(value ?? '未提供')}</strong></div>`;
const action = (label,name,id,disabled=false,style='secondary') => button(label,name,`${id ? `data-id="${h(id)}"` : ''}${disabled?' disabled':''}`,style);
const evidenceText = evidence => /not_measured/i.test(evidence?.status||'') ? 'GPU 未测量' : evidence?.status || '证据状态未提供';

function renderCredential(state) {
  const configured=state.credential?.configured===true,account=state.account;
  return `<section class="panel publisher-account">${panelHead('发布账号','',action(configured?'更换令牌':'绑定令牌','local-publisher-credential')+action('验证账号','local-publisher-test',null,!configured))}
    <div class="cap-list compact-facts">${fact('账号',account?.login||'尚未验证')}${fact('凭据',configured?'本机已绑定':'尚未绑定')}</div>
    <details class="disclosure"><summary>凭据与绑定说明</summary><div class="disclosure-body"><p>${state.credential?.store==='windows_dpapi_current_user'?'Windows DPAPI · 当前用户加密保存。':'尚未配置加密存储。'}远程 Worker 不持有发布凭据。</p>${!configured?'<p>在本机终端通过标准输入绑定密钥：</p><code>node scripts/bind-gitlink.mjs</code>':'<p>账号验证只检查身份；写入能力以发布结果为准。</p>'}</div></details>
  </section>`;
}

function renderPolicy(state) {
  const policy=state.policy||{},ready=state.credential?.configured===true&&Boolean(state.account?.login);
  return `<section class="panel publisher-policy">${panelHead('自动发布',badge(policy.enabled?'ready':'unconfigured',policy.enabled?'已启用':'未启用'),action('配置策略','local-publisher-policy',null,!ready))}
    <div class="cap-list compact-facts">${fact('目标',`${policy.namespace||'等待验证账号'} · ${policy.visibility==='public'?'公开':'私有'}`)}${fact('内容','仅已审核代码与报告')}</div>
    <details class="disclosure"><summary>策略详情 · v${h(policy.version||1)}</summary><div class="disclosure-body"><p>审核通过后推送并设置默认分支，再从仓库入口回读提交和文件。</p>${fact('仓库前缀',policy.repo_prefix??'maca-')}</div></details>
  </section>`;
}

function renderBundles(state) {
  const bundles=list(state.bundles),configured=state.credential?.configured===true;
  return `<section class="panel" style="margin-top:20px">${panelHead('待发布产物','',action('导入产物','local-publisher-import',null,false,'primary'))}
    <div class="table-wrap"><table><thead><tr><th>产物</th><th>证据</th><th>审核</th><th></th></tr></thead><tbody>${bundles.map(bundle=>{
      const reviewed=Boolean(bundle.review?.manifest_sha256&&bundle.review.manifest_sha256===bundle.manifest_sha256),source=bundle.source||{},evidence=bundle.evidence||{};
      const canPublish=reviewed&&configured&&state.policy?.enabled&&!list(state.publications).some(record=>record.bundle_id===bundle.id);
      const reviewActions=action(reviewed?'查看审核':'审核产物','local-publisher-review',bundle.id,false,reviewed?'secondary':'primary')
        +(canPublish?action('发布已审核产物','local-publisher-enqueue',bundle.id,false,'primary'):'');
      return `<tr><td><strong>${h(bundle.run_id||bundle.id)}</strong><small class="cell-sub">${list(bundle.files).length} 个文件</small><details class="row-details"><summary>来源与摘要</summary><p>${source.repository_url?safeLink(source.repository_url,source.repository_url.replace(/^https?:\/\//,'')):'来源未提供'}</p><p>源 commit <code>${h(source.commit||'未锁定')}</code></p><p>${h(source.license||'许可证未记录')}</p><p>清单 SHA256 <code>${h(bundle.manifest_sha256||'未提供')}</code></p><p>${h(bundle.id)}</p></details></td><td>${badge(evidence.outcome,evidence.outcome||'结论未提供')}<small class="cell-sub">${h(evidenceText(evidence))}</small></td><td>${badge(reviewed?'approved':'pending',reviewed?'已审核':'待审核')}</td><td>${reviewActions}</td></tr>`;
    }).join('')||'<tr><td colspan="4">'+empty('暂无产物','导入显式文件清单后审核发布。')+'</td></tr>'}</tbody></table></div>
  </section>`;
}

function renderPublications(state) {
  const publications=list(state.publications);
  return `<section class="panel" style="margin-top:20px">${panelHead('发布记录')}
    <div class="table-wrap"><table><thead><tr><th>仓库</th><th>状态</th><th>远端提交</th><th></th></tr></thead><tbody>${publications.map(publication=>{
      const verified = publication.remote_verified && publication.repository_url && /^[a-f0-9]{40,64}$/i.test(publication.commit || '');
      const commit = verified ? safeLink(`${publication.repository_url}/tree/${publication.commit}`,publication.commit.slice(0,12))
        : publication.commit ? digest(publication.commit) : '<span class="muted">尚未校验</span>';
      const completed = publication.completed_at ? ' · '+h(when(publication.completed_at)) : '';
      const check = publication.default_branch_verified ? `发布时核验默认分支 · ${h(publication.reviewed_files_verified)} 个文件` : '已核验研究分支提交';
      return `<tr><td>${publication.repository_url?safeLink(publication.repository_url,`${publication.namespace||''}/${publication.repository_name||'查看仓库'}`):h(`${publication.namespace||'待定'}/${publication.repository_name||'尚未建仓'}`)}<small class="cell-sub">${publication.visibility==='public'?'公开':'私有'} · ${h(publication.run_id||publication.bundle_id)}</small><details class="row-details"><summary>发布详情</summary><p>分支 <code>${h(publication.branch||'尚未生成')}</code></p><p>阶段 ${h(publication.stage||'等待处理')}</p><p>清单 SHA256 <code>${h(publication.manifest_sha256||'未提供')}</code></p><p>${h(publication.id)}</p></details></td><td>${badge(publication.status)}${publication.error?`<small class="cell-sub">${h(publication.error.code||'PUBLISHER_ERROR')} · ${h(publication.error.message||'发布失败')}</small>`:''}</td><td>${commit}${publication.remote_verified?`<small class="cell-sub">${check}${completed}</small>`:''}</td><td>${action('重试','local-publisher-retry',publication.id,publication.status!=='failed')}</td></tr>`;
    }).join('')||'<tr><td colspan="4">'+empty('暂无发布记录')+'</td></tr>'}</tbody></table></div>
  </section>`;
}

export function renderLocalPublisher(state) {
  if(!state)return `<section class="panel">${panelHead('本机 Gitlink 发布')}${empty('发布服务暂不可用','请刷新本地控制台。')}</section>`;
  return `<section class="local-publisher"><div class="publisher-summary"><strong>本机 Gitlink Publisher</strong><span>接收 SSH 批次取回的验收产物和手动导入的清单。</span></div><div class="two-col">${renderCredential(state)}${renderPolicy(state)}</div>${renderBundles(state)}${renderPublications(state)}</section>`;
}
