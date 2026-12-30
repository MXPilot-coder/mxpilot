"""Independent, fail-closed tensor checks for one disposable child process."""
from pathlib import Path
import sys,os,json,hashlib,importlib.metadata as meta,random
import torch
root=Path('src').resolve()
sys.path.insert(0,str(root))
def event(name,**details):
 print("EVIDENCE "+json.dumps(dict(event=name,**details),ensure_ascii=False,allow_nan=False),flush=True)
def digest(x):
 x=x.detach().contiguous().cpu()
 return hashlib.sha256(x.numpy().tobytes()).hexdigest()
def local(mod):
 assert Path(mod.__file__).resolve().is_relative_to(root)
 return str(Path(mod.__file__).resolve().relative_to(root))
def check(name,out,ref,exact=False,device='cuda:0'):
 if str(out.device)!=device or not ref.device.type=='cpu':raise ValueError('device')
 if out.shape!=ref.shape or out.numel()==0:raise ValueError('shape')
 torch.cuda.synchronize()
 v=out.detach().cpu().double()
 target=ref.detach().double()
 if not torch.isfinite(v).all() or not torch.isfinite(target).all():raise ValueError('nonfinite')
 err=(v-target).abs()
 lim=0. if exact else (1e-4+1e-3*target.abs())
 bad=int((err>lim).sum())
 if name:
  event("compare",field=name,count=v.numel(),shape=list(v.shape),dtype=str(out.dtype),device=str(out.device),over=bad,maximum=float(err.max()),reference=digest(ref),actual=digest(out),exact=exact)
 if bad:raise ValueError('over')
def reject(label,fn,exception,match):
 try:fn()
 except exception as e:
  assert match.lower() in str(e).lower(),repr(e)
  event('rejected',label=label,detail=str(e)[:180]);return
 raise AssertionError('negative not detected: '+label)
def controls(got,ref):
 reject('cpu-substitution',lambda:check(None,got.cpu(),ref),ValueError,'device')
 reject('damaged-shape',lambda:check(None,got.flatten()[:-1],ref),ValueError,'shape')
 x=got.detach().double().contiguous().clone()
 x.view(-1)[0]+=1+float(abs(ref.reshape(-1)[0]))
 reject('one-bad-value',lambda:check(None,x,ref),ValueError,'over')
 x.view(-1)[0]=float('nan')
 reject('nan',lambda:check(None,x,ref),ValueError,'nonfinite')
def weights(m):
 h=hashlib.sha256()
 for n,v in sorted(m.state_dict().items()):
  h.update(n.encode());h.update(digest(v).encode())
 return h.hexdigest()
def execute():
 assert __debug__ and os.getuid()!=0 and torch.cuda.device_count()==1
 assert sys.prefix==os.environ['MXP_VENV'] and sys.prefix!=sys.base_prefix
 name=torch.cuda.get_device_name()
 assert 'C550' in name and torch.version.maca=='3.10.2.6'
 pkg={}
 for k in ('torch','torchvision','transformers','flashinfer-python','flash-attn','mmengine','mmcv-lite','mmcv','numpy','pillow'):
  try:pkg[k]=meta.version(k)
  except meta.PackageNotFoundError:pass
 seed=int(os.environ['PROBE_SEED'])
 random.seed(seed);torch.manual_seed(seed)
 event('start',uid=os.getuid(),pid=os.getpid(),device=name,python=sys.version,env=sys.prefix,framework=torch.__version__,maca=torch.version.maca,seed=seed,packages=pkg)
 import runpy
 policy=Path("mode").read_text()
 if policy=='holdout':
  runpy.run_path('holdout.py')['run'](seed)
 elif policy=='public':
  runpy.run_path('holdout.py')['public']()
 else:
  frozen=runpy.run_path('regression.py')
  ref=frozen['reference'](seed)
  got=frozen['candidate'](seed)
  check('regression',got,ref)
  controls(got,ref)
  if Path('project').read_text()=='duo-attention':
   # The packed sequence ends in one predicted token. Independent test verifies every token.
   check('final-token',got[-1:],ref[-1:],True)
 torch.cuda.synchronize()
 mods=sorted({local(m) for m in list(sys.modules.values()) if getattr(m,'__file__',None) and Path(m.__file__).resolve().is_relative_to(root)})
 assert mods
 event('end',modules=mods,peak=torch.cuda.max_memory_allocated())
 print('INDEPENDENT_OK',flush=True)
if __name__=='__main__':
 sys.modules['judge']=sys.modules[__name__]
 execute()

