"""Validate deterministic SGLang serving on a frozen SQuAD v1.1 workload."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import socket
import string
import subprocess
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(8 * 1024 * 1024), b''):
            result.update(chunk)
    return result.hexdigest()


def fixtures(source, count):
    batches = json.loads(source.read_text(encoding='utf-8'))['data']
    cases = []
    for article_index, article in enumerate(batches[:-1]):
        def qualifying(qa):
            text = qa['question'].lower()
            return text.startswith(('what ', 'who ', 'when ', 'which ')) and all(
                1 <= len(answer['text'].split()) <= 4 for answer in qa['answers'])

        chosen = next(((p['context'],qa) for p in article['paragraphs'] if 65 <= len(p['context'].split()) <= 290
                       for qa in p['qas'] if qualifying(qa)), None)
        if chosen is None:
            continue
        context, qa = chosen
        long = len(cases) % 2 == 1
        background = ' '.join(batches[article_index + 1]['paragraphs'][0]['context'].split()[:500]) if long else ''
        cases.append({'id':qa['id'],'context':context,'background':background,'q':qa['question'],
                      'answers':[answer['text'] for answer in qa['answers']]})
        if len(cases) == count:
            return cases
    raise ValueError('Insufficient distinct SQuAD articles')


def normalized(value):
    value = value.lower().translate(str.maketrans('', '', string.punctuation))
    return ' '.join(re.sub(r'\b(a|an|the)\b', ' ', value).split())


def request(origin, path, params=None):
    data = None if params is None else json.dumps(params).encode()
    return urlopen(Request(origin+path, data=data, headers={'Content-Type':'application/json'}), timeout=35)


def complete(origin, model, case, maximum):
    prompt = ('Copy the shortest answer verbatim from the passage. Return only the answer with no explanation.\n'
              + (f"[Background, not used for the answer]\n{case['background']}\n" if case['background'] else '')
              + f"[Passage]\n{case['context']}\n[Question]\n{case['q']}")
    body = {'model':model,'messages':[{'role':'user','content':prompt}],'temperature':0,'max_tokens':maximum,
            'chat_template_kwargs':{'enable_thinking':False}}
    with request(origin,'/v1/chat/completions',body) as response:
        record = json.load(response)
    option, = record['choices']
    text = option['message']['content']
    usage = record['usage']
    if record['model'] != model or not isinstance(text,str) or not text.strip() or usage['prompt_tokens'] <= 0 or not 0 < usage['completion_tokens'] <= maximum:
        raise ValueError('Invalid completion or token usage')
    if option['finish_reason'] not in ('stop','length'):
        raise ValueError('Invalid finish reason')
    return {'id':case['id'],'text':text,'finish':option['finish_reason'],'input_tokens':usage['prompt_tokens'],
            'output_tokens':usage['completion_tokens'],'exact_match':normalized(text) in set(map(normalized,case['answers']))}


def run(args, plan, chosen, tools):
    model = plan['models'][args.model_key]['repo']
    outcome = {'task_id':plan['task_id'],'batch_id':plan['batch_id'],'model':model,'mode':args.mode,
               'plan_sha256':digest(args.plan),'evaluator_sha256':digest(Path(__file__)),'passed':False,'checks':{}}
    path = args.out / 'evaluation.json'
    server = None
    try:
        outcome.update(tools.hardware())
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port = str(sock.getsockname()[1])
        origin = 'http://127.0.0.1:'+port
        command = [sys.executable,'-m','sglang.launch_server','--model-path',str(args.model),'--served-model-name',model,
                   '--host','127.0.0.1','--port',port,'--tp-size','1','--dtype',plan['precision'],'--context-length','2048',
                   '--mem-fraction-static','0.20','--max-running-requests','4','--attention-backend','triton','--sampling-backend',
                   'pytorch','--disable-cuda-graph','--disable-custom-all-reduce','--enable-metrics']
        if args.mode == 'deterministic':
            command.append('--enable-deterministic-inference')
        with (args.out/'service.log').open('wb') as stream:
            server = subprocess.Popen(command, stdout=stream, stderr=subprocess.STDOUT, start_new_session=True)
        tools.wait_ready(server,origin)

        def score(case):
            return complete(origin,model,case,plan['max_output_tokens'])

        serial = [score(case) for case in chosen]
        with ThreadPoolExecutor(max_workers=plan['parallel_requests']) as pool:
            parallel = list(pool.map(score,chosen))
        missing = {}
        try:
            with request(origin,'/v1/models/mxpilot-missing-model') as response:
                missing['status'] = response.status
        except HTTPError as exc:
            missing = {'status':exc.code,'code':json.load(exc).get('error',{}).get('code')}
        recovery = score(chosen[0])
        workers = tools.gpu_workers(server)
        exact = sum(row['exact_match'] for row in serial)
        checks = {'gpu_worker':bool(workers),'answer_quality':exact >= plan['minimum_answer_matches'],
                  'parallel_equivalence':serial==parallel,
                  'failure_and_recovery':missing=={'status':404,'code':'model_not_found'} and recovery==serial[0]}
        outcome.update(checks={name:{'passed':value} for name,value in checks.items()},passed=all(checks.values()),
                       serial=serial,parallel=parallel,exact_match=exact,invalid=missing,recovery=recovery,workers=workers,
                       observed_inference_tokens={kind:sum(row[kind] for row in serial+parallel)
                                                  for kind in ('input_tokens','output_tokens')})
    except (OSError,ValueError,KeyError,RuntimeError,subprocess.SubprocessError) as exc:
        outcome['error'] = f'{type(exc).__name__}: {exc}'
    finally:
        if server is not None and server.poll() is None:
            os.killpg(server.pid,signal.SIGTERM)
            try:
                server.wait(timeout=12)
            except subprocess.TimeoutExpired:
                os.killpg(server.pid,signal.SIGKILL)
                server.wait()
        path.write_text(json.dumps(outcome,indent=2)+'\n',encoding='utf-8')
    return 0 if outcome['passed'] else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('dataset','plan','model','out','existing'):
        parser.add_argument('--'+name,type=Path,required=True)
    parser.add_argument('--model-key',choices=('qwen3','qwen25'),required=True)
    parser.add_argument('--mode',choices=('deterministic','normal'),required=True)
    args = parser.parse_args()
    plan = json.loads(args.plan.read_text(encoding='utf-8'))
    assert digest(args.dataset) == plan['dataset_sha256']
    for file, sha in plan['models'][args.model_key]['files'].items():
        assert digest(args.model/file) == sha, file
    args.out.mkdir()
    sys.path.insert(0,str(args.existing))
    import run_trial
    return run(args,plan,fixtures(args.dataset,plan['cases']),run_trial)


if __name__=='__main__':
    raise SystemExit(main())
