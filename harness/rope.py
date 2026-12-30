"""MetaX Triton split-half RoPE adapter. Precomputed FP32 cos/sin, contiguous FP16 Q."""
import hashlib
import statistics
import time
from pathlib import Path


def validate_rope_config(config):
    config={'block':256,'num_warps':4} if config is None else config
    if not isinstance(config,dict) or set(config)!={'block','num_warps'}:
        raise ValueError('RoPE config requires block and num_warps')
    for key,values in [('block',[128,256,512]),('num_warps',[2,4,8])]:
        if type(config[key]) is not int or config[key] not in values:raise ValueError('Invalid RoPE '+key)
    return config


def reference(q,cos,sin):
    import torch
    half=q.shape[-1]//2;x=q.float();c=cos.unsqueeze(2);s=sin.unsqueeze(2)
    return torch.cat((x[...,:half]*c-x[...,half:]*s,x[...,half:]*c+x[...,:half]*s),dim=-1).to(q.dtype)


def make_kernel():
    global triton, tl
    import triton
    import triton.language as tl
    @triton.jit
    def kernel(Q,C,S,Y,PAIRS:tl.constexpr,H:tl.constexpr,D:tl.constexpr,BLOCK:tl.constexpr):
        i=tl.program_id(0)*BLOCK+tl.arange(0,BLOCK);valid=i<PAIRS
        half=D//2;row=i//half;column=i%half;position=row//H
        first=tl.load(Q+row*D+column,valid,other=0).to(tl.float32)
        second=tl.load(Q+row*D+column+half,valid,other=0).to(tl.float32)
        cosine=tl.load(C+position*half+column,valid,other=0)
        sine=tl.load(S+position*half+column,valid,other=0)
        tl.store(Y+row*D+column,first*cosine-second*sine,valid)
        tl.store(Y+row*D+column+half,second*cosine+first*sine,valid)
    return kernel


def benchmark(config,emit):
    import torch
    import triton
    try:from .evaluate import environment
    except ImportError:from evaluate import environment
    config=validate_rope_config(config);env=environment()
    if not env['is_metax']:raise RuntimeError('METAX_UNAVAILABLE: RoPE requires a MetaX GPU')
    kernel=make_kernel()
    def candidate(q,c,s):
        if q.dtype!=torch.float16 or q.ndim!=4 or q.shape[-1]%2 or not q.is_contiguous():
            raise ValueError('RoPE requires contiguous [B,S,H,D] FP16 with even D')
        y=torch.empty_like(q);pairs=q.numel()//2
        kernel[(triton.cdiv(pairs,config['block']),)](q,c,s,y,pairs,q.shape[2],q.shape[3],config['block'],num_warps=config['num_warps'],enable_fp_fusion=False)
        return y
    def inputs(shape,seed,offset=0,zero=False):
        torch.manual_seed(seed);b,s,h,d=shape
        q=torch.randn(shape,device='cuda',dtype=torch.float16)
        if zero:q.zero_()
        inv=1.0/(10000**(torch.arange(0,d,2,device='cuda',dtype=torch.float32)/d))
        positions=torch.arange(b*s,device='cuda',dtype=torch.float32).reshape(b,s,1)+offset
        angle=positions*inv;return q,angle.cos().contiguous(),angle.sin().contiguous()
    checks=[]
    for shape in [(1,1,1,2),(2,3,3,66),(1,17,5,128)]:
        for offset in [0,65536]:
            for seed in [7,41]:
                q,c,s=inputs(shape,seed,offset,zero=seed==41)
                expected=reference(q,c,s);actual=candidate(q,c,s);torch.cuda.synchronize()
                error=float((expected.float()-actual.float()).abs().max())
                correct=bool(torch.allclose(expected,actual,atol=.003,rtol=.003))
                checks.append({'shape':list(shape),'seed':seed,'position_offset':offset,'zero':seed==41,'correctness':correct,'max_abs_error':error})
                if not correct:raise RuntimeError('CORRECTNESS_FAILED: RoPE boundary '+str(checks[-1]))
    emit('correctness','RoPE 12 组边界回归通过：多 batch、非整块尺寸、零值与大 position')
    cases=[]
    for shape in [(1,32,8,64),(1,128,16,128),(1,256,16,128)]:
        q,c,s=inputs(shape,42);expected=reference(q,c,s);actual=candidate(q,c,s)
        correct=bool(torch.allclose(expected,actual,atol=.003,rtol=.003))
        if not correct:raise RuntimeError('CORRECTNESS_FAILED: RoPE timing shape')
        baseline=lambda:reference(q,c,s);fn=lambda:candidate(q,c,s)
        for _ in range(10):baseline();fn()
        torch.cuda.synchronize();samples={'baseline_ms':[],'candidate_ms':[]}
        for i in range(30):
            for name,f in ([('baseline_ms',baseline),('candidate_ms',fn)] if i%2==0 else [('candidate_ms',fn),('baseline_ms',baseline)]):
                torch.cuda.synchronize();start=time.perf_counter_ns();value=f();torch.cuda.synchronize()
                samples[name].append((time.perf_counter_ns()-start)/1e6);del value
        b=statistics.median(samples['baseline_ms']);r=statistics.median(samples['candidate_ms'])
        cases.append({'case_id':'rope-'+'x'.join(map(str,shape)),'shape':list(shape),'dtype':'float16','correctness':correct,
                      'seed':42,'atol':.003,'rtol':.003,'max_abs_error':float((expected.float()-actual.float()).abs().max()),
                      'baseline_median_ms':b,'candidate_median_ms':r,'speedup':b/r,'warmup':10,'iterations':30,**samples})
        emit('timing',f'RoPE {shape} · {b/r:.3f}× relative to FP32 PyTorch expression')
    return {'scope':'measured-gpu','benchmark_type':'rope','environment':env,'correctness':True,'boundary_checks':checks,'cases':cases,
            'baseline':'PyTorch split-half RoPE FP32 expression with FP16 cast','candidate':'MetaX Triton fused split-half RoPE',
            'port':{'adapter':'rope-v1','config':config,'source_sha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                    'contract':'contiguous [B,S,H,D] FP16 Q, even D; FP32 precomputed cos/sin [B,S,D/2]; full split-half rotation; no in-place; sin/cos generation excluded on both sides'},
            'speedup':statistics.geometric_mean(c['speedup'] for c in cases),'reviewed':False,'evidence_status':'recorded',
            'timing':'synchronized host wall time; allocations included; precomputed cos/sin; 30 alternating A/B samples',
            'conclusion':'RoPE 算子本机编译、正确性和计时通过；结果仅相对本轮 PyTorch 表达式，不代表已接入模型或优于框架最优融合实现。'}
