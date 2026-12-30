from judge import *
import math,copy
import torch.nn.functional as F
@torch.no_grad()
def run(seed):
 from transformers import LlamaConfig,LlamaForCausalLM
 from duo_attn.patch import llama as impl
 from duo_attn.patch.static_kv_cache import DuoAttentionStaticKVCache
 import flashinfer,flash_attn
 depth=2;kv=4;heads=8;dim=16;hidden=heads*dim
 cfg=LlamaConfig(vocab_size=137,hidden_size=hidden,intermediate_size=176,num_hidden_layers=depth,
  num_attention_heads=heads,num_key_value_heads=kv,rms_norm_eps=1.e-6,rope_theta=10000.,
  max_position_embeddings=256,attention_dropout=0.0,tie_word_embeddings=False)
 seq=(7,3,1,6,1,1,1)
 sink=2;recent=3;total=sum(seq)
 flags=[[0,1,0,1],[1,0,1,1]]
 # Generate a smaller, different Llama independently of the development fixture.
 model=LlamaForCausalLM(cfg).float().eval()
 base=copy.deepcopy(model).double()
 x=torch.randint(1,137,(2,total))
 event('llama',src=local(impl),flashinfer=flashinfer.__file__,flash_attn=flash_attn.__file__,weights=weights(model),prompt=digest(x),chunks=seq)
 model.cuda()
 impl.enable_llama_duo_attention_static_kv_cache_eval(model,copy.deepcopy(flags))
 cache=DuoAttentionStaticKVCache(model,flags,2,total,sink,recent)
 saved=[None]*depth
 def norm(x,n):return x*torch.rsqrt(x.square().mean(-1,keepdim=True)+n.variance_epsilon)*n.weight
 def rot(y,pos):
  half=y.shape[-1]//2
  angles=pos.double()[:,None]/(10000.0**(torch.arange(half,dtype=torch.float64)/half))
  a,b=y.chunk(2,dim=-1)
  z=torch.complex(a,b)*torch.polar(torch.ones_like(angles),angles)[None,:,None,:]
  return torch.cat((z.real,z.imag),-1)
 traces=[];layers=[]
 sdpa=F.scaled_dot_product_attention
 def observe(q,k,v,*args,**kwargs):
  result=sdpa(q,k,v,*args,**kwargs)
  assert q.is_cuda and k.is_cuda and v.is_cuda and result.is_cuda
  traces.append([q.size(2),k.size(2),q.size(1)])
  return result
 hooks=[l.self_attn.register_forward_hook(lambda m,a,out:layers.append(out[0].detach().clone()))for l in model.model.layers]
 F.scaled_dot_product_attention=observe
 offset=0
 try:
  for step,n in enumerate(seq):
   end=offset+n
   ids=x[:,offset:end]
   if step>=4:ids=pred
   layers.clear();traces.clear()
   out=model(input_ids=ids.cuda(),past_key_values=cache,use_cache=True,return_dict=True)
   assert out.past_key_values is cache and cache.kv_seq_len==end and cache.streaming_kv_seq_len==min(end,sink+recent)
   z=base.model.embed_tokens(ids)
   wanted=[]
   for index,layer in enumerate(base.model.layers):
    att=layer.self_attn
    h=norm(z,layer.input_layernorm);pos=torch.arange(offset,end)
    q=rot(att.q_proj(h).reshape(2,n,heads,dim),pos)
    k=rot(att.k_proj(h).reshape(2,n,kv,dim),pos)
    v=att.v_proj(h).reshape(2,n,kv,dim)
    if offset:
     a,b=saved[index];k=torch.cat([a,k],1);v=torch.cat([b,v],1)
    saved[index]=(k,v)
    full=torch.tensor(flags[index],dtype=torch.bool)
    past=min(sink+recent,offset)
    nf=sum(flags[index])*2
    wanted+=([[n,end,nf],[n,past+n,heads-nf]] if offset else [[n,n,heads]])
    output=[]
    for hh in range(heads):
     head=hh//2;rows=[]
     for row in range(n):
      available=list(range(offset+row+1))
      if not full[head]:
       available=[i for i in available if i<sink or i>=offset-recent]
      key=k[:,available,head]
      value=v[:,available,head]
      probs=torch.softmax((key*q[:,row:row+1,hh]).sum(2)/math.sqrt(dim),dim=1)
      rows.append((value*probs[...,None]).sum(1))
     output.append(torch.stack(rows,1))
    delta=att.o_proj(torch.cat(output,-1))
    check(f'attn-{step}-{index}',layers[index],delta)
    z=z+delta
    ff=norm(z,layer.post_attention_layernorm)
    z=z+layer.mlp.down_proj(F.silu(layer.mlp.gate_proj(ff))*layer.mlp.up_proj(ff))
    keep=[i for i in range(end) if i<sink or i>=end-recent]
    refs=(k[:,:,full],v[:,:,full],k[:,keep][:,:,~full],v[:,keep][:,:,~full])
    for key,got,ref in zip(('fk','fv','sk','sv'),cache.get(index),refs):
     assert got.dtype==torch.float32
     check(f'{key}-{step}-{index}',got,ref)
   event('dispatch',step=step,observed=traces,required=wanted)
   assert traces==wanted
   logits=base.lm_head(norm(z[:,-1],base.model.norm))
   check('logits',out.logits[:,-1],logits)
   pred=logits.argmax(-1,keepdim=True)
   check('token',out.logits[:,-1].argmax(-1,keepdim=True),pred,True)
   if step==1:controls(out.logits[:,-1],logits)
   offset=end
 finally:
  F.scaled_dot_product_attention=sdpa
  for hook in hooks:hook.remove()
 snap=[[digest(t)for t in cache.get(i)] for i in range(depth)]
 reject('cache overflow',lambda:model(input_ids=pred.cuda(),past_key_values=cache,use_cache=True),ValueError,'max size')
 assert cache.kv_seq_len==total and snap==[[digest(t)for t in cache.get(i)] for i in range(depth)]
 cache.clear()
 assert cache.kv_seq_len==cache.streaming_kv_seq_len==0
 model.model.layers[0].self_attn.config.rope_scaling={'factor':2.0}
 reject('scaled rotary',lambda:model(input_ids=pred.cuda(),past_key_values=cache,use_cache=True),NotImplementedError,'default RoPE')
 assert cache.kv_seq_len==0
 # Wrong left-aligned mask on a short query against a longer history.
 q=torch.randn(2,3,4,16);k=torch.randn(2,8,2,16);v=torch.randn_like(k)
 y=impl._metax_causal(q.cuda(),k.cuda(),v.cuda())
 a=k.repeat_interleave(2,2).transpose(1,2);b=v.repeat_interleave(2,2).transpose(1,2)
 scores=q.transpose(1,2)@a.transpose(-1,-2)/4
 def ans(delta):
  return (scores.masked_fill(torch.ones(3,8,dtype=torch.bool).triu(delta+1),-torch.inf).softmax(-1)@b).transpose(1,2)
 check('right alignment',y,ans(5))
 reject('left alignment',lambda:check(None,y,ans(0)),ValueError,'over')

