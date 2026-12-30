"""Run distinct Prefill and Decode executables for a fixed C500 continuation trial."""

import argparse
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import re
import subprocess

import torch
from safetensors.torch import load_file, save_file
from transformers import AutoTokenizer, DynamicCache

from replay import QwenConsumer, cache_to_cpu, check_bound, visibility


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(8 * 1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def process_evidence(directory, stage):
    smi = subprocess.check_output(["mx-smi"], text=True, timeout=12)
    (directory / (stage + "-mx-smi.txt")).write_text(smi, encoding="utf-8")
    return {"pid": os.getpid(), "name": torch.cuda.get_device_name(),
            "pid_seen": bool(re.search(r"\|\s+0\s+" + str(os.getpid()) + r"\s", smi)),
            "maca": Path("/opt/maca/Version.txt").read_text().strip(), "torch": torch.__version__,
            "transformers": importlib.metadata.version("transformers")}


def safe_load(folder, paths):
    if any(digest(folder / file) != value for file, value in paths.items()):
        raise ValueError("KV handoff SHA-256 differs")
    return {file: load_file(folder / file) for file in paths}


def logical_mask_check():
    query = torch.arange(9)
    key = torch.arange(9)
    reference = torch.tensor([[max(4, 3, q - 2) <= k <= q for k in range(9)] for q in range(9)])
    return bool(torch.equal(visibility(query, key, 3, 4, 3), reference))


def prefill(args, plan, model):
    tokenizer = AutoTokenizer.from_pretrained(args.model, local_files_only=True)
    manifest = {"plan_sha256": digest(args.plan), "cases": []}
    for case in plan["cases"]:
        folder = args.out / case["id"]
        folder.mkdir()
        ids = tokenizer.encode(plan["documents"][case["document"]], add_special_tokens=False)
        size = case["prompt_tokens"]
        ids = (ids * ((size + len(ids) - 1) // len(ids)))[:size]
        tokens = torch.tensor([ids], device="cuda")
        positions = torch.arange(size, device="cuda")
        state = model.produce(tokens)
        producer = cache_to_cpu(state.past_key_values, model.depth)
        save_file(producer, folder / "producer.safetensors")
        start = max(0, size - plan["keep_tokens"])
        for mode, first in (("mask", 0), ("compact", start)):
            cache = DynamicCache(config=model.model.config)
            logits = model.consume(state.last_hidden_state[:, first:], positions[first:], positions[first:], cache,
                                   plan["window_size"], start)
            layer = cache.layers[model.depth]
            save_file({"key": layer.keys.contiguous().cpu(), "value": layer.values.contiguous().cpu(),
                       "logits": logits.contiguous().cpu()}, folder / (mode + ".safetensors"))
        artefacts = {name: digest(folder / name) for name in ("producer.safetensors", "mask.safetensors", "compact.safetensors")}
        manifest["cases"].append({**case, "absolute_start": start, "token_ids": ids, "artifacts": artefacts})
    manifest["prefill"] = process_evidence(args.out, "prefill")
    write(args.out / "handoff.json", manifest)


def decode_mode(model, plan, case, saved, mode):
    size, rollback = case["prompt_tokens"], case["rollback"]
    start = case["absolute_start"]
    first = start if mode == "compact" else 0
    consumer = saved[mode + ".safetensors"]
    producer = saved["producer.safetensors"]
    restored = {name: tensor[:, :, :size - rollback].contiguous() for name, tensor in producer.items()}
    for prefix, name in (("k", "key"), ("v", "value")):
        restored[prefix + str(model.depth)] = consumer[name][:, :, :size - rollback - first].contiguous()
    cache = model.restore(restored, model.depth + 1)

    def step(token, index):
        tokens = torch.tensor([[token]], device="cuda")
        positions = torch.tensor([index], device="cuda")
        keys = torch.arange(first, index + 1, device="cuda")
        state = model.produce(tokens, cache)
        return model.consume(state.last_hidden_state, positions, keys, cache, plan["window_size"], start)

    logits = consumer["logits"].to("cuda")
    for index in range(size - rollback, size):
        logits = step(case["token_ids"][index], index)
    boundary_error = float((logits.cpu() - consumer["logits"]).abs().max())
    trace, tokens = [], []
    for offset in range(plan["new_tokens"]):
        trace.append(logits.cpu())
        token = int(logits.argmax())
        tokens.append(token)
        if offset + 1 < plan["new_tokens"]:
            logits = step(token, size + offset)
    return tokens, torch.stack(trace), boundary_error


def decode(args, plan, model):
    manifest = json.loads((args.out / "handoff.json").read_text(encoding="utf-8"))
    if manifest["plan_sha256"] != digest(args.plan):
        raise ValueError("The Prefill manifest is bound to a different plan")
    cases = []
    negative = {}
    for label, bound, rollback in (("too_short", plan["keep_tokens"] - 1, 0),
                                   ("rollback_overflow", plan["keep_tokens"], plan["max_backtrack"] + 1)):
        try:
            check_bound(plan["window_size"], bound, plan["max_backtrack"], rollback)
        except ValueError:
            negative[label] = True
    for case in manifest["cases"]:
        folder = args.out / case["id"]
        saved = safe_load(folder, case["artifacts"])
        full, compact = saved["mask.safetensors"], saved["compact.safetensors"]
        prefill_error = float((full["logits"] - compact["logits"]).abs().max())
        mask_tokens, mask_trace, mask_error = decode_mode(model, plan, case, saved, "mask")
        tokens, trace, compact_error = decode_mode(model, plan, case, saved, "compact")
        decoding_error = float((mask_trace - trace).abs().max())
        full_rows, compact_rows = full["key"].shape[-2], compact["key"].shape[-2]
        max_error = max(prefill_error, decoding_error, mask_error, compact_error)
        ok = mask_tokens == tokens and max_error <= plan["max_abs_logit_error"] and full_rows == case["prompt_tokens"] and compact_rows == min(full_rows, plan["keep_tokens"])
        cases.append({"id": case["id"], "prompt_tokens": full_rows, "compact_rows": compact_rows, "rollback": case["rollback"],
                      "full_tokens": mask_tokens, "compact_tokens": tokens, "prefill_error": prefill_error,
                      "decode_error": decoding_error, "mask_replay_error": mask_error, "compact_replay_error": compact_error,
                      "producer_layers": model.depth, "passed": ok})
        if "wrong_hash" not in negative:
            try:
                safe_load(folder, {"compact.safetensors": "0" * 64})
            except ValueError:
                negative["wrong_hash"] = True
    current = process_evidence(args.out, "decode")
    processes = [manifest["prefill"], current]
    runtime = current["pid"] != processes[0]["pid"] and all(
        item["pid_seen"] and item["name"] == "MetaX C500" and item["maca"] == "Version:3.3.0.15" and
        item["torch"] == "2.8.0+metax3.3.0.2" and item["transformers"] == "4.57.3" for item in processes
    )
    passed = all(case["passed"] for case in cases) and len(cases) == len(plan["cases"]) and runtime and len(negative) == 3 and logical_mask_check()
    receipt = {"task_id": plan["task_id"], "plan_sha256": digest(args.plan), "model": plan["model"],
               "source_commit": plan["source_commit"], "runtime_passed": runtime, "processes": processes,
               "cases": cases, "negative_controls": negative, "visibility_reference_passed": logical_mask_check(), "passed": passed}
    write(args.out / "evaluation.json", receipt)
    print(json.dumps(receipt), flush=True)
    return 0 if passed else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("prefill", "decode"))
    for key in ("plan", "model", "out"):
        parser.add_argument("--" + key, type=Path, required=True)
    args = parser.parse_args()
    plan = json.loads(args.plan.read_text(encoding="utf-8"))
    for case in plan["cases"]:
        check_bound(plan["window_size"], plan["keep_tokens"], plan["max_backtrack"], case["rollback"])
    if any(digest(args.model / name) != checksum for name, checksum in plan["files"].items()):
        raise ValueError("Pinned model snapshot SHA-256 differs")
    torch.set_num_threads(4)
    torch.backends.cuda.matmul.allow_tf32 = False
    with torch.inference_mode():
        model = QwenConsumer(args.model)
        if args.stage == "prefill":
            prefill(args, plan, model)
            return 0
        return decode(args, plan, model)


if __name__ == "__main__":
    raise SystemExit(main())
