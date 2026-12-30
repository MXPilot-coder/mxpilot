"""Independent HTTP acceptance for the pinned single-card LightLLM patch."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer


def sha(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(8 * 1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def port():
    with socket.socket() as stream:
        stream.bind(("127.0.0.1", 0))
        return str(stream.getsockname()[1])


def http(url, data=None):
    req = Request(url, json.dumps(data).encode() if data is not None else None, {"Content-Type": "application/json"})
    try:
        with urlopen(req, timeout=20) as response:
            return response.status, response.read().decode()
    except HTTPError as error:
        return error.code, error.read().decode()


def stop(service):
    # The launcher may have exited before its workers. Signal only its own process group.
    try:
        os.killpg(service.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    try:
        service.wait(timeout=12)
    except subprocess.TimeoutExpired:
        os.killpg(service.pid, signal.SIGKILL)
        service.wait()


def capture(args, plan, prompts):
    listener = port()
    base = 'http://127.0.0.1:' + listener
    command = [sys.executable, '-m', 'lightllm.server.api_server', '--model_dir', str(args.model), '--host', '127.0.0.1',
               '--port', listener, '--nccl_port', port(), '--tp', '1', '--chunked_prefill_size', '128', '--batch_max_tokens', '512',
               '--max_total_token_num', '1024', '--max_req_total_len', '512', '--disable_dynamic_prompt_cache',
               '--penalty_counter_mode', 'cpu_counter']
    log_path = args.out / 'service.log'
    with log_path.open('wb') as log:
        service = subprocess.Popen(command, cwd=args.source, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)

        def generate(prompt, limit=plan['new_tokens']):
            code, body = http(base + '/generate', {'inputs':prompt, 'parameters':{'max_new_tokens':limit,
                             'do_sample':False, 'return_details':True}})
            return {'http':code, 'response':json.loads(body) if code==200 else body[:1000]}

        try:
            deadline = time.monotonic() + 105
            while time.monotonic() < deadline and service.poll() is None:
                try:
                    if http(base + '/health')[0] == 200:
                        break
                except (URLError, TimeoutError):
                    time.sleep(0.3)
            else:
                raise RuntimeError('LightLLM readiness failed')
            serial = [generate(prompt) for prompt in prompts]
            with ThreadPoolExecutor(max_workers=2) as pool:
                parallel = list(pool.map(generate, prompts))
            invalid = generate(prompts[0], -1)
            recovery = generate(prompts[0])
            smi = subprocess.check_output(['mx-smi'], text=True, timeout=10)
            child_pids = set(re.findall(r'pid (\d+) Loading model weights', log_path.read_text(errors='replace')))
            worker = bool(child_pids) and all(re.search(r'\|\s+0\s+'+pid+r'\s+lightllm::', smi) for pid in child_pids)
            (args.out / 'mx-smi.txt').write_text(smi,encoding='utf-8')
            return {'serial':serial,'parallel':parallel,'invalid':invalid,'recovered':recovery,
                    'worker_pids':sorted(child_pids),'gpu_match':worker,'server_pid':service.pid}
        finally:
            stop(service)


def ids(row):
    return [token['id'] for token in row['response']['tokens']] if row['http']==200 else []


def reference(args, prompts, rows):
    tokenizer = AutoTokenizer.from_pretrained(args.model,local_files_only=True)
    model = AutoModelForCausalLM.from_pretrained(args.model,local_files_only=True,dtype=torch.float32,
        attn_implementation='eager',use_safetensors=True).eval()
    results = []
    with torch.inference_mode():
        for prompt, response in zip(prompts,rows):
            input_ids = tokenizer.encode(prompt,add_special_tokens=False)
            actual = ids(response)
            if len(input_ids)!=response['response'].get('prompt_tokens') or not actual:
                results.append({'reason':'input token counts differ or generation failed','tokens':[]})
                continue
            logits = model(torch.tensor([input_ids + actual[:-1]]),logits_to_keep=len(actual),use_cache=False).logits[0]
            top3 = logits.topk(3,dim=-1).indices.tolist()
            results.append({'input_tokens':len(input_ids),'tokens':[{'actual':val,'reference_top3':top,'passed':val in top}
                           for val,top in zip(actual,top3)]})
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('plan','source','model','out'):
        parser.add_argument('--'+key,type=lambda value:Path(value).resolve(),required=True)
    args = parser.parse_args()
    plan = json.loads(args.plan.read_text(encoding='utf-8'))
    args.out.mkdir()
    torch.set_num_threads(4)
    if any(sha(args.model/name)!=digest for name,digest in plan['asset_hashes'].items()):
        raise ValueError('Pinned model snapshot differs')
    prompts = list(plan['prompts'])
    prompts[-1] *= plan['long_prompt_repetitions']
    raw = capture(args,plan,prompts)
    (args.out/'http.json').write_text(json.dumps(raw,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    refs = reference(args,prompts,raw['serial'])
    tokens = [item for row in refs for item in row['tokens']]
    match = sum(item['passed'] for item in tokens)
    device = torch.cuda.get_device_name()
    maca = Path('/opt/maca/Version.txt').read_text().strip().split(':')[-1]
    serial, parallel = raw['serial'],raw['parallel']
    checks = {'gpu_worker':raw['gpu_match'] and device=='MetaX C500' and maca=='3.3.0.15',
              'serial_parallel_tokens':all(len(ids(a))==plan['new_tokens'] and ids(a)==ids(b) for a,b in zip(serial,parallel)),
              'cpu_reference':len(tokens)==len(prompts)*plan['new_tokens'] and match/len(tokens)>=plan['cpu_top3_min_fraction'],
              'invalid_and_recover':400<=raw['invalid']['http']<500 and bool(ids(raw['recovered'])) and ids(raw['recovered'])==ids(serial[0])}
    report = {'task_id':plan['task_id'],'attempt':plan['attempt'],'plan_sha256':sha(args.plan),'evaluator_sha256':sha(Path(__file__)),
              'commit':plan['commit'],'device':device,'maca_version':maca,'framework':torch.__version__,
              'visible_vram_bytes':torch.cuda.get_device_properties(0).total_memory,'checks':{name:{'passed':val} for name,val in checks.items()},
              'passed':all(checks.values()),'matched_cpu_top3':match,'cpu_reference_total':len(tokens),
              'observed_inference_tokens':{'input':sum(row['response'].get('prompt_tokens',0) for row in serial+parallel if row['http']==200),
                'output':sum(len(ids(row)) for row in serial+parallel)},'cpu_reference':refs}
    (args.out/'evaluation.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'checks':checks,'cpu_top3':match,'count':len(tokens)}),flush=True)
    return int(not report['passed'])


if __name__=='__main__':
    raise SystemExit(main())
