import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { PublisherVault } from './publisher-vault.mjs';
import { GitlinkAdapter } from './gitlink.mjs';
import { validateBundle, writeValidatedBundle } from './publish-bundle.mjs';
import { pushBundle } from './publisher-git.mjs';
import { migrationDeliveryComplete } from './migration-delivery.mjs';
import { AdapterError } from './adapters.mjs';

const fail = (status, code, message) => { throw new AdapterError(status, code, message); };
const now = () => new Date().toISOString();
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const publicBundle = b => ({ id:b.id,version:b.version,run_id:b.manifest.run_id,source:b.manifest.source,evidence:b.manifest.evidence,manifest_sha256:b.manifest_sha256,files:b.manifest.files.map(({content,sourcePath,...file})=>file),review:b.review||null,status:b.status,created_at:b.created_at });
const hasCode = files => files.some(file=>file.kind==='source_code' && file.content?.trim() ||
  file.kind==='source_diff' && /^@@ -\d/m.test(file.content||'') && /^[+-](?![+-]{2} )[^\S\r\n]*\S/m.test(file.content||''));

export async function createPublisher({ dataDir, fetchImpl = fetch, vault = new PublisherVault(dataDir), gitPush = pushBundle } = {}) {
  const file = path.join(dataDir,'publisher-state.json');
  let state={version:1,account:null,policy:{version:1,enabled:false,namespace:null,visibility:'private',repo_prefix:'maca-',auto_create_repo:true,auto_push_branch:true,reviewed_only:true},bundles:[],publications:[],mappings:{},idempotency:{}};
  try {state={...state,...JSON.parse(await readFile(file,'utf8'))};}catch{}
  let queue=Promise.resolve(),active=false,closed=false;
  const save=async()=>{await mkdir(dataDir,{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(state,null,2));await rename(temp,file);};
  const serial=fn=>{const pending=queue.then(fn);queue=pending.catch(()=>{});return pending;};
  const client=async()=>new GitlinkAdapter({token:await vault.get(),fetchImpl});
  const snapshot=async()=>({scope:'local_publisher',credential:{configured:await vault.configured(),store:'windows_dpapi_current_user'},account:state.account,policy:state.policy,bundles:state.bundles.map(publicBundle),publications:state.publications,capabilities:{create_repository:state.publications.some(p=>p.repository_id)?'verified':'implemented_not_permission_proven',git_push:state.publications.some(p=>p.status==='completed'&&p.remote_verified)?'verified':'implemented_not_permission_proven',pull_request:'unavailable',artifact_ingestion:'explicit_reviewed_bundle_only',remote_watcher:'unavailable'}});
  function checkPolicy(bundle,version){
    const p=state.policy;
    if(version!==undefined&&version!==p.version)fail(409,'PUBLISH_POLICY_CHANGED','发布策略已变化，请重新核对');
    if(!p.enabled||!p.auto_create_repo||!p.auto_push_branch)fail(403,'LOCAL_PUBLISHING_DISABLED','尚未启用本机自动建仓和推送策略');
    if(!bundle.review||bundle.review.manifest_sha256!==bundle.manifest_sha256)fail(409,'PUBLISH_REVIEW_REQUIRED','产物必须通过本机发布审核并绑定固定摘要');
    if(p.namespace!==state.account?.login)fail(403,'PUBLISH_NAMESPACE_INVALID','本机发布只允许已认证账号的个人命名空间');
  }
  function newPublication(bundle){
    const existing=state.publications.find(p=>p.bundle_id===bundle.id);if(existing)return existing;
    if(!hasCode(bundle.manifest.files))fail(422,'PUBLISH_SOURCE_REQUIRED','发布产物必须包含实际源码或有内容的源码补丁。');
    requireMigrationDelivery(bundle.manifest);
    const slug=(new URL(bundle.manifest.source.repository_url).pathname.split('/').filter(Boolean).at(-1)||'research').replace(/\.git$/,'').toLowerCase().replace(/[^a-z0-9-]/g,'-').slice(0,24);
    const mappingKey=digest([state.policy.namespace,bundle.manifest.source.repository_url]);
    const name=(state.policy.repo_prefix+slug+'-'+mappingKey.slice(0,8)).slice(0,49);
    const pub={id:'publication_'+randomUUID(),version:1,bundle_id:bundle.id,run_id:bundle.manifest.run_id,manifest_sha256:bundle.manifest_sha256,policy_version:state.policy.version,namespace:state.policy.namespace,visibility:state.policy.visibility,repository_name:name,mapping_key:mappingKey,branch:`mxpilot/${bundle.manifest.source.commit.slice(0,12)}/${bundle.manifest_sha256.slice(0,16)}`,status:'queued',stage:'validated',repository_url:null,repository_id:null,commit:null,error:null,created_at:now(),demo:false};
    state.publications.unshift(pub);return pub;
  }
  function requireMigrationDelivery(manifest) {
    if ((manifest.evidence?.execution==='direct_ssh' || manifest.files.some(file=>file.kind==='source_diff')) && !migrationDeliveryComplete(manifest)) {
      fail(422,'PUBLISH_EVALUATION_REQUIRED','迁移发布需要双语 README、双语评测说明、测试清单、评测脚本和对应的实际结果。');
    }
  }
  async function execute(pub){
    const bundle=state.bundles.find(b=>b.id===pub.bundle_id);
    try {
      await serial(async()=>{checkPolicy(bundle,pub.policy_version);pub.status='running';pub.stage='validating';pub.version++;await save();});
      const token=await vault.get();
      const validated=await validateBundle(bundle.manifest,{secrets:[token]});
      if(validated.manifest_sha256!==pub.manifest_sha256)fail(409,'PUBLISH_DIGEST_CHANGED','产物摘要已变化');
      if(!hasCode(validated.files))fail(422,'PUBLISH_SOURCE_REQUIRED','发布产物必须包含实际源码或有内容的源码补丁。');
      requireMigrationDelivery({...validated.manifest,files:validated.files});
      const api=new GitlinkAdapter({token,fetchImpl}),account=await api.whoami();
      if(account.login!==pub.namespace)fail(403,'PUBLISH_ACCOUNT_CHANGED','当前凭据账号与发布命名空间不一致');
      let mapping,repo;
      await serial(async()=>{
        checkPolicy(bundle,pub.policy_version);mapping=state.mappings[pub.mapping_key];
        if(!mapping){mapping={repository_name:pub.repository_name,namespace:pub.namespace,visibility:pub.visibility,marker:'MXPilot publication mapping '+randomUUID(),creation_requested:false};state.mappings[pub.mapping_key]=mapping;}
        if(mapping.visibility!==pub.visibility||mapping.namespace!==pub.namespace)fail(409,'PUBLISH_MAPPING_CHANGED','已有仓库映射与当前策略不一致');pub.stage='repository_lookup';await save();
      });
      try {repo=await api.getRepository(pub.namespace,mapping.repository_name);}catch(e){if(e.code!=='GITLINK_NOT_FOUND')throw e;}
      if(repo&&!mapping.repository_id&&(!mapping.creation_requested||!repo.description.includes(mapping.marker)))fail(409,'PUBLISH_REPOSITORY_COLLISION','发现同名仓库但无法证明由本发布器创建，停止推送');
      if(!repo){
        await serial(async()=>{checkPolicy(bundle,pub.policy_version);mapping.creation_requested=true;pub.stage='creating_repository';await save();});
        repo=await api.createRepository(account,mapping.repository_name,pub.visibility,mapping.marker);
      }
      if(repo.visibility!==pub.visibility||(mapping.repository_id&&mapping.repository_id!==repo.id))fail(409,'PUBLISH_REPOSITORY_CHANGED','仓库身份或可见性已变化，停止推送');
      await serial(async()=>{mapping.repository_id=repo.id;pub.repository_id=repo.id;pub.repository_url=repo.url;pub.stage='preparing_git';await save();});
      // Never stage a previous checkout: local edits or stale Git objects must not enter a retry.
      // A fixed commit date makes the fresh, parentless commit reproducible across attempts.
      const directory=path.join(dataDir,'publisher-checkouts',pub.id+'-'+randomUUID());
      await writeValidatedBundle(validated,directory);
      await serial(async()=>{checkPolicy(bundle,pub.policy_version);pub.stage='pushing_branch';await save();});
      const result=await gitPush({directory,repositoryUrl:repo.clone_url,branch:pub.branch,username:account.login,token,commitDate:pub.created_at,
        reviewedFiles:validated.files,selectDefaultBranch:async()=>{
          await serial(async()=>{checkPolicy(bundle,pub.policy_version);pub.stage='verifying_default_branch';await save();});
          const current=await api.getRepository(pub.namespace,mapping.repository_name);
          if(current.id!==repo.id || current.visibility!==pub.visibility)fail(409,'PUBLISH_REPOSITORY_CHANGED','仓库身份或可见性已变化。');
          if(current.default_branch===pub.branch)return;
          const known=state.publications.some(row=>row.repository_id===repo.id && row.branch===current.default_branch && row.remote_verified===true);
          if(!known && ![null,'master','main'].includes(current.default_branch))fail(409,'PUBLISH_DEFAULT_CHANGED','当前默认分支由其他流程管理，请先核对 Gitlink 设置。');
          await api.setDefaultBranch(pub.namespace,mapping.repository_name,pub.branch);
        }});
      if(result.remote_verified!==true || result.default_branch_verified!==true || result.default_branch!==pub.branch || !/^[a-f0-9]{40}$/.test(result.commit||'') ||
         result.reviewed_files_verified!==validated.files.length)fail(503,'PUBLISH_DEFAULT_NOT_VERIFIED','Gitlink 默认分支和审核文件还未通过回读。');
      const home=await api.getRepository(pub.namespace,mapping.repository_name);
      if(home.id!==repo.id || home.visibility!==pub.visibility || home.default_branch!==pub.branch) {
        fail(503,'PUBLISH_DEFAULT_NOT_VERIFIED','Gitlink 网页的默认分支还未指向已核验的提交。');
      }
      await serial(async()=>{pub.status='completed';pub.stage='default_branch_verified';pub.commit=result.commit;pub.remote_verified=true;
        pub.default_branch_verified=true;pub.default_branch=result.default_branch;pub.reviewed_files_verified=result.reviewed_files_verified;
        pub.completed_at=now();pub.error=null;pub.version++;await save();});
    }catch(e){await serial(async()=>{pub.status='failed';pub.stage=pub.repository_id?'push_failed':'publication_failed';pub.error={code:e.status?e.code:'PUBLISHER_FAILED',message:e.status?e.message:'本机发布失败，未记录凭据或上游原始输出',retryable:!e.status||e.status>=500};pub.version++;await save();});}
  }
  async function drain(){
    if(active||closed)return;active=true;
    try {let pub;while(!closed&&(pub=state.publications.findLast(p=>p.status==='queued')))await execute(pub);}finally{active=false;}
  }
  let recovered=false;
  for(const pub of state.publications)if(pub.status==='running'){pub.status='failed';pub.stage='interrupted';pub.error={code:'PUBLISHER_INTERRUPTED',message:'本机服务曾重启，请重试同一发布；将先核对仓库和分支',retryable:true};pub.version++;recovered=true;}
  if(recovered)await save();
  const request=({method,pathname,body={},key,publisherToken,sshBatchReview})=>serial(async()=>{
    const route=pathname.replace('/local/v1/publisher','');
    if(method==='GET'&&route==='/status')return {status:200,body:await snapshot()};
    if(method==='GET'&&/^\/bundles\/[^/]+$/.test(route)){
      const b=state.bundles.find(b=>b.id===route.split('/')[2]);if(!b)fail(404,'BUNDLE_NOT_FOUND','发布产物不存在');
      return {status:200,body:{...publicBundle(b),manifest:structuredClone(b.manifest)}};
    }
    const signature=digest(sshBatchReview?[method,route,body,sshBatchReview]:[method,route,body]);const prior=Object.hasOwn(state.idempotency,key)&&state.idempotency[key];if(prior){if(prior.signature!==signature)fail(409,'IDEMPOTENCY_CONFLICT','发布幂等键不能用于不同请求');return prior.result;}
    let result;
    if(method==='POST'&&route==='/credential'){
      if (Object.keys(body).length || typeof publisherToken !== 'string' || !/^[\x21-\x7e]{16,4096}$/.test(publisherToken))
        fail(422,'GITLINK_CREDENTIAL_INVALID','请输入有效的 Gitlink 访问令牌');
      if (state.publications.some(publication=>['queued','running'].includes(publication.status)))
        fail(409,'PUBLISHER_BUSY','发布进行中，请完成后再更换发布凭据。');
      const account=await new GitlinkAdapter({token:publisherToken,fetchImpl}).whoami();
      if(state.account&&state.account.login!==account.login){
        state.policy={...state.policy,version:state.policy.version+1,namespace:account.login,enabled:false,updated_at:now()};
        await save();
      }
      await vault.set(publisherToken);
      state.account=account;
      result={status:200,body:{account,authenticated:true,write_permission:'not_tested'}};
    }else if(method==='POST'&&route==='/test'){
      state.account=await(await client()).whoami();result={status:200,body:{account:state.account,authenticated:true,write_permission:'not_tested'}};
    }else if(method==='PUT'&&route==='/policy'){
      if(body.expected_version!==state.policy.version)fail(409,'VERSION_CONFLICT','发布策略版本已变化');
      if(!state.account||body.namespace!==state.account.login)fail(422,'PUBLISH_NAMESPACE_INVALID','先验证账号，只允许账号自己的命名空间');
      if(!['private','public'].includes(body.visibility)||!/^[a-z0-9-]{0,20}$/.test(body.repo_prefix??''))fail(422,'PUBLISH_POLICY_INVALID','可见性或仓库前缀无效');
      if(body.enabled&&body.visibility==='public'&&body.public_reviewed_only!==true)fail(422,'PUBLIC_REVIEW_REQUIRED','公开自动发布必须限定已审核代码和报告');
      state.policy={version:state.policy.version+1,enabled:body.enabled===true,namespace:body.namespace,visibility:body.visibility,repo_prefix:body.repo_prefix??'maca-',auto_create_repo:true,auto_push_branch:true,reviewed_only:true,updated_at:now()};result={status:200,body:state.policy};
    }else if(method==='POST'&&route==='/bundles'){
      if(body.manifest?.files?.some(f=>f.sourcePath!==undefined))fail(422,'BROWSER_FILE_PATH_REJECTED','浏览器只接收显式文本内容，不能读取本机文件路径');
      const token=await vault.get().catch(error=>{
        if(error.code!=='GITLINK_CREDENTIAL_REQUIRED')throw error;
        return null;
      });
      const v=await validateBundle(body.manifest,{secrets:token?[token]:[]});
      const priorBundle=state.bundles.find(b=>b.manifest_sha256===v.manifest_sha256);
      const b=priorBundle||{id:'bundle_'+randomUUID(),version:1,manifest:{...v.manifest,files:v.files,manifest_sha256:v.manifest_sha256},manifest_sha256:v.manifest_sha256,status:'awaiting_review',created_at:now()};
      if(!priorBundle)state.bundles.unshift(b);result={status:201,body:publicBundle(b)};
    }else if(method==='POST'&&/^\/bundles\/[^/]+\/approve$/.test(route)){
      if(body.policy_version!==state.policy.version)fail(409,'PUBLISH_POLICY_CHANGED','发布策略已变化，请重新审核当前命名空间和可见性');
      const b=state.bundles.find(b=>b.id===route.split('/')[2]);if(!b)fail(404,'BUNDLE_NOT_FOUND','发布产物不存在');
      if(body.expected_version!==b.version||body.manifest_sha256!==b.manifest_sha256)fail(409,'BUNDLE_VERSION_CHANGED','产物版本或摘要已变化');
      if(body.license_confirmed!==true||body.content_reviewed!==true)fail(422,'PUBLISH_REVIEW_REQUIRED','需要确认许可证与实际发布内容已审核');
      if(state.policy.enabled && !hasCode(b.manifest.files))fail(422,'PUBLISH_SOURCE_REQUIRED','发布产物必须包含实际源码或有内容的源码补丁。');
      if(state.policy.enabled)requireMigrationDelivery(b.manifest);
      if(sshBatchReview&&(sshBatchReview.run_id!==b.manifest.run_id || state.policy.namespace!==sshBatchReview.namespace ||
          state.policy.visibility!==sshBatchReview.visibility || !state.policy.enabled || !state.policy.reviewed_only)) {
        fail(409,'PUBLISH_POLICY_CHANGED','自动发布超出本批次授权。');
      }
      b.review={reviewer:sshBatchReview?'ssh_batch_verified':'local_console_user',reviewed_at:now(),manifest_sha256:b.manifest_sha256,license_confirmed:true,content_reviewed:true,
        ...(sshBatchReview?{batch_id:sshBatchReview.batch_id}:{})};b.status='reviewed';b.version++;
      if(state.policy.enabled)newPublication(b);result={status:200,body:publicBundle(b)};
    }else if(method==='POST'&&route==='/publications'){
      const b=state.bundles.find(b=>b.id===body.bundle_id);if(!b)fail(404,'BUNDLE_NOT_FOUND','发布产物不存在');checkPolicy(b,body.policy_version);result={status:202,body:newPublication(b)};
    }else if(method==='POST'&&/^\/publications\/[^/]+\/retry$/.test(route)){
      const pub=state.publications.find(p=>p.id===route.split('/')[2]);if(!pub)fail(404,'PUBLICATION_NOT_FOUND','发布记录不存在');
      if(pub.version!==body.expected_version)fail(409,'VERSION_CONFLICT','发布记录已变化');if(pub.status!=='failed')fail(409,'PUBLICATION_NOT_FAILED','只能重试失败发布');
      checkPolicy(state.bundles.find(b=>b.id===pub.bundle_id),pub.policy_version);pub.status='queued';pub.version++;result={status:202,body:pub};
    }else fail(404,'LOCAL_PUBLISHER_ROUTE_NOT_FOUND','本机发布接口不存在');
    Object.defineProperty(state.idempotency,key,{value:{signature,result:structuredClone(result)},writable:true,enumerable:true,configurable:true});await save();if(result.status===202||(route.endsWith('/approve')&&state.policy.enabled))setTimeout(()=>void drain(),0);return result;
  });
  if(state.policy.enabled&&state.publications.some(p=>p.status==='queued'))setTimeout(()=>void drain(),0);
  return {request,close(){closed=true;},snapshot:()=>serial(async()=>structuredClone(await snapshot()))};
}
