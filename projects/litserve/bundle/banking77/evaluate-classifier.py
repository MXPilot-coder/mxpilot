"""Compare LitServe CPU and C500 routing with the Banking77 classifier."""

import argparse
import json
from pathlib import Path
import re

banking = __import__("evaluate-banking77")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("plan", "data", "model", "fixture", "patch", "original", "patched", "existing-evaluator", "out"):
        parser.add_argument("--"+argument, type=Path, required=True)
    args = parser.parse_args()
    plan = json.loads(args.plan.read_text(encoding="utf-8"))
    args.fixture = args.plan
    if banking.sha(args.data) != plan["dataset"]["test_parquet_sha256"] or banking.sha(args.patch) != plan["patch_sha256"]:
        raise ValueError("Frozen dataset or patch differs")
    if any(banking.sha(args.model / filename) != digest for filename, digest in plan["model"]["files"].items()):
        raise ValueError("Frozen classifier assets differ")
    labels = {row["key"]: row["label"] for row in plan["categories"]}
    samples = banking.sample(args.data, plan)
    if len(samples) != plan["num_requests"]:
        raise ValueError("Unexpected frozen sample count")
    payloads = [{"text": fields[3]} for _, fields in samples]
    worker = banking.load_litserve_evaluator(args.existing_evaluator)
    # Use the reviewed worker launcher with this trial's serving entry point.
    worker.__file__ = __file__
    original, patched, hidden = worker.probe(args.original), worker.probe(args.patched), worker.probe(args.patched, hidden=True)
    cpu, cpu_bad, _, _ = worker.run_worker(args, "cpu", payloads)
    gpu, gpu_bad, recovery, smi = worker.run_worker(args, "auto", payloads)
    pairs = []
    for sample, cpu_reply, gpu_reply in zip(samples, cpu, gpu):
        key, (_, digest, index, _) = sample
        cpu_code, cpu_row = cpu_reply
        gpu_code, gpu_row = gpu_reply
        valid = cpu_code == gpu_code == 200 and len(cpu_row["logits"]) == len(gpu_row["logits"]) == 77
        error = max(abs(a - b) for a, b in zip(cpu_row["logits"], gpu_row["logits"])) if valid else None
        pairs.append({"index": index, "input_sha256": digest, "truth": labels[key], "cpu": cpu_row.get("label"),
                      "c500": gpu_row.get("label"), "max_logit_abs_error": error, "http": [cpu_code, gpu_code]})
    gpu_rows = [row for status, row in gpu if status == 200]
    pids = {row["worker_pid"] for row in gpu_rows}
    hits = sum(row["truth"] == row["c500"] for row in pairs)
    checks = {
        "core": original["auto"] == ["cpu", 1] and patched["auto"] == ["cuda", 1]
        and patched["device"] == "MetaX C500" and patched["framework"] == "2.8.0+metax3.3.0.2"
        and len(gpu_rows) == len(samples) and all(row["tensor_device"] == row["model_device"] == "cuda:0" for row in gpu_rows)
        and all(re.search(r"\|\s+0\s+" + str(pid) + r"\s", smi) for pid in pids),
        "workload": hits / len(samples) >= plan["minimum_accuracy"] and all(
            row["max_logit_abs_error"] is not None and row["cpu"] == row["c500"]
            and row["max_logit_abs_error"] <= plan["max_logit_abs_error"] for row in pairs)
        and any(1 < row["batch_size"] <= plan["max_batch_size"] and row["batch_width"] > row["input_tokens"] for row in gpu_rows),
        "negative": hidden["runtime_count"] == 0 and hidden["auto"] == ["cpu", 1]
        and cpu_bad == gpu_bad == [422, 422] and recovery[0] == 200 and gpu[0][0] == 200
        and recovery[1]["tensor_device"] == "cuda:0" and recovery[1]["label"] == gpu[0][1]["label"],
    }
    result = {"task_id":plan["task_id"], "attempt":plan["attempt"], "plan_sha256":banking.sha(args.plan),
              "evaluator_sha256":banking.sha(Path(__file__)), "model":plan["model"]["url"], "maca_version":"3.3.0.15",
              "framework":patched["framework"], "device":patched["device"], "visible_vram_bytes":patched["visible_vram_bytes"],
              "checks":{name:{"passed":passed} for name, passed in checks.items()}, "passed":all(checks.values()),
              "accuracy":hits / len(samples), "correct":hits, "samples":len(samples), "pairs":pairs,
              "hardware_processes":sorted(pids), "original_probe":original, "patched_probe":patched, "hidden_probe":hidden}
    args.out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"checks": checks, "correct": hits, "total": len(samples)}), flush=True)
    return int(not result["passed"])


if __name__ == "__main__":
    raise SystemExit(main())
