"""Exercise HTTP CPU and GPU workers through identical pinned fixtures."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from functools import partial
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import sys
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def request(base, data):
    payload = json.dumps(data).encode()
    req = Request(base + "/predict", payload, {"Content-Type": "application/json"})
    try:
        with urlopen(req, timeout=45) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, json.load(error)


def run_worker(args, accelerator, payloads):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = str(sock.getsockname()[1])
    base = "http://127.0.0.1:" + port
    server = Path(__file__).with_name("serve.py")
    cmd = [sys.executable, str(server), str(args.model), str(args.fixture), accelerator, port]
    with (args.out.parent / (accelerator + ".log")).open("wb") as log:
        service = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            deadline = time.monotonic() + 80
            while time.monotonic() < deadline and service.poll() is None:
                try:
                    with urlopen(base + "/health", timeout=1) as response:
                        if response.status == 200:
                            break
                except (URLError, TimeoutError):
                    time.sleep(0.3)
            else:
                raise RuntimeError(f"{accelerator} server did not become healthy")
            barrier = threading.Barrier(len(payloads), timeout=15)

            def concurrent_request(payload):
                barrier.wait()
                return request(base, payload)

            with ThreadPoolExecutor(max_workers=len(payloads)) as pool:
                replies = list(pool.map(concurrent_request, payloads))
            rejected = [request(base, invalid)[0] for invalid in ({}, {"text": ""})]
            later = request(base, payloads[0])
            raw = {"replies": replies, "rejected": rejected, "recovery": later}
            (args.out.parent / (accelerator + "-http.json")).write_text(json.dumps(raw, indent=2) + "\n", encoding="utf-8")
            smi = subprocess.check_output(["mx-smi"], text=True, timeout=10)
            (args.out.parent / (accelerator + "-mx-smi.txt")).write_text(smi, encoding="utf-8")
            return replies, rejected, later, smi
        finally:
            if service.poll() is None:
                os.killpg(service.pid, signal.SIGTERM)
                try:
                    service.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    os.killpg(service.pid, signal.SIGKILL)
                    service.wait()


def probe(source, hidden=False):
    code = """
import json, torch
from litserve.connector import _Connector, check_cuda_with_nvidia_smi
out = {"runtime_count":torch.cuda.device_count(), "nvidia_smi_count":check_cuda_with_nvidia_smi()}
if out["runtime_count"]:
    out.update(device=torch.cuda.get_device_name(0), visible_vram_bytes=torch.cuda.get_device_properties(0).total_memory)
out["framework"] = torch.__version__
for mode in ("auto", "cuda", "cpu"):
    conn = _Connector(mode)
    out[mode] = [conn.accelerator, conn.devices]
print(json.dumps(out))
"""
    env = {**os.environ, "PYTHONPATH": str(source)}
    if hidden:
        env["CUDA_VISIBLE_DEVICES"] = ""
    out = subprocess.check_output([sys.executable, "-c", code], text=True, env=env, timeout=25)
    return json.loads(out.splitlines()[-1])


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(partial(handle.read, 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("model", "fixture", "original", "patched", "out"):
        parser.add_argument("--" + key, required=True, type=Path)
    args = parser.parse_args()
    suite = json.loads(args.fixture.read_text(encoding="utf-8"))
    requirements = {name: sha256(args.model / name) for name in suite["assets"]}
    if requirements != suite["assets"]:
        raise RuntimeError("Frozen model asset digest mismatch")
    original, patched, hidden = probe(args.original), probe(args.patched), probe(args.patched, hidden=True)
    print(json.dumps({"original": original, "patched": patched, "hidden": hidden}), flush=True)
    prompts = list(suite["prompts"])
    prompts[-1] = suite["long_prefix"] * suite["long_repeat"] + prompts[-1]
    cpu_requests = [{"text": text} for text in prompts]
    # The reproducible CPU service uses the same patched source and worker configuration.
    cpu, cpu_invalid, _, _ = run_worker(args, "cpu", cpu_requests)
    if any(code != 200 or "logit_ids" not in row for code, row in cpu):
        raise RuntimeError("CPU reference request failed; see cpu-http.json and cpu.log")
    gpu_requests = [{"text": text, "logit_ids": row["logit_ids"]} for text, (_, row) in zip(prompts, cpu)]
    gpu, gpu_invalid, recovered, smi = run_worker(args, "auto", gpu_requests)
    if any(code != 200 or "logit_ids" not in row for code, row in gpu):
        raise RuntimeError("C500 request failed; see auto-http.json and auto.log")
    pairs = []
    for index, ((cpu_code, cpu_row), (gpu_code, gpu_row)) in enumerate(zip(cpu, gpu)):
        error = max(abs(a - b) for a, b in zip(cpu_row["logits"], gpu_row["logits"]))
        pairs.append({"index": index, "cpu": cpu_row, "gpu": gpu_row, "max_logit_abs_error": error,
                      "passed": cpu_code == gpu_code == 200 and cpu_row["tensor_device"] == "cpu"
                      and cpu_row["token_id"] == gpu_row["token_id"] and cpu_row["logit_ids"] == gpu_row["logit_ids"]
                      and cpu_row["input_tokens"] == gpu_row["input_tokens"] and error <= suite["max_logit_abs_error"]})
    rows = [row for _, row in gpu]
    worker_pids = {row["worker_pid"] for row in rows}
    smi_match = all(re.search(r"\|\s+0\s+" + str(pid) + r"\s", smi) for pid in worker_pids)
    checks = {
        "core": original["nvidia_smi_count"] == 0 and original["runtime_count"] == 1
        and original["auto"] == ["cpu", 1] and patched["auto"] == patched["cuda"] == ["cuda", 1]
        and patched["device"] == suite["device"] and patched["framework"] == suite["framework"]
        and smi_match and all(row["tensor_device"] == row["model_device"] == "cuda:0"
                              and row["gpu_memory_bytes"] > 0 for row in rows),
        "workload": all(pair["passed"] for pair in pairs)
        and any(1 < row["batch_size"] <= suite["max_batch_size"]
                and row["batch_width"] > row["input_tokens"] for row in rows),
        "negative": hidden["runtime_count"] == 0 and hidden["auto"] == ["cpu", 1]
        and gpu_invalid == cpu_invalid == [422, 422] and recovered[0] == 200
        and recovered[1]["token_id"] == cpu[0][1]["token_id"] and recovered[1]["tensor_device"] == "cuda:0",
    }
    result = {"batch": suite["batch"], "commit": suite["commit"], "device": patched["device"],
              "visible_vram_bytes": patched["visible_vram_bytes"], "framework": patched["framework"], "maca_version": suite["maca"],
              "fixture_sha256": sha256(args.fixture), "evaluator_sha256": sha256(Path(__file__)),
              "checks": {name: {"passed": ok} for name, ok in checks.items()}, "passed": all(checks.values()),
              "original": original, "patched": patched, "hidden": hidden, "pairs": pairs,
              "gpu_invalid_http": gpu_invalid, "cpu_invalid_http": cpu_invalid, "recovery": recovered,
              "mx_smi_worker_match": smi_match}
    args.out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"passed": result["passed"], "checks": checks}), flush=True)
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
