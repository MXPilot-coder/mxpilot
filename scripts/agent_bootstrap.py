#!/usr/bin/env python3
"""Prepare only missing CLIs, check local credentials, and report knowledge provenance."""
import argparse
import json
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from harness.toolchain import Toolchain
from harness.knowledge import Knowledge

root=Path(__file__).resolve().parents[1]
p=argparse.ArgumentParser();p.add_argument('--runtime',type=Path,default=root/'runtime');p.add_argument('--install-missing',action='store_true');p.add_argument('--sync-macawiki',action='store_true');args=p.parse_args()
tools=Toolchain(args.runtime)
report={'tools':{},'installation':[]}
if args.install_missing:
    for provider in ['codex','claude']:
        try:report['installation'].append(tools.install(provider))
        except Exception as exc:report['installation'].append({'provider':provider,'status':'failed','error':str(exc)[:300]})
knowledge=Knowledge(root)
if args.sync_macawiki:knowledge.sync()
report['tools']=tools.inspect();snapshot=knowledge.snapshot() or {}
report['knowledge']={k:snapshot.get(k) for k in ['commit','file_count','complete']}
report['auth_instructions']={'codex':'Use existing codex login or OPENAI_API_KEY / provider env key on host.',
    'claude':'Use ANTHROPIC_API_KEY or an explicitly configured compatible ANTHROPIC_AUTH_TOKEN/BASE_URL on host. Existing settings credentials are imported into process environment only. This adapter does not auto-import OAuth sessions.'}
report['configuration']='Private per-task provider settings; global configs and themes are preserved. Requested model gpt-6.1, no fallback.'
print(json.dumps(report,ensure_ascii=False,indent=2))
