"""Verify the LitServe C500 patch on a frozen Banking77 ticket-routing slice."""

import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sys

import pyarrow.parquet as pq
from transformers import AutoTokenizer


def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def sample(data, plan):
    table = pq.read_table(data)
    metadata = json.loads(table.schema.metadata[b"huggingface"])
    label_names = metadata["info"]["features"]["label"]["names"]
    categories = plan["categories"]
    groups = {category["label"]: [] for category in categories}
    for index, row in enumerate(table.to_pylist()):
        label = label_names[row["label"]]
        if label in groups:
            ticket = row["text"]
            digest = hashlib.sha256(ticket.encode()).hexdigest()
            groups[label].append((len(ticket.split()), digest, index, ticket))
    requested = plan["samples_per_category"]
    selected = []
    for category in categories:
        rows = sorted(groups[category["label"]])
        if len(rows) < requested:
            raise ValueError("Incomplete test split")
        selected.append([(category["key"], rows[k * len(rows) // (requested + 1)]) for k in range(1, requested + 1)])
    return [sample for split in zip(*selected) for sample in split]


def load_litserve_evaluator(path):
    spec = importlib.util.spec_from_file_location("litserve_reference", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("plan", "data", "model", "fixture", "patch", "original", "patched", "existing-evaluator", "out"):
        parser.add_argument("--"+argument, type=Path, required=True)
    args = parser.parse_args()
    plan = json.loads(args.plan.read_text(encoding="utf-8"))
    fixture = json.loads(args.fixture.read_text(encoding="utf-8"))
    if sha(args.data) != plan["dataset"]["test_parquet_sha256"] or sha(args.fixture) != plan["base_fixture_sha256"]:
        raise ValueError("Frozen dataset or fixture SHA-256 differs")
    if sha(args.patch) != plan["patch_sha256"] or plan["project_commit"] != fixture["commit"]:
        raise ValueError("Frozen patch or source identity differs")
    if any(sha(args.model / name) != checksum for name, checksum in fixture["assets"].items()):
        raise ValueError("Pinned model assets differ")

    tokenizer = AutoTokenizer.from_pretrained(args.model, local_files_only=True)
    choices = [row["key"] for row in plan["categories"]]
    token_choices = [tokenizer.encode(" " + choice, add_special_tokens=False) for choice in choices]
    if any(len(ids) != 1 for ids in token_choices) or len(set(ids[0] for ids in token_choices)) != len(choices):
        raise RuntimeError("Classifier expects distinct single-token options")
    ids = [tokens[0] for tokens in token_choices]
    samples = sample(args.data, plan)
    if len(samples) != plan["num_requests"]:
        raise RuntimeError("Unexpected frozen sample count")
    legend = "\n".join(row["key"] + ". " + row["meaning"] for row in plan["categories"])
    payloads = [{"text": "Classify this bank customer support request into one of the four categories.\n" + legend +
                 "\nCustomer request: " + fields[3] + "\nAnswer:", "logit_ids": ids} for _, fields in samples]

    referee = load_litserve_evaluator(args.existing_evaluator)
    original, patched, hidden = referee.probe(args.original), referee.probe(args.patched), referee.probe(args.patched, hidden=True)
    cpu, cpu_bad, _, _ = referee.run_worker(args, "cpu", payloads)
    gpu, gpu_bad, recovery, smi = referee.run_worker(args, "auto", payloads)
    pairs = []
    for sample_row, cpu_result, gpu_result in zip(samples, cpu, gpu):
        truth, (_, digest, index, _) = sample_row
        cpu_code, cpu_row = cpu_result
        gpu_code, gpu_row = gpu_result
        if cpu_code == gpu_code == 200 and cpu_row["logit_ids"] == gpu_row["logit_ids"] == ids:
            cpu_label = choices[max(range(len(ids)), key=cpu_row["logits"].__getitem__)]
            gpu_label = choices[max(range(len(ids)), key=gpu_row["logits"].__getitem__)]
            error = max(abs(left - right) for left, right in zip(cpu_row["logits"], gpu_row["logits"]))
        else:
            cpu_label, gpu_label, error = None, None, None
        pairs.append({"index": index, "input_sha256": digest, "truth": truth, "cpu": cpu_label, "c500": gpu_label,
                      "max_logit_abs_error": error, "http": [cpu_code, gpu_code]})
    gpu_rows = [row for code, row in gpu if code == 200]
    pids = {row["worker_pid"] for row in gpu_rows}
    hit = sum(row["c500"] == row["truth"] for row in pairs)
    checks = {
        "core": original["auto"] == ["cpu", 1] and patched["auto"] == ["cuda", 1] and patched["device"] == fixture["device"]
        and patched["framework"] == fixture["framework"] and len(gpu_rows) == len(samples) and bool(pids)
        and all(row["tensor_device"] == row["model_device"] == "cuda:0" for row in gpu_rows)
        and all(re.search(r"\|\s+0\s+" + str(pid) + r"\s", smi) for pid in pids),
        "workload": hit / len(samples) >= plan["minimum_accuracy"] and all(
            row["max_logit_abs_error"] is not None and row["cpu"] == row["c500"]
            and row["max_logit_abs_error"] <= plan["max_logit_abs_error"] for row in pairs)
        and any(row["batch_size"] > 1 and row["batch_width"] > row["input_tokens"] for row in gpu_rows),
        "negative": hidden["runtime_count"] == 0 and hidden["auto"] == ["cpu", 1]
        and cpu_bad == gpu_bad == [422, 422] and recovery[0] == 200 and gpu[0][0] == 200
        and recovery[1]["tensor_device"] == "cuda:0" and recovery[1]["token_id"] == gpu[0][1]["token_id"],
    }
    receipt = {"task_id":plan["task_id"], "attempt":plan["attempt"], "plan_sha256":sha(args.plan),
               "evaluator_sha256":sha(Path(__file__)), "model":fixture["model"], "maca_version":fixture["maca"],
               "framework":patched["framework"], "device":patched["device"], "visible_vram_bytes":patched["visible_vram_bytes"],
               "checks":{name:{"passed":passed} for name, passed in checks.items()}, "passed":all(checks.values()),
               "accuracy":hit / len(samples), "correct":hit, "samples":len(samples), "pairs":pairs,
               "hardware_processes":sorted(pids), "original_probe":original,"patched_probe":patched,"hidden_probe":hidden}
    args.out.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"checks": checks, "correct": hit, "total": len(samples)}), flush=True)
    return int(not receipt["passed"])


if __name__ == "__main__":
    raise SystemExit(main())
