import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AdapterError } from './adapters.mjs';
import { prepareMacaTask, readMacaWiki, reviewMacaAcceptance } from './maca-wiki.mjs';
import { validateBundle } from './publish-bundle.mjs';
import { loadSshPreset } from './ssh-preset.mjs';
import { migrationDeliveryComplete, withMigrationDelivery } from './migration-delivery.mjs';

const sha = /^[a-f0-9]{64}$/;
const repository = /^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/i;
const modelRepository = /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+$/i;
const stages = new Set(['queued', 'migrating', 'self_review', 'waiting_gpu', 'acceptance']);
const remoteStages = new Set([...stages, 'passed', 'failed', 'missing']);
const steps = new Set(['fetching_source','configuring_build','compiling','loading_model',
  'checking_cpu_gpu','checking_kv_cache','checking_http','agent_running']);
const finalStates = new Set(['completed', 'failed', 'skipped']);
const fail = (status, code, message) => { throw new AdapterError(status, code, message); };
const now = () => new Date().toISOString();
const digest = value => createHash('sha256').update(value).digest('hex');
const receiptTime = value => typeof value==='string' && value.length<=40 && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : null;
const filesAllowed = {
  'migration.patch':'source_diff','self-review.json':'report','evaluation.json':'correctness_report',
  'REPORT.md':'report','maca-experience.json':'report','LICENSE':'license','evaluate.py':'source_code',
  'ggml/src/ggml-blas/CMakeLists.txt':'environment','ggml/src/ggml-blas/ggml-blas.cpp':'source_code',
  'ggml/src/ggml-blas/ggml-blas-maca.h':'source_code','nanochat/gpt.py':'source_code','nanochat/tokenizer.py':'source_code',
  'README.md':'documentation','README.zh-CN.md':'documentation','EVALUATION.md':'documentation',
  'EVALUATION.zh-CN.md':'documentation','test-suite.json':'manifest','model-manifest.json':'manifest',
  'install.sh.txt':'environment','download_model.py':'source_code','run_trial.py':'source_code',
  'serve.py':'source_code','evaluate_structured.py':'source_code','install-decode.sh.txt':'environment',
  'evaluate_harness.py':'source_code','install-harness.sh.txt':'environment',
  'evaluate_pd.py':'source_code','pd-evaluation.json':'report','pd-kv-inventory.json':'report',
  'python-packages.json':'environment',
  'python/sglang/srt/batch_invariant_ops/batch_invariant_ops.py':'source_code',
  'python/sglang/srt/layers/deep_gemm_wrapper/entrypoint.py':'source_code',
  'python/sglang/srt/layers/torchao_utils.py':'source_code',
};
const ggmlSources = ['ggml/src/ggml-blas/CMakeLists.txt','ggml/src/ggml-blas/ggml-blas.cpp','ggml/src/ggml-blas/ggml-blas-maca.h'];
const modelSources = ['model-manifest.json','LICENSE','evaluate.py','install.sh.txt','download_model.py','run_trial.py'];
const sglangSources = [...modelSources,'python-packages.json',...Object.keys(filesAllowed).filter(name=>name.startsWith('python/sglang/'))];

function checkAcceptance(bundle) {
  const files=Object.fromEntries(bundle.files.map(file=>[file.path,file]));
  const patch=files['migration.patch'], review=JSON.parse(files['self-review.json']?.content||'null');
  const evaluation=JSON.parse(files['evaluation.json']?.content||'null');
  const evidence=bundle.manifest.evidence;
  const checks=Object.values(evaluation?.checks||{});
  if (bundle.files.some(file=>filesAllowed[file.path]!==file.kind) || !patch?.size_bytes || !files['REPORT.md']?.size_bytes ||
      !review || review.decision!=='pass' || review.patch_sha256!==patch.sha256 ||
      !evaluation || evaluation.passed!==true || evaluation.demo===true || evaluation.synthetic===true ||
      evaluation.patch_sha256!==patch.sha256 || !checks.length || checks.some(item=>item?.passed!==true) ||
      evaluation.device!==evidence.device || evaluation.maca_version!==evidence.maca_version ||
      (evaluation.framework ?? null)!==(evidence.framework_version ?? null) ||
      !Number.isSafeInteger(evaluation.visible_vram_bytes) || evaluation.visible_vram_bytes<1) {
    throw new Error('SSH_BATCH_EVIDENCE_MISMATCH');
  }
  return {hasLicense:Boolean(files.LICENSE?.size_bytes),acceptance:{device:evaluation.device,
    maca_version:evaluation.maca_version,checks_passed:checks.length}};
}

