"""Codex/Claude noninteractive adapters. Return structured changes; no candidate execution."""
import json
import os
import re
from pathlib import Path
import selectors
import signal
import subprocess
import time

from .toolchain import Toolchain,codex_config


def commands(provider,binary,folder,schema):
    if provider=='codex':
        return [binary,'-a','never','exec','--skip-git-repo-check','--ephemeral','--ignore-rules','--json',
                '-s','read-only','-m','gpt-6.1','-c','features.shell_tool=false','-c','features.unified_exec=false',
                '-c','features.multi_agent=false','-c','features.code_mode=false','-c','features.apps=false',
                '-c','features.plugins=false','-c','features.hooks=false','-C',str(folder),'--output-schema',str(folder/'schema.json'),
                '-o',str(folder/'final.json'),'-']
    if provider=='claude':
        return [binary,'--print','--restricted','--safe-mode','--setting-sources','','--settings','{}',
                '--tools','','--strict-mcp-config','--mcp-config','{"mcpServers":{}}',
                '--permission-mode','dontAsk','--permission-prompts','none','--no-session-persistence',
                '--output-format','stream-json','--verbose','--model','gpt-6.1',
                '--json-schema',json.dumps(schema,separators=(',',':'))]
    raise ValueError('Unknown provider')


class AgentExecutor:
    def __init__(self,runtime):self.toolchain=Toolchain(runtime)

    def invoke(self,provider,prompt,schema,folder,timeout=120,cancel=lambda:False,event=lambda *args:None):
        folder=Path(folder).resolve();folder.mkdir(parents=True,exist_ok=True)
        binary=self.toolchain.executable(provider)
        if not binary:raise RuntimeError('TOOL_MISSING: '+provider)
        if self.toolchain.auth_status(provider)!='configured':raise RuntimeError('AUTH_MISSING: '+provider)
        env=self.toolchain.prepare(provider,folder)
        secrets=[v for k,v in env.items() if any(t in k for t in ['KEY','TOKEN']) and len(v)>8]
        # Also redact copied Codex auth values, never exported with job artifacts.
        auth=self.toolchain.session_directory(provider,folder)/'auth.json'
        def secret_strings(obj):
            if isinstance(obj,dict):
                for v in obj.values():secret_strings(v)
            elif isinstance(obj,(list,tuple)):
                for v in obj:secret_strings(v)
            elif isinstance(obj,str) and len(obj)>8:secrets.append(obj)
        if auth.exists():
            secret_strings(json.loads(auth.read_text()))
        if provider=='codex':
            config=codex_config(self.toolchain.session_directory(provider,folder))
            for settings in config.get('model_providers',{}).values():
                secret_strings(settings.get('experimental_bearer_token'))
                secret_strings(env.get(settings.get('env_key','')))
        def clean(text):
            for value in secrets:text=text.replace(value,'[redacted]')
            text=re.sub(r'sk-[A-Za-z0-9_\-]{8,}','[redacted]',text)
            text=re.sub(r'(?i)(authorization\s*[:=]\s*(?:bearer\s+)?)[^\s,]+',r'\1[redacted]',text)
            text=re.sub(r'https?://[^\s"<>]+/v1/(?:responses|messages|chat/completions)[^\s"<>]*','[configured model gateway]',text)
            return text
        (folder/'schema.json').write_text(json.dumps(schema,indent=2))
        (folder/'prompt.txt').write_text(prompt)
        cmd=commands(provider,binary,folder,schema)
        (folder/'invocation.json').write_text(json.dumps({'provider':provider,'requested_model':'gpt-6.1','argv':cmd,
            'tool_access':'disabled; structured response only','timeout_seconds':timeout},indent=2))
        started=time.monotonic();buffer=b'';tail='';objects=[];reason=None;size=0
        with (folder/'prompt.txt').open('rb') as source,(folder/'events.jsonl').open('w') as log:
            def record(line):
                nonlocal tail
                text=clean(line.decode(errors='replace'));log.write(text+'\n');log.flush();tail=(tail+text+'\n')[-5000:]
                try:
                    obj=json.loads(text)
                    if isinstance(obj,dict):
                        objects.append(obj)
                        if obj.get('type') in ['result','error','turn.failed']:event('agent',text[:700])
                except ValueError:pass
            proc=subprocess.Popen(cmd,cwd=folder,env=env,stdin=source,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,start_new_session=True)
            selector=selectors.DefaultSelector();selector.register(proc.stdout,selectors.EVENT_READ)
            try:
                while selector.get_map():
                    if cancel():reason='CANCELLED'
                    elif time.monotonic()-started>timeout:reason='TIMEOUT'
                    if reason:break
                    for key,_ in selector.select(.2):
                        chunk=os.read(key.fileobj.fileno(),65536)
                        if not chunk:selector.unregister(key.fileobj);continue
                        size+=len(chunk)
                        if size>4_000_000:reason='OUTPUT_BUDGET';break
                        buffer+=chunk
                        while b'\n' in buffer:
                            line,buffer=buffer.split(b'\n',1);record(line)
                    if reason:break
                if buffer:record(buffer)
            finally:
                selector.close();proc.stdout.close()
                if reason:
                    try:os.killpg(proc.pid,signal.SIGTERM)
                    except ProcessLookupError:pass
                try:proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    os.killpg(proc.pid,signal.SIGKILL);proc.wait()
        if reason:raise RuntimeError(reason+': '+tail[-1800:])
        if proc.returncode:raise RuntimeError(clean(tail or 'agent exited '+str(proc.returncode)))
        observed=[];usage={}
        if provider=='codex':
            final=folder/'final.json'
            if not final.exists():raise RuntimeError('AGENT_OUTPUT_MISSING')
            if final.stat().st_size>200000:raise RuntimeError('OUTPUT_BUDGET: final JSON too large')
            raw=clean(final.read_text());final.write_text(raw);result=json.loads(raw)
            for obj in objects:
                if obj.get('type')=='turn.completed':usage=obj.get('usage',{})
        else:
            final=next((o for o in reversed(objects) if o.get('type')=='result'),None)
            if not final or final.get('is_error'):raise RuntimeError('AGENT_OUTPUT_MISSING: '+tail[-2500:])
            observed=list(final.get('modelUsage',{}));usage=final.get('usage',{})
            if observed and any(m!='gpt-6.1' for m in observed):raise RuntimeError('MODEL_MISMATCH: provider reported a different model; result rejected')
            result=final.get('structured_output')
            if result is None:result=json.loads(final.get('result',''))
            (folder/'final.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
        receipt={'provider':provider,'requested_model':'gpt-6.1','observed_models':observed,
                 'identity_scope':'requested model; gateway internals cannot be independently attested',
                 'usage':usage,'elapsed_seconds':round(time.monotonic()-started,3)}
        (folder/'receipt.json').write_text(json.dumps(receipt,indent=2))
        return result,receipt
