"""Exhaustive, model-free sweep of the finite rmsnorm-dsl-v1 space. Every point is a normal gpu_candidate run in a fresh process."""
import hashlib
import json
import math
import random
import statistics
import threading
import time
from contextlib import nullcontext

from .failures import Conflict
from .kernel_template import SPACE, candidate_hash
from .store import now

MAX_RUNS = 240


def all_configs():
    return [{"num_warps": w, "rows_per_program": r} for w in SPACE["num_warps"] for r in SPACE["rows_per_program"]]


def key(config):
    return f"w{config['num_warps']}r{config['rows_per_program']}"


def geomean(values):
    return math.exp(statistics.fmean(math.log(v) for v in values))


def spearman(a, b):
    """Rank correlation with average ranks for ties."""
    def ranks(values):
        order = sorted(range(len(values)), key=lambda i: values[i])
        out, i = [0.0] * len(values), 0
        while i < len(order):
            j = i
            while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
                j += 1
            for k in range(i, j + 1):
                out[order[k]] = (i + j) / 2 + 1
            i = j + 1
        return out
    ra, rb = ranks(a), ranks(b)
    ma, mb = statistics.fmean(ra), statistics.fmean(rb)
    da, db = sum((x - ma) ** 2 for x in ra), sum((y - mb) ** 2 for y in rb)
    return None if da == 0 or db == 0 else sum((x - ma) * (y - mb) for x, y in zip(ra, rb)) / math.sqrt(da * db)


def score_of(run):
    """Absolute candidate time (geometric mean over the cases), not the speedup ratio: the baseline drifts between runs."""
    result = run.get("result") or {}
    cases = result.get("cases") or []
    if run.get("status") != "completed" or result.get("correctness") is not True or not cases:
        return None
    return {"candidate_ms": geomean(c["candidate_median_ms"] for c in cases), "baseline_ms": geomean(c["baseline_median_ms"] for c in cases),
            "speedup": result.get("speedup")}


def failure_reason(run):
    """Last meaningful line of a failed run's error, enough to tell a hardware limit from a flaky run."""
    lines = [l.strip() for l in str((run or {}).get("error") or "").splitlines() if l.strip()]
    for line in reversed(lines):
        if "Error" in line or "FAILED" in line or "error" in line:
            return line[:240]
    return lines[-1][:240] if lines else None


