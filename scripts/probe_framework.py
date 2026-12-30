#!/usr/bin/env python3
"""Read-only vLLM-MetaX readiness probe; preserve current vendor PyTorch stack."""
import base64
import importlib.metadata
import json
from pathlib import Path
import shutil
import sys
from urllib.request import Request,urlopen
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from harness.store import now

ROOT=Path(__file__).resolve().parents[1]
output=ROOT/'runtime/framework-preflight.json'
report={'captured_at':now(),'framework':'vLLM-MetaX','status':'blocked','checks':{},'blockers':[],
        'scope':'read-only prerequisite inspection; no engine installed or served',
        'next_action':'Provision a version-matched MetaX C500 vendor image on a Docker-capable worker; mount the verified model asset and rerun readiness.'}
for name in ['vllm','vllm-metax','torch','transformers']:
    try:report['checks'][name]=importlib.metadata.version(name)
    except importlib.metadata.PackageNotFoundError:report['checks'][name]=None
for name in ['docker','podman']:
    report['checks'][name]=shutil.which(name)
for name in ['vllm','vllm-metax']:
    if report['checks'][name] is None:report['blockers'].append(name+' is not installed')
if not report['checks']['docker']:
    report['blockers'].append('Docker executable is unavailable; current upstream deployment guide requires vendor Docker images')
try:
    base='https://api.github.com/repos/MetaX-MACA/vLLM-metax'
    def get(url):
        with urlopen(Request(url,headers={'User-Agent':'MXPilot-framework-probe/0.2'}),timeout=20) as r:return json.loads(r.read(1_500_000))
    commit=get(base+'/commits/master')['sha']
    readme=get(base+'/readme?ref='+commit)
    body=base64.b64decode(readme['content']).decode()
    statements=[line.strip() for line in body.splitlines() if any(key in line for key in ['Docker support','same version as vllm-metax','supports deployment only','Python >='])]
    report['upstream']={'repository':'https://github.com/MetaX-MACA/vLLM-metax','commit':commit,'readme_blob':readme['sha'],
                        'url':f'https://github.com/MetaX-MACA/vLLM-metax/blob/{commit}/README.md',
                        'requirements':statements,'observed_at':now()}
except Exception as e:
    report['source_error']=type(e).__name__+': '+str(e)[:250]
    report['blockers'].append('Could not revalidate current upstream requirements')
if not report['blockers']:
    report['status']='prerequisites_present_unvalidated'
    report['next_action']='Run an isolated engine import, device initialization and single-model serving smoke test.'
output.write_text(json.dumps(report,ensure_ascii=False,indent=2))
print(json.dumps(report,ensure_ascii=False,indent=2))
