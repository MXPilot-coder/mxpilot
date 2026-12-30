from judge import *
import importlib.util
def public():
 from longformer import Longformer
 event('public',loaded=Longformer.__name__)
def run(seed):
 loc=root/'longformer/diagonaled_mm_tvm.py'
 spec=importlib.util.spec_from_file_location('independent_diagonal',loc)
 m=importlib.util.module_from_spec(spec);sys.modules[spec.name]=m;spec.loader.exec_module(m)
 op=m.DiagonaledMM.apply
 original=m._metax_diagonaled_mm
 trace=[]
 def observed(*args,**kw):
  result=original(*args,**kw)
  assert all(t.device.type=='cuda' for t in args[:3]) and result.is_cuda
  trace.append((args[6],args[7],int(result.shape[1])))
  return result
 m._metax_diagonaled_mm=observed
 for causal,N in [(False,263),(True,517)]:
  width=5
  dilation=[1,2,3]
  dt=torch.float64
  offsets=list(range(-width,1 if causal else width+1))
  dil=torch.tensor(dilation,device='cuda',dtype=torch.int32)
  for pv in [False,True]:
   u=torch.randn(2,N,3,len(offsets) if pv else 8,dtype=dt)
   v=torch.randn(2,N,3,8,dtype=dt)
   padding=2
   def oracle(x,y,ds):
    # Direct index spans with left and right padding, no clamped gather.
    heads=[]
    for h,rate in enumerate(ds):
     slots=[]
     for col,step in enumerate(offsets):
      delta=step*rate
      start=max(0,-delta);end=N-max(0,delta)
      matching=y[:,start+delta:end+delta,h]
      prod=(matching*x[:,start:end,h,col:col+1] if pv else (matching*x[:,start:end,h]).sum(-1,keepdim=True))
      slots.append(torch.nn.functional.pad(prod,(0,0,start,N-end),value=padding if pv else 8*padding))
     heads.append(sum(slots) if pv else torch.cat(slots,dim=2))
    return torch.stack(heads,dim=2)
   a=u.clone().requires_grad_();b=v.clone().requires_grad_()
   target=oracle(a,b,dilation)
   coeff=torch.randn_like(target)
   refs=torch.autograd.grad(target,(a,b),coeff)
   raw_x=u.cuda();raw_y=v.cuda()
   event('layout',shape=list(u.shape),cpu=list(u.stride()),gpu=list(raw_x.stride()),contiguous=raw_x.is_contiguous(),channels_last=raw_x.is_contiguous(memory_format=torch.channels_last),y=list(raw_y.stride()))
   assert torch.equal(raw_x.cpu(),u) and torch.equal(raw_y.cpu(),v)
   if not raw_x.is_contiguous():
    reject('noncontiguous upstream',lambda:op(raw_x,raw_y,width,dil,pv,padding,causal),AssertionError,'')
   x=raw_x.contiguous().requires_grad_();y=raw_y.contiguous().requires_grad_()
   assert x.is_contiguous() and y.is_contiguous()
   assert torch.equal(x.cpu(),u) and torch.equal(y.cpu(),v)
   event('prepared',x=list(x.stride()),y=list(y.stride()),same_values=True)
   trace.clear()
   actual=op(x,y,width,dil,pv,padding,causal)
   grads=torch.autograd.grad(actual,(x,y),coeff.cuda())
   event('diagonal',src=local(m),causal=causal,pv=pv,trace=trace,inputs=[digest(u),digest(v),digest(coeff)])
   assert len(trace)==3 and trace[-1][1] and all(it[-1]==N for it in trace)
   for k,o,r in zip(('forward','left-grad','right-grad'),(actual,*grads),(target,*refs)):
    assert o.dtype==dt and r.norm()>0
    check(k,o,r)
   reject('wrong dilation',lambda:check(None,actual,oracle(u,v,[1,1,1])),ValueError,'over')
   controls(grads[1],refs[1])
 z=torch.ones(1,15,3,8,device='cuda')
 reject('short sequence',lambda:op(z,z,5,1,False,0,False),AssertionError,'avoid splitting errors')
 reject('mismatched heads',lambda:op(y,y,5,dil[:2],False,0,False),AssertionError,'')