export async function createSshBatchQueue({root, dataDir, publisher, transport, getPlan, tickMs = 4000}) {
  const file = path.join(dataDir, 'ssh-batches.json');
  let batches;
  try {
    const stored = JSON.parse(await readFile(file, 'utf8'));
    if (stored.version !== 1 || !Array.isArray(stored.batches)) throw new Error('Invalid SSH batch store');
    batches = stored.batches;
  } catch (error) {
    if (error.code !== 'ENOENT') {
      return {
        request() { fail(503,'SSH_BATCH_STORE_INVALID','SSH 批次记录暂不可读，原文件已保留。'); },
        close:()=>{},
      };
    }
    batches = [];
  }
  const byId = id => batches.find(batch => batch.id === id);
  let queue = Promise.resolve();
  const serial = action => {
    const pending = queue.then(action);
    queue = pending.catch(() => {});
    return pending;
  };
  async function save() {
    const temporary = file + '.' + randomUUID() + '.tmp';
    await mkdir(dataDir, { recursive:true });
    try {
      await writeFile(temporary, JSON.stringify({version:1,batches},null,2), {flag:'wx'});
      await rename(temporary,file);
    } finally { await unlink(temporary).catch(()=>{}); }
  }
  const list = () => batches.map(({submission_key, signature, ...batch}) => ({
    ...batch, jobs:batch.jobs.map(({dispatch, environment, ...job})=>job),
  }));
  function failJob(batch, job, code) {
    const phase = job.remote_events?.findLast(event=>stages.has(event.stage))?.stage ?? job.remote_stage ?? null;
    Object.assign(job,{status:'failed',error:code,updated_at:now(),rsi:{schema_version:1,outcome:'failed',
      remote_stage:phase, failure_code:code, reused_experience_ids:job.experience_ids ?? []}});
    batch.status='blocked';
  }
  function activeEntries() {
    const entries=[];
    const computing=new Map();
    const ready=batches.filter(batch=>batch.status==='running').flatMap(batch=>{
      const job=batch.jobs.find(row=>!finalStates.has(row.status));
      return job ? [{batch,job}] : [];
    });
    ready.sort((a,b)=>Number(Boolean(b.job.dispatch))-Number(Boolean(a.job.dispatch)));
    for (const {batch,job} of ready) {
      if (!job.bundle_id) {
        const node=computing.get(batch.connection_id) ?? {count:0,shared:true};
        if (node.count && (!node.shared || !job.parallel_preparation || node.count>=3)) continue;
        computing.set(batch.connection_id,{count:node.count+1,shared:job.parallel_preparation===true});
      }
      entries.push({batch_id:batch.id,job_id:job.id});
    }
    return entries;
  }

  async function advance(batch, job) {
    if (job.bundle_id) {
      const published = await publisher.snapshot();
      const release = published.publications.find(row=>row.bundle_id===job.bundle_id);
      const bundle = published.bundles.find(row=>row.id===job.bundle_id);
      if (release?.status === 'completed' && release.remote_verified === true && release.default_branch_verified === true &&
          release.run_id === job.id && release.manifest_sha256 === job.manifest_sha256 &&
          typeof release.commit==='string' && /^[a-f0-9]{40}$/.test(release.commit)) {
        job.publication = {commit:release.commit,repository_url:release.repository_url,branch:release.branch};
        job.status = 'completed';
        job.error = null;
        job.updated_at = now();
        if (batch.jobs.every(row=>finalStates.has(row.status))) batch.status='completed';
        return true;
      }
      const status = release?.status === 'failed' ? 'publication_failed'
        : release ? 'publishing' : bundle?.review?.content_reviewed ? 'awaiting_publication' : 'awaiting_review';
      if (status==='awaiting_review' && batch.auto_publish && job.has_license && bundle &&
          published.policy.version===batch.publish_policy.version &&
          published.policy.namespace===batch.publish_policy.namespace &&
          published.policy.visibility===batch.publish_policy.visibility && published.policy.enabled) {
        try {
          await publisher.request({method:'POST',pathname:'/local/v1/publisher/bundles/'+bundle.id+'/approve',
            key:'ssh-batch-approve-'+job.id,body:{manifest_sha256:job.manifest_sha256,expected_version:bundle.version,
              policy_version:batch.publish_policy.version,license_confirmed:true,content_reviewed:true},
            sshBatchReview:{batch_id:batch.id,run_id:job.id,namespace:batch.publish_policy.namespace,visibility:batch.publish_policy.visibility}});
          Object.assign(job,{status:'publishing',error:null,updated_at:now()});
          return true;
        } catch (error) {
          const code=error.code||'SSH_BATCH_AUTO_REVIEW_UNAVAILABLE';
          if (job.error===code) return false;
          Object.assign(job,{status,error:code,updated_at:now()});
          return true;
        }
      }
      const code = release?.error?.code ?? null;
      if (status===job.status && code===job.error) return false;
      Object.assign(job,{status,error:code,updated_at:now()});
      return true;
    }
    const node = transport(batch.connection_id);
    if (!node) {
      if (job.sync_status === 'ssh_disconnected') return false;
      job.sync_status = 'ssh_disconnected';
      return true;
    }
    if (!job.dispatch) {
      const wiki = await readMacaWiki({root,dataDir});
      const prepared = prepareMacaTask(job.plan,job.environment,wiki);
      job.dispatch = {id:job.id,recipe:job.recipe,source_url:job.plan.source_url,
        source_commit:job.plan.source_commit,license:job.license,timeout_seconds:job.timeout_seconds,
        prompt:prepared.prompt};
      job.experience_ids = prepared.suggestion_ids;
      // Persist the exact envelope before the first SSH write. A lost reply replays the same ID.
      return true;
    }
    let remote;
    try {
      if (job.preset && !job.recipe_installed && !job.remote_seen) {
        const preset=await loadSshPreset(job.preset);
        if (preset?.recipe.sha256!==job.recipe.sha256) {
          failJob(batch,job,'PRESET_CHANGED');
          return true;
        }
        const receipt=await node.batchRequest({action:'install_recipe',recipe:job.recipe,files:preset.files});
        if (receipt?.installed!==true || receipt.id!==job.recipe.id || receipt.sha256!==job.recipe.sha256) {
          throw new Error('Invalid installation receipt');
        }
        job.recipe_installed=true;
        return true;
      }
      remote = job.remote_seen
        ? await node.batchRequest({ action:'status', id:job.id })
        : await node.batchRequest({ action:'submit', task:job.dispatch });
    } catch {
      if (job.sync_status === 'ssh_sync_failed') return false;
      job.sync_status = 'ssh_sync_failed';
      return true;
    }
    if (remote?.id !== job.id || !remoteStages.has(remote?.stage)) {
      if (job.sync_status === 'invalid_receipt') return false;
      job.sync_status = 'invalid_receipt';
      return true;
    }
    const remoteAt=receiptTime(remote.updated_at);
    const progress=steps.has(remote.progress?.step) && stages.has(remote.stage) ? remote.progress.step : null;
    const timeline=Array.isArray(remote.events) ? remote.events.slice(-12).flatMap(event=>{
      const at=receiptTime(event?.at);
      return at && remoteStages.has(event?.stage) ? [{stage:event.stage,at}] : [];
    }) : job.remote_events ?? [];
    if (!Array.isArray(remote.events) && remoteAt && job.remote_stage!==remote.stage) {
      timeline.push({stage:remote.stage,at:remoteAt});
    }
    const changed = job.remote_stage !== remote.stage || job.remote_at !== remoteAt || job.remote_progress !== progress ||
      JSON.stringify(job.remote_events)!==JSON.stringify(timeline);
    Object.assign(job,{remote_seen:true,remote_stage:remote.stage,remote_at:remoteAt,remote_events:timeline.slice(-12),remote_progress:progress});
    if (remote.stage==='missing' || remote.stage==='failed') {
      const code=remote.stage==='missing'?'REMOTE_TASK_MISSING'
        : typeof remote.code==='string' && /^[A-Z_]{1,60}$/.test(remote.code) ? remote.code : 'REMOTE_STAGE_FAILED';
      failJob(batch,job,code);
      job.sync_status='synced';
      job.remote_synced_at=job.updated_at;
      return true;
    }
    const sync=remoteAt && Date.now()-Date.parse(remoteAt)>100_000 && remote.stage!=='passed'?'remote_update_stale':'synced';
    const syncChanged = job.sync_status !== sync;
    job.sync_status=sync;
    if (changed || syncChanged) job.remote_synced_at=now();
    if (remote.stage !== 'passed') {
      job.status=remote.stage;
      if (changed || syncChanged) job.updated_at=now();
      return changed || syncChanged;
    }
    job.status='collecting';
    let artifacts;
    try { artifacts = await node.batchRequest({action:'artifacts',id:job.id}); }
    catch {
      job.sync_status='artifact_sync_failed';
      return true;
    }
    try {
      const manifest = artifacts?.manifest;
      if (artifacts?.id!==job.id || manifest?.run_id!==job.id ||
          manifest?.source?.commit!==job.plan.source_commit || manifest?.source?.repository_url!==job.plan.source_url ||
          manifest?.source?.license!==job.license || manifest?.evidence?.recipe_sha256!==job.recipe.sha256 ||
          manifest?.evidence?.execution!=='direct_ssh' || manifest?.evidence?.status!=='measured' ||
          manifest?.evidence?.outcome!=='passed' || manifest?.evidence?.device!==job.environment.device ||
          manifest?.evidence?.maca_version!==job.environment.maca_version ||
          (job.environment.framework_version && manifest?.evidence?.framework_version!==job.environment.framework_version)) {
        throw new Error('SSH_BATCH_EVIDENCE_MISMATCH');
      }
      const verified = await validateBundle(manifest,{maxTotalBytes:480_000});
      const {hasLicense,acceptance}=checkAcceptance(verified);
      if (job.require_source_files && !ggmlSources.every(name=>verified.files.some(file=>file.path===name && file.size_bytes>0))) {
        fail(422,'SSH_BATCH_SOURCE_FILES_MISSING','内置 GGML 任务缺少验收后的源码文件。');
      }
      const delivery = migrationDeliveryComplete(manifest) ? manifest : await withMigrationDelivery(manifest);
      if (job.source_kind==='sglang') {
        const review=JSON.parse(verified.files.find(file=>file.path==='self-review.json').content);
        const evidence=JSON.parse(verified.files.find(file=>file.path==='evaluation.json').content);
        const records=new Map(verified.files.map(file=>[file.path,file]));
        const profile=JSON.parse(records.get('model-manifest.json')?.content ?? 'null');
        if (!migrationDeliveryComplete(delivery) || !sglangSources.every(name=>records.get(name)?.sha256 &&
            records.get(name).sha256===review.reviewed_files?.[name]) || !profile || evidence.model!==profile.model ||
            evidence.model_revision!==profile.revision || evidence.deterministic_inference!==true ||
            !evidence.checks?.gpu_execution?.workers?.some(worker=>Number.isFinite(worker.allocated_mib)&&worker.allocated_mib>0) ||
            !['migration.patch','model-manifest.json','evaluate.py','run_trial.py'].every(name=>
              evidence.sources?.[name]===records.get(name)?.sha256)) {
          fail(422,'SSH_BATCH_SGLANG_DELIVERY_INVALID','SGLang 交付缺少确定性实测、已审核源码或双语评测。');
        }
      }
      if (['model','engine'].includes(job.source_kind)) {
        const records=new Map(verified.files.map(file=>[file.path,file]));
        const review=JSON.parse(records.get('self-review.json').content);
        const evaluation=JSON.parse(records.get('evaluation.json').content);
        const profile=JSON.parse(records.get('model-manifest.json')?.content ?? 'null');
        const sourceUrl=profile?.source_url ?? (profile && 'https://huggingface.co/'+profile.model);
        const sourceCommit=profile?.source_commit ?? profile?.revision;
        if (!modelSources.every(name=>records.get(name)?.sha256 && records.get(name).sha256===review.reviewed_files?.[name]) ||
            !migrationDeliveryComplete(manifest) || !profile || sourceUrl!==job.plan.source_url ||
            sourceCommit!==job.plan.source_commit || evaluation.model!==profile.model || evaluation.model_revision!==profile.revision ||
            evaluation.checks?.gpu_execution?.passed!==true) {
          fail(422,'SSH_BATCH_MODEL_DELIVERY_INVALID','单卡部署缺少与审核及验收对应的模型、源码或双语交付。');
        }
        if (job.preset==='vllm-pd-c500') {
          const pd=JSON.parse(records.get('pd-evaluation.json')?.content ?? 'null');
          const inventory=JSON.parse(records.get('pd-kv-inventory.json')?.content ?? 'null');
          const cases=['model_snapshot','prefill_artifacts','decode_import','token_parity','gpu_execution'];
          if (!pd || pd.passed!==true || pd.transport!=='local_filesystem' || pd.model_revision!==profile.revision ||
              !pd.sources || !['evaluate_pd.py','evaluate.py','run_trial.py','model-manifest.json'].every(name=>
                records.get(name)?.sha256 && records.get(name).sha256===pd.sources[name] && pd.sources[name]===review.reviewed_files?.[name]) ||
              !cases.every(key=>pd.checks?.[key]?.passed===true && evaluation.checks?.['pd_'+key]?.passed===true) ||
              !Array.isArray(inventory) || inventory.length===0 || inventory.length!==pd.checks.prefill_artifacts.layers ||
              !inventory.every(row=>sha.test(row.sha256 ?? '') && Number.isSafeInteger(row.bytes) && row.bytes>0)) {
            fail(422,'SSH_BATCH_PD_DELIVERY_INVALID','Prefill / Decode 交付缺少经过审核的评测脚本、KV 缓存清单或实测证据。');
          }
        }
      }
      if (['decode','harness'].includes(job.source_kind)) {
        const records=new Map(verified.files.map(file=>[file.path,file]));
        const review=JSON.parse(records.get('self-review.json').content);
        const evaluated=JSON.parse(records.get('evaluation.json').content);
        const names=job.source_kind==='harness' ? ['serve.py','evaluate_harness.py','install-harness.sh.txt','evaluate.py','run_trial.py']
          : job.preset==='transformers-c500' ? ['serve.py','evaluate.py','run_trial.py']
          : ['evaluate_structured.py','install-decode.sh.txt'];
        if (!migrationDeliveryComplete(manifest) || ![...names,'model-manifest.json','LICENSE','download_model.py'].every(name=>
          records.get(name)?.sha256 && records.get(name).sha256===review.reviewed_files?.[name] &&
          records.get(name).sha256===evaluated.sources?.[name])) {
          fail(422,'SSH_BATCH_DECODE_DELIVERY_INVALID','解码任务缺少经审核且与实测对应的程序、模型清单或双语评测。');
        }
      }
      const {manifest:reviewedDelivery,review}=reviewMacaAcceptance(delivery,job);
      const publishedBundle = await validateBundle(reviewedDelivery);
      const receipt = await publisher.request({method:'POST',pathname:'/local/v1/publisher/bundles',
        body:{manifest:reviewedDelivery},key:'ssh-batch-import-'+job.id+'-'+publishedBundle.manifest_sha256});
      Object.assign(job,{bundle_id:receipt.body.id,manifest_sha256:publishedBundle.manifest_sha256,
        status:'awaiting_review',has_license:hasLicense,acceptance,rsi:review,error:null,updated_at:now()});
    } catch (error) {
      if (error.status>=500) {
        job.sync_status='artifact_import_unavailable';
        return true;
      }
      failJob(batch,job,error.code || 'SSH_BATCH_EVIDENCE_MISMATCH');
    }
    return true;
  }

  let scheduled, closed=false;
  function schedule() {
    if (closed || scheduled || !activeEntries().length) return;
    scheduled=setTimeout(()=>{
      scheduled=null;
      void serial(async()=>{
        if (closed) return;
        for (const entry of activeEntries()) {
          if (closed) break;
          const batch=byId(entry.batch_id);
          const job=batch.jobs.find(row=>row.id===entry.job_id);
          const before=structuredClone(batch);
          try { if (await advance(batch,job)) await save(); }
          catch { batches[batches.indexOf(batch)]=before; }
        }
      }).finally(schedule);
    },tickMs);
    scheduled.unref?.();
  }
  schedule();

  return {
    close(){closed=true;clearTimeout(scheduled);},
    request({method,pathname,body,key}) {
      return serial(async()=>{
        if (method==='GET' && pathname==='/local/v1/ssh-batches') return {status:200,body:{items:list()}};
        const skip=method==='POST' && /^\/local\/v1\/ssh-batches\/(batch_[a-f0-9-]{36})\/skip-failed$/.exec(pathname);
        if (skip) {
          const batch=byId(skip[1]),job=batch?.jobs.find(row=>row.id===body?.job_id);
          if (job?.status==='skipped') return {status:200,body:list().find(row=>row.id===batch.id)};
          if (batch?.status!=='blocked' || job?.status!=='failed') fail(409,'SSH_BATCH_SKIP_CONFLICT','该任务目前不能跳过。');
          const before=structuredClone(batches);
          job.status='skipped';
          job.updated_at=now();
          batch.status=batch.jobs.every(row=>finalStates.has(row.status))?'completed':'running';
          try { await save(); } catch(error) { batches=before;throw error; }
          schedule();
          return {status:200,body:list().find(row=>row.id===batch.id)};
        }
        if (method!=='POST' || pathname!=='/local/v1/ssh-batches') fail(404,'SSH_BATCH_ROUTE_UNKNOWN','SSH 批次接口不存在。');
        const signature=digest(JSON.stringify(body));
        const existing=batches.find(batch=>batch.submission_key===key);
        if (existing) {
          if (existing.signature!==signature) fail(409,'IDEMPOTENCY_CONFLICT','该提交已对应另一个 SSH 批次。');
          return {status:200,body:list().find(batch=>batch.id===existing.id)};
        }
        if (batches.length>=100 || !Array.isArray(body?.jobs) || !body.jobs.length || body.jobs.length>10 ||
            typeof body.title!=='string' || !body.title.trim() || body.title.length>120) {
          fail(422,'SSH_BATCH_INVALID','每批需要名称及 1–10 个冻结任务。');
        }
        if (!transport(body.connection_id)) fail(409,'SSH_BATCH_NODE_UNAVAILABLE','请先用已核实指纹的 SSH 密码连接选定节点。');
        const policy=await publisher.snapshot();
        if (!policy.policy.enabled || !policy.credential.configured || !policy.account?.login) {
          fail(409,'SSH_BATCH_PUBLISHER_UNAVAILABLE','请先配置并启用 Gitlink 发布策略。');
        }
        if (body.auto_publish===true && (!policy.policy.reviewed_only || body.policy_version!==policy.policy.version)) {
          fail(409,'PUBLISH_POLICY_CHANGED','请刷新并重新授权本批次的自动发布。');
        }
        const ids=new Set();
        const jobs=[];
        for (const entry of body.jobs) {
          const preset=entry?.preset===undefined ? null : await loadSshPreset(entry.preset);
          if (entry?.preset!==undefined && !preset) fail(422,'SSH_PRESET_UNKNOWN','此项目没有可用的内置 SSH 迁移配方。');
          const row=preset ? {recipe_id:preset.recipe.id,recipe_sha256:preset.recipe.sha256,license:preset.license,
            timeout_seconds:preset.timeout_seconds,environment:preset.environment} : entry;
          const plan=preset ? {...preset.plan,id:'preset:'+preset.project,status:'frozen'} : getPlan(row?.plan_id);
          const sourceKind=preset?.source_kind;
          const sourcePattern=sourceKind==='model' ? modelRepository : repository;
          if (!plan || plan.status!=='frozen' || ids.has(plan.id) || !sourcePattern.test(plan.source_url) ||
              !/^[a-f0-9]{40}$/.test(plan.source_commit || '') ||
              typeof row?.recipe_id!=='string' || !/^[a-z][a-z0-9_-]{0,47}$/.test(row.recipe_id) ||
              typeof row.recipe_sha256!=='string' || !sha.test(row.recipe_sha256) ||
              typeof row.license!=='string' || !/^[a-zA-Z0-9.+-]{1,80}$/.test(row.license) ||
              !Number.isSafeInteger(row.timeout_seconds) || row.timeout_seconds<30 || row.timeout_seconds>3600) {
            fail(422,'SSH_BATCH_JOB_INVALID','任务需使用不同的冻结 GitHub 计划及固定配方摘要、许可证和超时。');
          }
          const prepared=prepareMacaTask(plan,row.environment,{items:[]});
          ids.add(plan.id);
          jobs.push({id:'ssh_'+randomUUID(),plan,recipe:{id:row.recipe_id,sha256:row.recipe_sha256},
            ...(preset?{preset:preset.project,...(sourceKind?{source_kind:sourceKind}:{require_source_files:true})}:{}),
            ...(preset?.parallel_preparation?{parallel_preparation:true}:{}),
            license:row.license,timeout_seconds:row.timeout_seconds,
            environment:prepared.target,status:'queued',updated_at:now()});
        }
        const batch={id:'batch_'+randomUUID(),title:body.title.trim(),connection_id:body.connection_id,
          created_at:now(),status:'running',jobs,submission_key:key,signature,auto_publish:body.auto_publish===true,
          publish_policy:{version:policy.policy.version,namespace:policy.policy.namespace,visibility:policy.policy.visibility}};
        batches.push(batch);
        try { await save(); } catch (error) { batches.pop();throw error; }
        schedule();
        return {status:201,body:list().find(row=>row.id===batch.id)};
      });
    },
  };
}