def analyze(runs):
    """runs: [{config, round, repeat, run (run record)}]. Pure function so it can be replayed on stored data."""
    by_config = {}
    for item in runs:
        by_config.setdefault(key(item["config"]), {"config": item["config"], "rounds": {}, "failed": 0, "scores": [], "reasons": []})
        entry = by_config[key(item["config"])]
        score = score_of(item["run"])
        if score is None:
            entry["failed"] += 1
            reason = failure_reason(item["run"])
            if reason and reason not in entry["reasons"]:
                entry["reasons"].append(reason)
            continue
        entry["scores"].append(score["candidate_ms"])
        entry["rounds"].setdefault(item["round"], []).append(score["candidate_ms"])
    table = []
    for k, entry in sorted(by_config.items()):
        scores = entry["scores"]
        row = {"key": k, "config": entry["config"], "n": len(scores), "failed": entry["failed"], "median_ms": None, "min_ms": None,
               "max_ms": None, "relative_spread": None, "failure_reasons": entry["reasons"]}
        if scores:
            median = statistics.median(scores)
            row.update(median_ms=median, min_ms=min(scores), max_ms=max(scores),
                       relative_spread=(statistics.pstdev(scores) / statistics.fmean(scores)) if len(scores) > 1 else None)
        row["round_medians"] = {str(r): statistics.median(v) for r, v in sorted(entry["rounds"].items())}
        table.append(row)
    measured = [r for r in table if r["median_ms"] is not None]
    analysis = {"configs_measured": len(measured), "configs_total": len(table), "runs_total": len(runs),
                "runs_failed": sum(r["failed"] for r in table), "scope": "exploratory; recorded, not verified; single device slice"}
    if len(measured) < 4:
        return {**analysis, "table": table, "decision": "insufficient_data", "reason": "fewer than 4 configurations produced a valid measurement"}
    medians = [r["median_ms"] for r in measured]
    best = min(measured, key=lambda r: r["median_ms"])
    spreads = [r["relative_spread"] for r in measured if r["relative_spread"] is not None]
    sigma = statistics.median(spreads) if spreads else None  # typical within-config relative spread
    middle = statistics.median(medians)
    gap = middle / best["median_ms"] - 1
    if sigma is None:
        return {**analysis, "table": table, "best": {"key": best["key"], "config": best["config"], "median_ms": best["median_ms"]},
                "median_config_ms": middle, "gap_vs_median_config": middle / best["median_ms"] - 1, "sigma_relative": None, "top_tied_set": [],
                "decision": "insufficient_data", "reason": "one measurement per configuration: run-to-run noise cannot be estimated, so the gap to the best cannot be judged. Repeat each configuration at least twice."}
    top = [r["key"] for r in measured if r["median_ms"] <= best["median_ms"] * (1 + 2 * sigma)]
    rounds = sorted({r for item in runs for r in [item["round"]]})
    rho = None
    if len(rounds) >= 2:
        both = [r for r in measured if str(rounds[0]) in r["round_medians"] and str(rounds[1]) in r["round_medians"]]
        if len(both) >= 4:
            rho = spearman([r["round_medians"][str(rounds[0])] for r in both], [r["round_medians"][str(rounds[1])] for r in both])
    separable = sigma is not None and gap >= 2 * sigma
    if rho is not None and rho < 0.5:
        decision, reason = "noise_dominated", "rankings from independent rounds disagree (Spearman < 0.5); measured differences are not reproducible"
    elif not separable:
        decision, reason = "no_separation", "best configuration is within 2 sigma of the typical one; there is nothing to optimize inside this space"
    elif len(top) >= 8:
        decision, reason = "large_tie_set", "eight or more configurations are statistically tied with the best; any of them is fine"
    else:
        decision, reason = "table_lookup", "a small set is measurably better and reproducible; keep the measured table as the recommendation, no learner needed"
    return {**analysis, "table": table, "best": {"key": best["key"], "config": best["config"], "median_ms": best["median_ms"]},
            "median_config_ms": middle, "gap_vs_median_config": gap, "sigma_relative": sigma, "top_tied_set": top,
            "spearman_between_rounds": rho, "rounds": rounds, "decision": decision, "reason": reason,
            "champion_needs": "re-measure the best configuration in a fresh process before relying on it"}


