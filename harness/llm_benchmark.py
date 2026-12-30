"""Controller-owned real-model greedy vs prompt-lookup benchmark on MetaX only."""
import hashlib
import json
import statistics
import time
from pathlib import Path

try:
    from .assets import verify_asset
except ImportError:
    from assets import verify_asset

PROMPTS = [
    {'id':'copy-en','category':'copy-friendly','text': 'Repeat the following passage exactly, without an introduction:\nThe river flows past the old bridge. The morning light touches the water. The river flows past the old bridge. The morning light touches the water.'},
    {'id':'code','category':'code','text':'Write a Python function named binary_search(items, target). Return the index or -1. Include the function only.'},
    {'id':'qa','category':'general','text':'Explain in three short sentences why GPU memory bandwidth affects language model decoding speed.'},
    {'id':'copy-zh','category':'copy-friendly','text':'请逐字复述引号内的文字，不加解释：“沐曦推理实验必须先验证正确性，再比较性能。所有模型版本、输入和原始计时都需要记录。沐曦推理实验必须先验证正确性，再比较性能。”'},
]
DEFAULT_PROFILE={'max_new_tokens':48,'repeats':3,'prompt_lookup_num_tokens':4,'max_matching_ngram_size':3,
                 'input_tokens_limit':256,'batch_size':1,'seed':42,'attention':'eager'}


def validate_profile(value):
    if value is not None and not isinstance(value, dict):
        raise ValueError('LLM profile must be an object')
    result={**DEFAULT_PROFILE,**(value or {})}
    if set(result)!=set(DEFAULT_PROFILE):raise ValueError('Unknown LLM benchmark profile fields')
    for key,lo,hi in [('max_new_tokens',8,128),('repeats',2,5),('prompt_lookup_num_tokens',1,8),
                      ('max_matching_ngram_size',1,5),('input_tokens_limit',64,512)]:
        if type(result[key]) is not int or not lo<=result[key]<=hi:raise ValueError('Invalid LLM profile '+key)
    if type(result['batch_size']) is not int or type(result['seed']) is not int or result['batch_size']!=1 or result['seed']!=42 or result['attention']!='eager':
        raise ValueError('First LLM contract freezes batch=1, seed=42 and eager attention')
    return result


def streaming_metrics(chunks, duration_ms, tokens):
    if not chunks or tokens<1:raise ValueError('No generated tokens')
    first=chunks[0]['elapsed_ms'];last=chunks[-1]['elapsed_ms']
    return {'duration_ms':duration_ms,'ttft_ms':first,
            'tpot_ms':(last-first)/(tokens-1) if tokens>1 else None,
            'output_tokens_per_second':tokens/(duration_ms/1000),'output_tokens':tokens,
            'first_chunk_tokens':chunks[0]['tokens'],'stream_chunks':chunks}


def summarize(samples):
    result={}
    for key in ['duration_ms','ttft_ms','tpot_ms','output_tokens_per_second','peak_allocated_gib','peak_reserved_gib']:
        values=[s[key] for s in samples if s.get(key) is not None]
        result[key+'_median']=statistics.median(values) if values else None
    return result


