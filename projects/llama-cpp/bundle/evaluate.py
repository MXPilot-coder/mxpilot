"""Independent HTTP acceptance for a pinned llama-server and GGUF."""

from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
from urllib.request import Request, build_opener, ProxyHandler


PROMPT = "Once upon a time there was a little girl named Lily. She lived with her family near a forest. Lily liked to play outside with her friends. One day she found an old wooden box under a tree. She ran home to show her mother and asked what might be inside. Her mother smiled and told her to open it carefully."
CONTINUATION = PROMPT + " Inside the box, Lily saw a small golden key."
OPENER = build_opener(ProxyHandler({}))


def api(url, route, body=None):
    data = None if body is None else json.dumps(body).encode()
    with OPENER.open(Request(url + route, data=data, headers={"Content-Type": "application/json"}), timeout=10) as response:
        return json.load(response)


@contextmanager
def server(binary, model, workspace, gpu):
    with socket.socket() as port_socket:
        port_socket.bind(("127.0.0.1", 0))
        port = port_socket.getsockname()[1]
    env = os.environ.copy()
    env.pop("GGML_MACA_BLAS_DISABLE", None)
    env["GGML_MACA_BLAS_TRACE"] = "1"
    if not gpu:
        env["GGML_MACA_BLAS_DISABLE"] = "1"
    logfile = workspace / ("gpu-server.log" if gpu else "cpu-server.log")
    url = f"http://127.0.0.1:{port}"
    with logfile.open("wb") as output:
        process = subprocess.Popen([str(binary), "-m", str(model), "--host", "127.0.0.1", "--port", str(port),
            "-c", "256", "-np", "1", "-t", "4", "-tb", "4", "-ngl", "0", "--no-warmup"],
            env=env, stdout=output, stderr=subprocess.STDOUT)
        try:
            for _ in range(120):
                if process.poll() is not None:
                    raise RuntimeError("llama-server stopped during startup: " + logfile.name)
                try:
                    if api(url, "/health").get("status") == "ok":
                        break
                except OSError:
                    pass
                time.sleep(.25)
            else:
                raise RuntimeError("llama-server readiness timed out")
            yield url, logfile
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def complete(url, prompt, cache):
    result = api(url, "/completion", {"prompt": prompt, "n_predict": 10, "temperature": 0,
        "seed": 42, "ignore_eos": True, "cache_prompt": cache, "return_tokens": True})
    tokens = result["tokens"]
    count = result["timings"]["prompt_n"]
    if len(tokens) != 10 or not all(type(token) is int for token in tokens) or type(count) is not int or count < 1:
        raise RuntimeError("unexpected llama-server completion payload")
    return {"tokens": tokens, "evaluated_prompt_tokens": count}


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def progress(workspace, step):
    target = workspace / "acceptance.progress.json"
    temporary = target.with_suffix(".tmp")
    write_json(temporary, {"step": step})
    temporary.replace(target)


def main(binary, model, artifacts):
    workspace = artifacts.parent
    progress(workspace, "loading_model")
    with server(binary, model, workspace, False) as (url, cpu_log):
        ref = complete(url, PROMPT, False)
        ref_long = complete(url, CONTINUATION, False)
    progress(workspace, "checking_cpu_gpu")
    with server(binary, model, workspace, True) as (url, gpu_log):
        cold = complete(url, PROMPT, False)
        prefill_calls = gpu_log.read_text(errors="replace").count("MXPILOT_MCBLAS_SGEMM ")
        progress(workspace, "checking_kv_cache")
        primed = complete(url, PROMPT, True)
        warm = complete(url, CONTINUATION, True)
        cold_long = complete(url, CONTINUATION, False)
    cpu_calls = cpu_log.read_text(errors="replace").count("MXPILOT_MCBLAS_SGEMM ")
    smi = subprocess.check_output(["mx-smi"], text=True, timeout=8)
    version = re.search(r"MACA Version:\s*([0-9.]+)", smi)
    gpu = re.search(r"\|\s*0\s+(MetaX [\w-]+)\s*\|[^\n]*\n[^\n]+?/\s*(\d+)\s*MiB", smi)
    if not gpu or not version:
        raise RuntimeError("could not identify the measured MACA device")
    checks = {
        "http_completion": {"passed": len(cold["tokens"]) == 10 and len(warm["tokens"]) == 10},
        "maca_prefill": {"passed": prefill_calls > 0 and cpu_calls == 0,
                         "gpu_sgemm_calls": prefill_calls, "cpu_sgemm_calls": cpu_calls},
        "cpu_gpu_greedy_parity": {"passed": ref["tokens"] == cold["tokens"] and ref_long["tokens"] == cold_long["tokens"],
                                  "cpu": ref, "maca": cold, "cpu_extended": ref_long, "maca_extended": cold_long},
        "kv_cache_resume": {"passed": primed["tokens"] == cold["tokens"] and warm["tokens"] == cold_long["tokens"] and
                            warm["evaluated_prompt_tokens"] < cold_long["evaluated_prompt_tokens"], "cached": warm, "cold": cold_long},
    }
    value = {"passed": all(check["passed"] for check in checks.values()),
             "patch_sha256": hashlib.sha256((artifacts / "migration.patch").read_bytes()).hexdigest(),
             "device": gpu[1], "visible_vram_bytes": int(gpu[2]) * 1024**2, "maca_version": version[1],
             "framework": "llama.cpp-b6000", "model_sha256": hashlib.sha256(model.read_bytes()).hexdigest(), "checks": checks}
    write_json(artifacts / "evaluation.json", value)
    print(json.dumps({"device": value["device"], "checks": {key: check["passed"] for key, check in checks.items()}}), flush=True)
    if not value["passed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main(*(Path(arg).resolve() for arg in sys.argv[1:]))