class Sweeps:
    def __init__(self, runner):
        self.runner, self.store = runner, runner.store
        self.lock = threading.RLock()
        self.active, self.cancelled = None, set()
        for sweep in self.store.all("sweep"):
            if sweep["status"] == "running":
                self.store.update("sweep", sweep["id"], status="interrupted", finished_at=now())

    def start(self, repeats=3, rounds=2):
        if type(repeats) is not int or type(rounds) is not int or not 1 <= repeats <= 5 or not 1 <= rounds <= 3:
            raise ValueError("扫描预算：每轮重复 1–5 次，共 1–3 轮")
        configs = all_configs()
        total = len(configs) * repeats * rounds
        if total > MAX_RUNS:
            raise ValueError("扫描总次数超过上限")
        runner = self.runner
        with self.lock, getattr(runner, 'lock', nullcontext()):
            if self.active:
                raise Conflict("已有扫描在执行", code="sweep_active")
            if runner.active_id or runner.pending.unfinished_tasks or not runner.pending.empty():
                raise Conflict("GPU 槽正在执行或有排队任务；扫描需要独占设备，请等队列清空后再启动", code="gpu_busy")
            sweep = {"id": self.store.id("sweep"), "created_at": now(), "status": "running", "adapter": "rmsnorm-dsl-v1", "model": None,
                     "repeats": repeats, "rounds": rounds, "planned_runs": total, "submitted": 0, "completed": 0, "runs": [],
                     "environment_fingerprint": (runner.environment or {}).get("fingerprint"), "controller_sha256": runner.integrity(),
                     "notice": "穷举扫描：控制器按固定随机顺序评测全部配置，不调用模型。结果为 recorded，未审阅，不是 verified。"}
            self.store.put("sweep", sweep)
            self.active = sweep["id"]
        threading.Thread(target=self._run, args=(sweep,), daemon=True).start()
        return sweep

    def cancel(self, identity):
        sweep = self.store.get("sweep", identity)
        if not sweep:
            raise ValueError("扫描不存在")
        if sweep["status"] == "running":
            self.cancelled.add(identity)
            for item in sweep["runs"]:
                run = self.store.get("run", item["run_id"])
                if run and run["status"] in ("queued", "running"):
                    self.runner.cancel(run["id"])
        return self.store.get("sweep", identity)

    def _submit(self, sweep, config, rnd, repeat):
        proposal = {"config": config, "hypothesis": "穷举扫描：控制器按固定顺序评测有限配置空间，无模型参与。",
                    "migration_notes": "扫描点由控制器枚举，源码由受控模板渲染；不代表完整上游迁移。",
                    "regression_checks": ["16 组边界检查", "同设备交错计时", "评测器哈希前后一致"]}
        snapshot = {"id": "sweep-" + sweep["id"], "title": "rmsnorm-dsl-v1 穷举扫描", "url": None, "screening": {"categories": ["算子优化"], "gates": []}}
        return self.runner.submit({"mode": "gpu_candidate", "method": "rmsnorm", "candidate_id": snapshot["id"],
                                   "title": f"扫描 {sweep['id']} · {key(config)} · 轮 {rnd} 次 {repeat}", "sweep_id": sweep["id"],
                                   "sweep_round": rnd, "sweep_repeat": repeat}, candidate_snapshot=snapshot, agent_proposal=proposal)

    def _wait(self, sweep_id, run_id, deadline):
        while True:
            if sweep_id in self.cancelled:
                self.runner.cancel(run_id)
            run = self.store.get("run", run_id)
            if run["status"] not in ("queued", "running"):
                return run
            if time.monotonic() > deadline:
                self.runner.cancel(run_id)
            time.sleep(.5)

    def _run(self, sweep):
        sid, status, error = sweep["id"], "completed", None
        try:
            items = []
            for rnd in range(1, sweep["rounds"] + 1):
                for repeat in range(1, sweep["repeats"] + 1):
                    order = all_configs()
                    random.Random(int(hashlib.sha256(f"{sid}:{rnd}:{repeat}".encode()).hexdigest()[:12], 16)).shuffle(order)
                    items += [(config, rnd, repeat) for config in order]
            deadline = time.monotonic() + len(items) * 300
            for config, rnd, repeat in items:
                if sid in self.cancelled:
                    status = "cancelled"
                    break
                if sweep["controller_sha256"] != self.runner.integrity():
                    status, error = "blocked", "CONTROLLER_CHANGED: harness files changed during the sweep; results would mix evaluator versions"
                    break
                run = self._submit(sweep, config, rnd, repeat)
                sweep["runs"].append({"run_id": run["id"], "config": config, "round": rnd, "repeat": repeat, "candidate_hash": candidate_hash(config)})
                sweep["submitted"] = len(sweep["runs"])
                self.store.update("sweep", sid, runs=sweep["runs"], submitted=sweep["submitted"])
                done = self._wait(sid, run["id"], deadline)
                sweep["completed"] += 1 if done["status"] == "completed" else 0
                self.store.update("sweep", sid, completed=sweep["completed"])
            records = [{**item, "run": self.store.get("run", item["run_id"])} for item in sweep["runs"]]
            analysis = analyze([r for r in records if r["run"]])
            self.store.update("sweep", sid, status=status, error=error, analysis=analysis, finished_at=now())
        except Exception as exc:
            self.store.update("sweep", sid, status="failed", error=str(exc)[:600], finished_at=now())
        finally:
            with self.lock:
                self.active = None
                self.cancelled.discard(sid)
