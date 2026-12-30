"""Verify that a loopback LMCache server hands KV state between independent C500 engines."""

import argparse
import json
from importlib.metadata import version
import os
from pathlib import Path
import re
import subprocess
import sys
import socket
import time
from datetime import datetime, timezone

from run_trial import MANIFEST, digest, gpu_processes, preflight, require, verify_model


BLOCK_SIZE = 16
PREFIX_TOKENS = 129
DECODE_TOKENS = 8
PASSAGE = (
    "The observatory tracks weather across the valley. Each day the team records "
    "wind speed, temperature, and cloud cover. The observations help predict rain. "
)


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run_engine(args):
    from vllm import LLM, SamplingParams
    from vllm.config import KVTransferConfig

    packet = json.loads(args.out.read_text(encoding="utf-8"))
    transfer = None
    if args.cache:
        transfer = KVTransferConfig(
            kv_connector="LMCacheConnectorV1",
            kv_role="kv_both",
        )
    engine = LLM(
        model=str(args.model_dir), tensor_parallel_size=1, dtype="half", enforce_eager=True,
        max_model_len=512, max_num_seqs=1, gpu_memory_utilization=0.15, block_size=BLOCK_SIZE,
        enable_prefix_caching=False, generation_config="vllm", kv_transfer_config=transfer,
    )
    if args.phase == "cold":
        prefix = engine.get_tokenizer().encode(PASSAGE * 8, add_special_tokens=False)[:PREFIX_TOKENS]
    else:
        prefix = packet["prefix"]
    require(len(prefix) == PREFIX_TOKENS, "Unexpected fixture length")
    prompt = prefix + packet.get("first_token", [])
    n = {"cold": DECODE_TOKENS + 1, "prefill": 1, "decode": DECODE_TOKENS}[args.phase]
    params = SamplingParams(temperature=0, max_tokens=n, ignore_eos=True, detokenize=False)
    tokens = list(engine.generate([{"prompt_token_ids": prompt}], params, use_tqdm=False)[0].outputs[0].token_ids)
    require(len(tokens) == n, f"Expected {n} generated tokens in {args.phase}")
    write_json(args.out, {"pid": os.getpid(), "prefix": prefix, "prompt_tokens": len(prompt),
                          "generated_tokens": tokens, "gpu_processes": gpu_processes(os.getpid())})


def run_phase(args, phase, packet, cache=None):
    result = args.out / (phase + ".json")
    write_json(result, packet)
    command = [sys.executable, __file__, "--model-dir", str(args.model_dir), "--out", str(result), "--phase", phase]
    if cache:
        command.extend(["--cache", str(cache)])
    env = {**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "USE_PRECOMPILED_KERNEL": "1",
           "VLLM_WORKER_MULTIPROC_METHOD": "spawn", "NO_COLOR": "1", "VLLM_LOGGING_LEVEL": "INFO",
           "VLLM_PLUGINS": "metax,metax_A_patch,metax_enhanced_model,metax_enhanced_ops,metax_enhanced_quant_conf"}
    if cache:
        env.update(LMCACHE_REMOTE_URL=f"lm://127.0.0.1:{cache}", LMCACHE_CHUNK_SIZE="16",
                   LMCACHE_REMOTE_SERDE="naive", LMCACHE_MAX_LOCAL_CPU_SIZE="0.25",
                   LMCACHE_SAVE_UNFULL_CHUNK="false", PYTHONHASHSEED="0", LMCACHE_LOG_LEVEL="DEBUG")
    log_file = args.out / (phase + ".log")
    print(f"P/D evaluation: {phase}", flush=True)
    with log_file.open("wb") as log:
        subprocess.run(command, env=env, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=240)
    return json.loads(result.read_text(encoding="utf-8")), log_file.read_text(encoding="utf-8", errors="replace")


def wait_cache(server, port):
    deadline = time.monotonic() + 35
    while time.monotonic() < deadline:
        require(server.poll() is None, "LMCache server exited during startup")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                return
        except (ConnectionError, TimeoutError):
            time.sleep(0.25)
    raise TimeoutError("LMCache server readiness timed out")


