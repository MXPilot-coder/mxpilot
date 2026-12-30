from judge import *
from copy import deepcopy
import torch.nn.functional as F
def run(seed):
 from models.ops.modules import ms_deform_attn as mod
 assert mod.MSDA is None
 B,Q,D,H,P=2,13,32,4,4
 shapes=[(7,11),(4,5),(3,2)]
 L=len(shapes)
 sizes=[h*w for h,w in shapes]
 starts=[0,sizes[0],sum(sizes[:2])]
 shape=torch.tensor(shapes)
 dt=torch.float64
 net=mod.MSDeformAttn(D,L,H,P).double().eval()
 with torch.no_grad():
  net.sampling_offsets.weight.normal_(std=.035)
  net.attention_weights.weight.normal_(std=.07)
 model=deepcopy(net).cuda()
 assert weights(net)==weights(model)
 mask=(torch.arange(sum(sizes))[None,:]+torch.tensor([[0],[1]]))%9==0
 q0=torch.randn(B,Q,D,dtype=dt);v0=torch.randn(B,sum(sizes),D,dtype=dt)
 def oracle(q,x,r):
  val=net.value_proj(x).masked_fill(mask[...,None],0).view(B,-1,H,D//H)
  offsets=net.sampling_offsets(q).reshape(B,Q,H,L,P,2)
  probs=net.attention_weights(q).reshape(B,Q,H,-1).softmax(-1).view(B,Q,H,L,P)
  acc=0
  for l,(height,width) in enumerate(shapes):
   wh=x.new_tensor([width,height])
   pos=r[:,:,None,l,None,:2]*wh-.5
   d=offsets[:,:,:,l]
   if r.size(-1)==4:d=d*r[:,:,None,l,None,2:]*wh/(2*P)
   xy=pos+d
   assert ((xy<0)|(xy>wh-1)).any()
   # Tensor product of two triangular bases, over every pixel of each level.
   gx=torch.arange(width,dtype=dt)
   gy=torch.arange(height,dtype=dt)
   wx=(1-(xy[...,0,None]-gx).abs()).clamp(min=0)
   wy=(1-(xy[...,1,None]-gy).abs()).clamp(min=0)
   tile=val[:,starts[l]:starts[l]+sizes[l]].reshape(B,height,width,H,D//H)
   acc=acc+torch.einsum('bqhpw,bqhpy,bywhc,bqhp->bqhc',wx,wy,tile,probs[:,:,:,l])
  return net.output_proj(acc.flatten(2))
 def params(net):return [m.weight for m in (net.sampling_offsets,net.attention_weights,net.value_proj,net.output_proj)]
 def compute(q,x,r):
  return model(q,r,x,shape.cuda(),torch.tensor(starts,device='cuda'),mask.cuda())
 for dim in (2,4):
  r0=torch.rand(B,Q,L,dim,dtype=dt)*.96+.02
  r0[:,0,:,:2]=.002
  a=[t.clone().requires_grad_()for t in (q0,v0,r0)]
  gpu=[t.cuda().requires_grad_()for t in (q0,v0,r0)]
  expected=oracle(*a)
  coeff=torch.randn_like(expected)
  refs=torch.autograd.grad(expected,a+params(net),coeff)
  sample=F.grid_sample
  traces=[]
  def record(*args,**kw):
   out=sample(*args,**kw)
   assert args[0].is_cuda and args[1].is_cuda and out.is_cuda
   traces.append(list(args[0].shape[-2:]));return out
  F.grid_sample=record
  try:result=compute(*gpu)
  finally:F.grid_sample=sample
  event('multiscale',dim=dim,grid=traces,src=local(mod),weights=weights(net),inputs=[digest(t)for t in a])
  assert traces==[list(t)for t in shapes]
  gg=torch.autograd.grad(result,gpu+params(model),coeff.cuda())
  for key,actual,ref in zip(['output','query','value','reference','offset-W','attention-W','value-W','out-W'],[result,*gg],[expected,*refs]):
   assert actual.dtype==dt and ref.norm()>1e-9
   check(key,actual,ref)
  assert not gg[1].cpu()[mask].count_nonzero()
  damaged=v0.clone();damaged[mask]=1000.
  check('masked-input',compute(gpu[0],damaged.cuda(),gpu[2]),expected)
  reject('shifted reference',lambda:check(None,compute(gpu[0],gpu[1],gpu[2]+.08),expected),ValueError,'over')
  controls(result,expected)
 reject('CPU branch',lambda:net(q0,r0,v0,shape,torch.tensor(starts),mask),RuntimeError,'requires GPU')
 reject('bad coordinates',lambda:compute(gpu[0],gpu[1],gpu[2][...,:3]),ValueError,'Last dim')

