"""Controller-owned evaluator. Candidate agents must not edit this file."""
import argparse
import hashlib
import importlib.metadata
import json
import platform
import random
import re
import shutil
import statistics
import subprocess
import time
from datetime import datetime, timezone


def emit(stage, message):
    print(json.dumps({"stage": stage, "message": message}, ensure_ascii=False), flush=True)


def environment():
    packages = {}
    for name in ["torch", "transformers", "vllm", "sglang", "triton", "flash_attn", "flashinfer", "tilelang"]:
        try:
            packages[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            packages[name] = None
    out = {"python": platform.python_version(), "os": platform.system(), "packages": packages,
           "captured_at": datetime.now(timezone.utc).isoformat(), "devices": [], "maca": None,
           "driver": None, "codex_installed": bool(shutil.which("codex"))}
    if shutil.which("mx-smi"):
        try:
            text = subprocess.run(["mx-smi"], capture_output=True, text=True, timeout=15).stdout
            for key, pattern in [("maca", r"MACA Version:\s*([\w.]+)"), ("driver", r"Driver Version:\s*([\w.]+)")]:
                match = re.search(pattern, text)
                out[key] = match.group(1) if match else None
        except (OSError, subprocess.TimeoutExpired):
            pass
    try:
        import torch
        out["cuda_namespace"] = torch.version.cuda
        if torch.cuda.is_available():
            for i in range(torch.cuda.device_count()):
                p = torch.cuda.get_device_properties(i)
                out["devices"].append({"index": i, "name": p.name, "memory_gib": round(p.total_memory / 2**30, 2),
                                       "capability": list(torch.cuda.get_device_capability(i))})
    except Exception as exc:
        out["probe_error"] = type(exc).__name__ + ": " + str(exc)[:240]
    stable = {k: v for k, v in out.items() if k not in ["captured_at", "probe_error"]}
    out["fingerprint"] = hashlib.sha256(json.dumps(stable, sort_keys=True).encode()).hexdigest()[:16]
    out["is_metax"] = any("metax" in d["name"].lower() for d in out["devices"])
    return out


def lookup(tokens, n=3, limit=4):
    """Find a past suffix and return its continuation, without reading future tokens."""
    for width in range(min(n, len(tokens)), 0, -1):
        suffix = tokens[-width:]
        for start in range(len(tokens) - width - 1, -1, -1):
            if tokens[start:start + width] == suffix:
                return tokens[start + width:min(start + width + limit, len(tokens))]
    return []


def target_next(tokens, seed):
    # Synthetic deterministic target: tests algorithm semantics, not a real LLM.
    position = len(tokens)
    return ((position % 7) + seed) % 23 if position % 19 else (seed + position) % 23


def cpu_smoke():
    emit("environment", "CPU 演练；不产生 C500 或 LLM 性能结论")
    checks, accepted, proposed, rounds = [], 0, 0, 0
    for seed in range(24):
        prompt = [target_next(list(range(i)), seed) for i in range(35)]
        stock = prompt[:]
        for _ in range(128):
            stock.append(target_next(stock, seed))
        candidate = prompt[:]
        while len(candidate) < len(stock):
            draft = lookup(candidate)
            proposed += len(draft)
            for token in draft:
                if len(candidate) >= len(stock) or token != target_next(candidate, seed):
                    break
                candidate.append(token)
                accepted += 1
            if len(candidate) < len(stock):
                candidate.append(target_next(candidate, seed))
            rounds += 1
        checks.append({"seed": seed, "tokens": 128, "matches": stock == candidate})
    emit("correctness", "24 组独立 seed 的逐 token 对照完成")
    assert all(x["matches"] for x in checks), "TOKEN_MISMATCH"
    emit("evidence", "保存合成目标的查找、接受与回退记录；速度指标留空")
    return {"scope": "workflow-only", "correctness": True, "checks": checks, "tokens_checked": 3072,
            "accepted_draft_tokens": accepted, "proposed_draft_tokens": proposed, "verification_rounds": rounds,
            "speedup": None, "reviewed": False, "evidence_status": "recorded",
            "conclusion": "合成目标下 token 一致。仅验证流程；未运行真实 LLM，也不代表 C500 推理性能。"}


def percentile(samples, p):
    return sorted(samples)[min(len(samples)-1, int((len(samples)-1)*p))]


def gpu_benchmark(use_triton=False, candidate_fn=None):
    env = environment()
    if not env["is_metax"]:
        raise RuntimeError("METAX_UNAVAILABLE: 需要真实沐曦设备；未回退到 CPU 或 NVIDIA")
    import torch
    import torch.nn.functional as F
    torch.manual_seed(42)
    emit("environment", f"{env['devices'][0]['name']} · 可见显存 {env['devices'][0]['memory_gib']} GiB · {env['fingerprint']}")
    if not hasattr(F, "rms_norm"):
        raise RuntimeError("MISSING_API: torch.nn.functional.rms_norm")
    if use_triton and candidate_fn is None:
        from triton_rmsnorm import rmsnorm as triton_rmsnorm
        emit("build", "加载不含 PTX 与固定 warp-size 假设的 Triton RMSNorm，使用本机 MetaX Triton 编译")
    cases = []
    shapes = [(256, 1024), (1024, 4096), (2048, 4096)]
    for shape in shapes:
        x = torch.randn(shape, dtype=torch.float16, device="cuda")
        eps = 1e-6
        def baseline():
            f = x.float()
            return (f * torch.rsqrt(f.square().mean(-1, keepdim=True) + eps)).to(x.dtype)
        def candidate():
            return candidate_fn(x) if candidate_fn is not None else triton_rmsnorm(x) if use_triton else F.rms_norm(x.float(), (shape[-1],), eps=eps).to(x.dtype)
        ref, got = baseline(), candidate()
        torch.cuda.synchronize()
        error = float((ref.float()-got.float()).abs().max().item())
        correct = bool(torch.allclose(ref, got, atol=0.01, rtol=0.01))
        if not correct:
            raise RuntimeError(f"CORRECTNESS_FAILED: RMSNorm {shape}, max_abs_error={error}")
        emit("correctness", f"RMSNorm {shape[0]} × {shape[1]} · FP16 · 最大绝对误差 {error:.6f}")
        for _ in range(10):
            baseline(); candidate()
        torch.cuda.synchronize()
        raw = {"baseline_ms": [], "candidate_ms": []}
        # Alternating order reduces systematic thermal/clock drift.
        for trial in range(30):
            order = [("baseline_ms", baseline), ("candidate_ms", candidate)]
            if trial % 2:
                order.reverse()
            for key, fn in order:
                torch.cuda.synchronize()
                start = time.perf_counter_ns()
                result = fn()
                torch.cuda.synchronize()
                raw[key].append((time.perf_counter_ns()-start)/1e6)
                del result
        bm, cm = statistics.median(raw["baseline_ms"]), statistics.median(raw["candidate_ms"])
        cases.append({"case_id": f"rmsnorm-f16-{shape[0]}x{shape[1]}", "shape": list(shape), "dtype": "float16",
                      "seed": 42, "eps": eps, "atol": 0.01, "rtol": 0.01, "correctness": correct,
                      "max_abs_error": error, "warmup": 10, "iterations": 30, **raw,
                      "baseline_median_ms": bm, "candidate_median_ms": cm,
                      "baseline_p95_ms": percentile(raw["baseline_ms"], .95),
                      "candidate_p95_ms": percentile(raw["candidate_ms"], .95), "speedup": bm/cm})
        emit("timing", f"{shape} · expression {bm:.4f} ms / {'Triton' if use_triton else 'native'} {cm:.4f} ms · {bm/cm:.3f}×")
    emit("evidence", "全部计时样本与环境指纹已保存；结果等待审阅")
    return {"scope": "measured-gpu", "environment": env, "correctness": True, "cases": cases,
            "baseline": "PyTorch RMSNorm FP32-accumulation expression", "candidate": "MetaX Triton RMSNorm port" if use_triton else "PyTorch F.rms_norm on float32, cast to FP16",
            "timing": "synchronized host wall time; alternating A/B order; allocations included",
            "speedup": statistics.geometric_mean(c["speedup"] for c in cases), "reviewed": False,
            "evidence_status": "recorded", "conclusion": "同机同栈 RMSNorm 相对计时。不是新 kernel、LLM 吞吐或端到端推测解码收益。"}


def gpu_candidate(config_path, source_path):
    from pathlib import Path
    import importlib.util
    from kernel_template import validate_config, render_candidate, candidate_hash
    config = validate_config(json.loads(Path(config_path).read_text()))
    source = Path(source_path)
    if source.read_text() != render_candidate(config):
        raise RuntimeError("CANDIDATE_CONTRACT: source differs from controller template")
    spec = importlib.util.spec_from_file_location("mxpilot_candidate", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    env = environment()
    if not env['is_metax']:
        raise RuntimeError('METAX_UNAVAILABLE: candidate requires a real MetaX device')
    import torch
    checks = []
    for rows, columns in [(1, 17), (3, 513), (7, 1025), (9, 4095)]:
        for seed in [7, 41]:
            torch.manual_seed(seed)
            x = torch.randn((rows, columns), dtype=torch.float16, device='cuda')
            for distribution in ['random', 'zero']:
                if distribution == 'zero':
                    x.zero_()
                f = x.float()
                expected = (f * torch.rsqrt(f.square().mean(-1, keepdim=True) + 1e-6)).to(x.dtype)
                actual = module.rmsnorm(x)
                torch.cuda.synchronize()
                correct = bool(torch.allclose(expected, actual, atol=.01, rtol=.01))
                checks.append({'shape': [rows, columns], 'seed': seed, 'distribution': distribution, 'correctness': correct})
                if not correct:
                    raise RuntimeError(f'CORRECTNESS_FAILED: candidate masked boundary {rows}x{columns}, seed={seed}, {distribution}')
    emit('correctness', '16 组不规则 shape / 多 seed / 零输入边界回归通过')
    result = gpu_benchmark(use_triton=True, candidate_fn=module.rmsnorm)
    result['boundary_checks'] = checks
    result['candidate'] = 'Controller-generated MetaX Triton RMSNorm · finite launch/layout DSL'
    result['port'] = {'config': config, 'source_sha256': candidate_hash(config), 'adapter': 'rmsnorm-dsl-v1'}
    result['conclusion'] = '受限 RMSNorm 候选完成本机正确性与计时；不是关联上游仓库的完整迁移或端到端 LLM 复现。'
    return result


def gpu_triton():
    result = gpu_benchmark(use_triton=True)
    result["conclusion"] = "Triton RMSNorm 在当前 C500 环境完成编译、正确性与计时；收益仅相对本轮 PyTorch 表达式基线，不代表优于厂商最优实现或端到端 LLM 加速。"
    result["port"] = {"language": "Triton", "backend": "installed MetaX Triton", "source": "harness/triton_rmsnorm.py",
                      "source_sha256": hashlib.sha256(__import__('pathlib').Path(__file__).with_name('triton_rmsnorm.py').read_bytes()).hexdigest(),
                      "constraints": ["2D contiguous FP16", "no affine weight", "FP32 accumulation", "epsilon=1e-6"]}
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["environment", "cpu_smoke", "gpu_benchmark", "gpu_triton", "gpu_candidate", "gpu_llm", "gpu_rope"])
    parser.add_argument("--output", required=True)
    parser.add_argument("--candidate-config")
    parser.add_argument("--candidate-source")
    parser.add_argument("--task")
    args = parser.parse_args()
    if args.mode == "gpu_llm":
        from llm_benchmark import benchmark
        task = json.loads(__import__('pathlib').Path(args.task).read_text())
        result = benchmark(task['asset'], task['llm_profile'], emit, task.get('prompt_suite'),
                           __import__('pathlib').Path(args.output).with_name('failure-evidence.json'))
    elif args.mode == "gpu_rope":
        from rope import benchmark
        task = json.loads(__import__('pathlib').Path(args.task).read_text())
        result = benchmark(task['rope_config'], emit)
    else:
        result = gpu_candidate(args.candidate_config, args.candidate_source) if args.mode == "gpu_candidate" else globals()[args.mode]()
    with open(args.output, "w") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    emit("complete", "环境快照已保存" if args.mode == "environment" else "实验完成，原始证据已落盘")
