"""Check real GGUF prefill, CPU parity and cache reuse on the named build."""

import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import string
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener


OPENER = build_opener(ProxyHandler({}))
TRACE = b"MXPILOT_MCBLAS_SGEMM "


def sha(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(8 * 1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def normalize(text):
    text = text.lower().translate(str.maketrans("", "", string.punctuation))
    return " ".join(re.sub(r"\b(a|an|the)\b", " ", text).split())


def request(url, path, timeout, body=None):
    data = json.dumps(body).encode() if body is not None else None
    with OPENER.open(Request(url + path, data=data, headers={"Content-Type":"application/json"}), timeout=timeout) as reply:
        return json.load(reply)


def fixtures(path, ids):
    selected = {}
    for article in json.loads(path.read_bytes())["data"]:
        for paragraph in article["paragraphs"]:
            for item in paragraph["qas"]:
                if item["id"] in ids:
                    text = ("Copy the shortest answer verbatim from the passage. Reply with just the answer.\n"
                            f"Passage: {paragraph['context']}\nQuestion: {item['question']}\n")
                    selected[item["id"]] = (text, [entry["text"] for entry in item["answers"]])
    assert len(selected) == len(ids)
    return [{"id":name,"question":selected[name][0],"truth":selected[name][1]} for name in ids]


def prompt(message):
    return "<|im_start|>user\n" + message + "<|im_end|>\n<|im_start|>assistant\n"


@contextmanager
def server(args, plan, mode):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, GGML_MACA_BLAS_TRACE="1")
    env.pop("GGML_MACA_BLAS_DISABLE", None)
    if mode == "cpu":
        env["GGML_MACA_BLAS_DISABLE"] = "1"
    logfile = args.out / (mode + ".log")
    threads = str(plan["threads"])
    command = [str(args.server), "-m", str(args.model), "--host", "127.0.0.1", "--port", str(port),
               "-c", str(plan["context_size"]), "-np", "1", "-t", threads, "-tb", threads,
               "-ngl", "0", "--no-warmup"]
    if not plan["context_shift"]:
        command.append("--no-context-shift")
    url = f"http://127.0.0.1:{port}"
    with logfile.open("wb") as log:
        process = subprocess.Popen(command, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            for _ in range(150):
                if process.poll() is not None:
                    raise RuntimeError(f"{mode} server exited at startup")
                try:
                    if request(url, "/health", 1).get("status") == "ok":
                        break
                except OSError:
                    time.sleep(0.3)
            else:
                raise TimeoutError(f"{mode} server did not become ready")
            yield url, logfile, process.pid
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=7)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def run(args, plan, cases, mode):
    timeout = plan["request_timeout_seconds"]
    with server(args, plan, mode) as (url, logfile, pid):
        def query(text, cache=False):
            offset = logfile.stat().st_size
            answer = request(url, "/completion", timeout, {"prompt":text,"n_predict":plan["output_token_limit"],
                "temperature":0,"seed":42,"cache_prompt":cache,"return_tokens":True})
            timing = answer["timings"]
            tokens = answer["tokens"]
            assert 0 < len(tokens) <= plan["output_token_limit"] and all(type(token) is int for token in tokens)
            assert timing["prompt_n"] > 0 and answer.get("truncated") is False
            with logfile.open("rb") as log:
                log.seek(offset)
                shapes = log.read().count(TRACE)
            return {"tokens":tokens,"text":answer["content"],"prompt_eval_n":timing["prompt_n"],
                    "prompt_ms":timing["prompt_ms"],"decode_ms":timing["predicted_ms"],"sgemm_count":shapes,
                    "input_sha256":hashlib.sha256(text.encode()).hexdigest()}

        prepared = [(case, prompt(case["question"])) for case in cases]
        samples = []
        for case, text in prepared:
            row = query(text)
            row.update(case=case["id"], exact_match=normalize(row["text"]) in set(map(normalize,case["truth"])))
            samples.append(row)
        first = prepared[0][1]
        # An explicit invalid token stream exceeds context without touching unrelated services.
        code = None
        try:
            request(url, "/completion", timeout, {"prompt":[1] * (plan["context_size"] + 1), "n_predict":1})
        except HTTPError as error:
            code = error.code
        recovered = query(first)
        extension = first + "State the short answer without extra context.\n"
        cold = query(extension)
        prime = query(first, True)
        warm = query(extension, True)
        smi = subprocess.check_output(["mx-smi"], text=True, timeout=10)
        (args.out / (mode + "-mx-smi.txt")).write_text(smi, encoding="utf-8")
        return {"rows":samples,"negative_status":code,"recovered":recovered,"warm":warm,"cold":cold,"prime":prime,
                "pid":pid,"device_pid":bool(re.search(r"\|\s+0\s+"+str(pid)+r"\s",smi)),
                "trace_calls":logfile.read_bytes().count(TRACE),"device":plan["device"] in smi}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("server","dataset","plan","patch","model","out"):
        parser.add_argument("--"+option, type=Path, required=True)
    parser.add_argument("--key", choices=("qwen","smol"), required=True)
    args = parser.parse_args()
    args.out.mkdir()
    plan = json.loads(args.plan.read_bytes())
    pinned = plan["models"][args.key]
    assert sha(args.dataset) == plan["dataset_sha256"]
    assert sha(args.patch) == plan["patch_sha256"]
    server_sha = sha(args.server)
    if plan["server_sha256"] is not None:
        assert server_sha == plan["server_sha256"]
    assert args.model.stat().st_size == pinned["bytes"] and sha(args.model) == pinned["sha256"]
    assert Path("/opt/maca/Version.txt").read_text().strip() == "Version:"+plan["maca"]
    cases = fixtures(args.dataset, plan["case_ids"])
    target = args.out / "evaluation.json"
    result = {"task_id":plan["task_id"],"run_id":plan["run_id"]+"/"+args.key,
              "device":plan["device"],"maca_version":plan["maca"],"framework":"llama.cpp-b6000","model":pinned,
              "plan_sha256":sha(args.plan),"evaluator_sha256":sha(Path(__file__)),"server_sha256":server_sha,
              "checks":{},"passed":False}
    try:
        cpu = run(args, plan, cases, "cpu")
        result["cpu"] = cpu
        c500 = run(args, plan, cases, "c500")
        result["c500"] = c500
        checks = {
            "route":c500["device"] and c500["device_pid"] and cpu["trace_calls"]==0
                and all(row["sgemm_count"]>0 for row in c500["rows"]),
            "correctness":all(a["tokens"]==b["tokens"] for a,b in zip(cpu["rows"],c500["rows"],strict=True))
                and c500["cold"]["tokens"]==cpu["cold"]["tokens"],
            "negative_and_recovery":all(row["negative_status"] in range(400,500)
                and row["recovered"]["tokens"]==row["rows"][0]["tokens"] for row in (cpu,c500)),
            "cache":all(row["warm"]["tokens"]==row["cold"]["tokens"] and row["prime"]["tokens"]==row["rows"][0]["tokens"]
                and row["warm"]["prompt_eval_n"] < row["cold"]["prompt_eval_n"] for row in (cpu,c500)),
        }
        result["checks"] = {name:{"passed":passed} for name,passed in checks.items()}
        result["passed"] = all(checks.values())
        result["observed_inference_tokens"] = {
            mode:{"evaluated_input":sum(row["prompt_eval_n"] for row in rows["rows"]+[rows[k] for k in ("recovered","warm","cold","prime")]),
                  "output":sum(len(row["tokens"]) for row in rows["rows"]+[rows[k] for k in ("recovered","warm","cold","prime")])}
            for mode,rows in (("cpu",cpu),("c500",c500))
        }
    except (AssertionError, KeyError, RuntimeError, ValueError, OSError, subprocess.SubprocessError) as error:
        result["error"] = f"{type(error).__name__}: {error}"
    finally:
        target.write_text(json.dumps(result, indent=2)+"\n", encoding="utf-8")
    print(json.dumps({"passed":result["passed"],"checks":result["checks"],"error":result.get("error")}),flush=True)
    return int(not result["passed"])


if __name__ == "__main__":
    raise SystemExit(main())
