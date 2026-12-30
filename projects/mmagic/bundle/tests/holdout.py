from judge import *
from copy import deepcopy
import numpy as np
from PIL import Image
from importlib.util import find_spec
import torch.nn.functional as F
def run(seed):
 from mmagic.models import BasicVSRNet
 from mmagic.registry import MODELS
 import mmagic.models.editors.basicvsr.basicvsr_net as module
 assert MODELS.get('BasicVSRNet') is BasicVSRNet and find_spec('mmcv._ext') is None
 files=sorted((root/'tests/data/frames/sequence/gt/sequence_2').glob('*.png'))
 a=torch.from_numpy(np.stack([np.asarray(Image.open(f).convert('RGB')) for f in files])).permute(0,3,1,2).float().contiguous()[None]/255.
 assert a.shape==(1,3,3,64,112) and not torch.equal(a[:,0],a[:,-1])
 cpu=BasicVSRNet(mid_channels=8,num_blocks=1,spynet_pretrained=None).eval()
 gpu=deepcopy(cpu).cuda()
 assert weights(cpu)==weights(gpu)
 event('fixture',source=local(module),hashes=[hashlib.sha256(f.read_bytes()).hexdigest()for f in files],weights=weights(cpu))
 model=cpu.double()
 b=a[:,[0,2],:,:,:81]
 b=torch.cat((b,b.flip(1)),1)
 flag=torch.backends.cudnn
 orig=flag.allow_tf32
 def explode(m,inputs):
  assert inputs[0].is_cuda and not flag.allow_tf32
  raise RuntimeError('probe-induced SPyNet failure')
 try:
  with torch.inference_mode():
   flag.allow_tf32=True
   hook=gpu.spynet.register_forward_pre_hook(explode)
   try:reject('inner failure',lambda:gpu(lrs=a.cuda()),RuntimeError,'probe-induced SPyNet failure')
   finally:hook.remove()
   assert flag.allow_tf32
   for clip,mirror,previous in [(a,False,True),(b,True,False)]:
    flag.allow_tf32=previous
    ref=model(clip.double())
    seen={}
    def observe(k):
     def inner(m,args,out):
      assert all(x.is_cuda and x.dtype==torch.float32 for x in args) and out.is_cuda and out.dtype==torch.float32
      assert not flag.allow_tf32
      seen[k]=seen.get(k,0)+1
     return inner
    t=clip.shape[1]
    names=['spynet','forward_resblocks','backward_resblocks','upsample1','upsample2','conv_last']
    hooks=[getattr(gpu,k).register_forward_hook(observe(k)) for k in names]
    try:out=gpu(lrs=clip.cuda())
    finally:
     for h in hooks:h.remove()
    assert gpu.is_mirror_extended==mirror and flag.allow_tf32==previous
    assert seen=={k:((1 if mirror else 2) if k=='spynet' else t)for k in names}
    assert out.shape==(*clip.shape[:3],clip.shape[-2]*4,clip.shape[-1]*4)
    event('flow',path=seen,mirror=mirror,initial=previous,restored=flag.allow_tf32,input=digest(clip))
    check('clip',out,ref)
    baseline=F.interpolate(clip.flatten(0,1),scale_factor=4.,mode='bilinear',align_corners=False).reshape(out.shape)
    reject('interpolation only',lambda:check(None,out,baseline),ValueError,'over')
    controls(out,ref)
  flag.allow_tf32=True
  def verify_preserved(m,args):
   if not flag.allow_tf32:raise AssertionError('grad mode changed')
   raise RuntimeError('observed unaltered gradient path')
  h=gpu.spynet.register_forward_pre_hook(verify_preserved)
  try:reject('gradient path unchanged',lambda:gpu(a.cuda()),RuntimeError,'observed unaltered gradient path')
  finally:h.remove()
 finally:flag.allow_tf32=orig

