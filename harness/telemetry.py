"""One append-only record per terminal run. Derived by the controller from recorded results; candidates cannot write it."""
import hashlib
import json
import math
import random
import statistics
import subprocess
import shutil

from .store import now

GAIN_THRESHOLD = 1.03  # same promotion threshold the runner already applies; the CI decides, not one sample


def gpu_snapshot():
    """Clock, power, temperature and throttle state around a GPU run; the environment fingerprint omits all of these."""
    if not shutil.which("mx-smi"):
        return None
    try:
        raw = subprocess.run(["mx-smi", "-j"], capture_output=True, text=True, timeout=10).stdout
        data = json.loads(raw[raw.index("{"):])
        key = next(k for k in data if ":" in k and isinstance(data[k], dict))
        gpu = data[key]
        power = sum(float(v) for v in (gpu.get("board_power", {}).get("power") or {}).values())
        sgpu = (gpu.get("sgpu_info") or [{}])[0]
        snapshot = {"at": now(), "xcore_mhz": (gpu.get("clocks", {}).get("XCORE") or {}).get("XCORE_CLK"),
                    "hotspot_c": float(gpu["hotspot"]), "board_power_w": round(power, 1), "utilization_pct": gpu.get("utilization"),
                    "sgpu_utilization": sgpu.get("utilization"), "sgpu_compute_quota_pct": sgpu.get("compute_quota")}
    except (OSError, ValueError, StopIteration, KeyError, subprocess.TimeoutExpired):
        return None
    try:
        text = subprocess.run(["mx-smi", "--show-clk-tr"], capture_output=True, text=True, timeout=10).stdout
        snapshot["throttle_active"] = sorted({line.split(":")[0].strip() for line in text.splitlines()
                                              if ":" in line and line.split(":")[1].strip() == "Active" and "Idle" not in line})
    except (OSError, subprocess.TimeoutExpired):
        snapshot["throttle_active"] = None
    return snapshot


def bootstrap_speedup(cases, seed, resamples=2000):
    """95% interval of the geometric-mean speedup, resampling paired trials within each case.
    Within-run only: repeated runs of identical code differed by up to 12.8%, so this under-states cross-run error."""
    usable = [c for c in cases if len(c.get("baseline_ms") or []) >= 5 and len(c.get("baseline_ms")) == len(c.get("candidate_ms") or [])]
    if not usable or len(usable) != len(cases):
        return None
    rng = random.Random(int(hashlib.sha256(seed.encode()).hexdigest()[:12], 16))
    samples = []
    for _ in range(resamples):
        ratios = []
        for case in usable:
            n = len(case["baseline_ms"])
            picks = [rng.randrange(n) for _ in range(n)]
            ratios.append(statistics.median(case["baseline_ms"][i] for i in picks) / statistics.median(case["candidate_ms"][i] for i in picks))
        samples.append(math.exp(statistics.fmean(math.log(r) for r in ratios)))
    samples.sort()
    return {"low": samples[int(.025 * resamples)], "high": samples[int(.975 * resamples) - 1], "resamples": resamples,
            "scope": "within-run paired bootstrap; does not capture run-to-run drift"}


def verdict(speedup, interval, correctness):
    if correctness is not True or speedup is None:
        return "not_measured"
    if interval is None:
        return "no_interval"
    if interval["low"] > GAIN_THRESHOLD:
        return "gain_candidate"  # still needs an independent repeat in a fresh process before it means anything
    if interval["high"] < 1.0:
        return "regression"
    return "no_gain"


def build(run, environment_fingerprint, evaluator, before, after, backfilled=False):
    from .failures import classify_error, domain_of
    result = run.get("result") or {}
    cases = result.get("cases") or []
    category = domain = None
    if run["status"] == "failed":
        category = classify_error(run.get("error") or "")[0]
        domain = domain_of(category)
    interval = bootstrap_speedup(cases, run["id"]) if run.get("mode") in ("gpu_benchmark", "gpu_triton", "gpu_candidate") else None
    evaluator_files = (evaluator or {}).get("before") or evaluator
    started, finished = run.get("started_at"), run.get("finished_at")
    seconds = None
    if started and finished:
        from datetime import datetime
        seconds = round((datetime.fromisoformat(finished) - datetime.fromisoformat(started)).total_seconds(), 1)
    requested = run.get("model")
    return {
        "id": "tel-" + run["id"], "run_id": run["id"], "created_at": now(), "backfilled": backfilled, "mode": run["mode"], "status": run["status"],
        "failure_category": category, "failure_domain": domain, "requested_model": requested,
        # The Codex path reports no observed model, so say so instead of copying the request.
        "observed_model": "unknown" if requested else None,
        "evaluator_sha256": hashlib.sha256(json.dumps(evaluator_files, sort_keys=True).encode()).hexdigest()[:16] if evaluator_files else None,
        "environment_fingerprint": (result.get("environment") or {}).get("fingerprint") or environment_fingerprint,
        "correctness": result.get("correctness"), "speedup": result.get("speedup"), "speedup_ci": interval,
        "verdict": verdict(result.get("speedup"), interval, result.get("correctness")),
        "cases": [{"case_id": c.get("case_id"), "candidate_median_ms": c.get("candidate_median_ms"), "baseline_median_ms": c.get("baseline_median_ms"),
                   "speedup": c.get("speedup"), "n": len(c.get("candidate_ms") or [])} for c in cases],
        "duration_seconds": seconds, "gpu_before": before, "gpu_after": after, "sweep_id": run.get("sweep_id"),
        "evidence_scope": "derived from recorded run; reviewed=false; not verified"}


def backfill(store, runtime):
    """Derive records for runs that finished before this module existed. Marked backfilled; GPU state was not captured."""
    created = 0
    for run in store.all("run"):
        if run["status"] in ("queued", "running") or store.get("telemetry", "tel-" + run["id"]):
            continue
        try:
            evaluator = json.loads((runtime / run["id"] / "evaluator-integrity.json").read_text())
        except (OSError, ValueError):
            evaluator = None
        store.put("telemetry", build(run, None, evaluator, None, None, backfilled=True))
        created += 1
    return created