def validate(args, report, cache, server_log):
    checks = report["checks"]
    cold, cold_log = run_phase(args, "cold", {})
    prefill, prefill_log = run_phase(args, "prefill", {"prefix": cold["prefix"]}, cache)
    before = server_log.read_text(encoding="utf-8", errors="replace")
    decode, decode_log = run_phase(args, "decode", {"prefix": cold["prefix"],
                                                   "first_token": prefill["generated_tokens"]}, cache)
    after = server_log.read_text(encoding="utf-8", errors="replace")[len(before):]
    hits = re.findall(r"Retrieved (\d+) out of (\d+) required tokens", decode_log)
    imported = (PREFIX_TOKENS - 1) // BLOCK_SIZE * BLOCK_SIZE
    puts = before.count("time to store data:")
    gets = after.count("Time to get data:")
    chunks = imported // BLOCK_SIZE
    checks["kv_server"] = {"passed": puts == gets == chunks, "puts": puts, "gets": gets}
    checks["decode_import"] = {"passed": hits == [(str(imported), str(imported))] and
                              "LMCache hit tokens: 0" in prefill_log and "LMCache hit tokens:" not in cold_log,
                              "imported_tokens": [int(count) for count, _ in hits],
                              "decode_prompt_tokens": decode["prompt_tokens"]}
    split = prefill["generated_tokens"] + decode["generated_tokens"]
    checks["token_parity"] = {"passed": cold["generated_tokens"] == split, "cold": cold["generated_tokens"],
                               "split": split}
    phases = ((cold, cold_log), (prefill, prefill_log), (decode, decode_log))
    checks["gpu_execution"] = {"passed": len({result["pid"] for result, _ in phases}) == len(phases) and
                               all(result["gpu_processes"] and "Platform plugin metax is activated" in log
                                   for result, log in phases),
                               "processes": {name: result["gpu_processes"] for name, (result, _) in
                                             zip(("cold", "prefill", "decode"), phases)}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--phase", choices=("cold", "prefill", "decode"), help=argparse.SUPPRESS)
    parser.add_argument("--cache", type=int, help=argparse.SUPPRESS)
    parser.add_argument("--port", type=int, default=19143)
    args = parser.parse_args()
    args.model_dir = args.model_dir.resolve()
    if args.phase:
        run_engine(args)
        return 0

    args.out.mkdir(parents=True, exist_ok=False)
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    report = {"passed": False, "recorded_at": datetime.now(timezone.utc).isoformat(), "checks": {},
              "execution": "single_gpu_sequential_processes", "transport": "lmcache_tcp_loopback",
              "model": manifest["model"], "model_revision": manifest["revision"],
              "sources": {name: digest(MANIFEST.parent / name) for name in
                          ("evaluate_lmcache.py", "run_trial.py", "evaluate.py", MANIFEST.name)}}
    try:
        report["environment"] = preflight()
        report["environment"]["packages"]["lmcache"] = version("lmcache")
        require(report["environment"]["packages"]["lmcache"] == "0.3.9+maca3.3.0.204", "Unexpected LMCache wheel")
        verify_model(args.model_dir, manifest)
        report["checks"]["model_snapshot"] = {"passed": True, "files_verified": len(manifest["files"])}
        server_log = args.out / "kv-server.log"
        with server_log.open("wb") as log:
            server = subprocess.Popen([sys.executable, "-m", "lmcache.v1.server", "127.0.0.1",
                                       str(args.port), "cpu"], env={**os.environ, "LMCACHE_LOG_LEVEL": "DEBUG"},
                                      stdout=log, stderr=subprocess.STDOUT)
            try:
                wait_cache(server, args.port)
                validate(args, report, args.port, server_log)
            finally:
                if server.poll() is None:
                    server.terminate()
                    try:
                        server.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        server.kill()
                        server.wait()
        report["passed"] = all(check["passed"] for check in report["checks"].values())
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        report["error"] = str(error)
    finally:
        write_json(args.out / "evaluation.json", report)
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