def benchmark(asset, profile, emit, prompts=None, failure_path=None):
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from transformers.generation.candidate_generator import PromptLookupCandidateGenerator
    try:from .evaluate import environment
    except ImportError:from evaluate import environment
    prompts=PROMPTS if prompts is None else prompts
    profile=validate_profile(profile);env=environment()
    if not env['is_metax']:raise RuntimeError('METAX_UNAVAILABLE: real-model benchmark requires MetaX')
    emit('asset','重新核对冻结模型清单与本地文件 SHA256')
    verify_asset(asset)
    torch.manual_seed(profile['seed']);torch.set_num_threads(4)
    tokenizer=AutoTokenizer.from_pretrained(asset['local_path'],local_files_only=True,trust_remote_code=False)
    model=AutoModelForCausalLM.from_pretrained(asset['local_path'],local_files_only=True,
            trust_remote_code=False,use_safetensors=True,dtype=torch.float16,attn_implementation='eager').to('cuda').eval()
    # The downloaded generation config has sampling defaults; this contract is greedy.
    model.generation_config.temperature=1.0
    model.generation_config.top_p=1.0
    model.generation_config.top_k=50
    torch.cuda.synchronize()
    parameters=sum(p.numel() for p in model.parameters());emit('build',f"已加载真实权重 {asset['model_id']} · {parameters:,} 参数 · FP16")
    original_get=model._get_candidate_generator
    trace=[]
    def get_generator(*args,**kwargs):
        generator=original_get(*args,**kwargs)
        if isinstance(generator,PromptLookupCandidateGenerator):
            old_get=generator.get_candidates;old_update=generator.update_candidate_strategy
            def get_candidates(ids):
                candidates=old_get(ids)
                trace.append({'proposed':candidates[0].shape[-1]-ids.shape[-1],'accepted':None})
                return candidates
            def update(ids,scores,n_matches):
                if trace:trace[-1]['accepted']=max(0,int(n_matches.item() if hasattr(n_matches,'item') else n_matches))
                return old_update(ids,scores,n_matches)
            generator.get_candidates=get_candidates;generator.update_candidate_strategy=update
        return generator
    model._get_candidate_generator=get_generator
    class Stream:
        def __init__(self):self.prompt=True;self.chunks=[];self.start=None
        def put(self,ids):
            if self.prompt:self.prompt=False;return
            self.chunks.append({'elapsed_ms':(time.perf_counter_ns()-self.start)/1e6,'tokens':ids.numel()})
        def end(self):pass
    def generate(inputs,lookup,max_tokens):
        trace.clear();stream=Stream();torch.cuda.synchronize();torch.cuda.reset_peak_memory_stats()
        start=time.perf_counter_ns();stream.start=start
        with torch.inference_mode():
            output=model.generate(**inputs,max_new_tokens=max_tokens,do_sample=False,use_cache=True,
                    pad_token_id=tokenizer.pad_token_id or tokenizer.eos_token_id,
                    prompt_lookup_num_tokens=profile['prompt_lookup_num_tokens'] if lookup else None,
                    max_matching_ngram_size=profile['max_matching_ngram_size'],streamer=stream)
        torch.cuda.synchronize();elapsed=(time.perf_counter_ns()-start)/1e6
        ids=output[0,inputs['input_ids'].shape[-1]:].tolist()
        metrics=streaming_metrics(stream.chunks,elapsed,len(ids))
        metrics.update(peak_allocated_gib=torch.cuda.max_memory_allocated()/2**30,
                       peak_reserved_gib=torch.cuda.max_memory_reserved()/2**30,
                       token_ids=ids,text=tokenizer.decode(ids,skip_special_tokens=True),
                       proposed_draft_tokens=sum(r['proposed'] for r in trace),
                       accepted_draft_tokens=sum(r['accepted'] or 0 for r in trace),lookup_rounds=list(trace))
        del output
        return metrics
    cases=[]
    try:
        for prompt in prompts:
            text=tokenizer.apply_chat_template([{'role':'user','content':prompt['text']}],tokenize=False,add_generation_prompt=True)
            inputs=tokenizer(text,return_tensors='pt',truncation=True,max_length=profile['input_tokens_limit']).to('cuda')
            # Both paths warm independently; neither weight loading nor warmup enters timing.
            generate(inputs,False,8);generate(inputs,True,8)
            raw={'baseline':[],'candidate':[]};expected=None
            for trial in range(profile['repeats']):
                for name in (['baseline','candidate'] if trial%2==0 else ['candidate','baseline']):
                    result=generate(inputs,name=='candidate',profile['max_new_tokens'])
                    if expected is None:expected=result['token_ids']
                    if result['token_ids']!=expected:
                        if failure_path:
                            Path(failure_path).write_text(json.dumps({'case':prompt,'trial':trial,'mode':name,
                                'profile':profile,'expected_token_ids':expected,'actual':result,
                                'asset_manifest_sha256':asset['manifest_sha256'],'completed_cases':cases,
                                'scope':'failed correctness; performance not accepted'},ensure_ascii=False,indent=2))
                        raise RuntimeError('TOKEN_MISMATCH: '+prompt['id']+' trial='+str(trial)+' '+name)
                    raw[name].append(result)
                emit('timing',f"{prompt['id']} · A/B {trial+1}/{profile['repeats']} · tokens 一致")
            baseline=summarize(raw['baseline']);candidate=summarize(raw['candidate'])
            proposed=sum(s['proposed_draft_tokens'] for s in raw['candidate']);accepted=sum(s['accepted_draft_tokens'] for s in raw['candidate'])
            cases.append({'case_id':prompt['id'],'category':prompt['category'],'prompt':prompt['text'],
                'prompt_sha256':hashlib.sha256(prompt['text'].encode()).hexdigest(),
                'input_tokens':inputs['input_ids'].shape[-1],'output_tokens':len(expected),'correctness':True,
                'baseline':baseline,'candidate':candidate,'samples':raw,
                'baseline_median_ms':baseline['duration_ms_median'],'candidate_median_ms':candidate['duration_ms_median'],
                'speedup':baseline['duration_ms_median']/candidate['duration_ms_median'],
                'acceptance_rate':accepted/proposed if proposed else None,'proposed_draft_tokens':proposed,'accepted_draft_tokens':accepted})
            emit('correctness',f"{prompt['id']} · 所有重复 token 完全一致 · 接受 {accepted}/{proposed}")
    finally:model._get_candidate_generator=original_get
    emit('evidence','保存全部生成 token、分块时间戳、接受轨迹、峰值显存与配置')
    return {'scope':'measured-gpu','benchmark_type':'llm-prompt-lookup','environment':env,'correctness':True,
            'asset':{k:v for k,v in asset.items() if k not in ['error','source_checks']},'parameter_count':parameters,
            'profile':profile,'prompt_suite_sha256':hashlib.sha256(json.dumps(prompts,ensure_ascii=False,sort_keys=True).encode()).hexdigest(),
            'baseline':'Transformers greedy autoregressive decoding, KV cache enabled',
            'candidate':'Same model / same KV cache / Transformers Prompt Lookup assisted decoding',
            'timing':'Synchronized local host wall time including generation orchestration and CPU streamer delivery; no HTTP queue/network; load/tokenization/warmup excluded. TPOT uses chunk delivery timestamps; assisted tokens may arrive in bursts.',
            'cases':cases,'speedup':statistics.geometric_mean(c['speedup'] for c in cases),
            'groups':{group:{'cases':[c['case_id'] for c in cases if (c['category']=='copy-friendly')==is_copy],
                'geometric_mean_speedup':statistics.geometric_mean(c['speedup'] for c in cases if (c['category']=='copy-friendly')==is_copy)}
                for group,is_copy in [('copy_friendly',True),('non_copy',False)]
                if any((c['category']=='copy-friendly')==is_copy for c in cases)},
            'reviewed':False,'evidence_status':'recorded',
            'conclusion':'真实模型本机单请求对照；逐 token 一致。复制类输入单独标注，结果不代表服务并发吞吐、通用任务收益或 vLLM-MetaX 性能。'}
