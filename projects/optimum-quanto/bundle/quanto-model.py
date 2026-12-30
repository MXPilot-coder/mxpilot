"""Compare FP32, uniform INT4, and a frozen mixed INT4/INT8 profile."""

import argparse
from collections import Counter
import gc
import json
import os
from pathlib import Path
import re
import subprocess

import torch
from optimum.quanto import freeze, qint4, qint8, quantization_map, quantize
from transformers import AutoModelForCausalLM, AutoTokenizer


def load_model(model_dir):
    return AutoModelForCausalLM.from_pretrained(
        model_dir, dtype=torch.float32, attn_implementation="eager", local_files_only=True,
    ).eval()


def applied_profile(model, mixed):
    attention = "model.layers.*.self_attn.*"
    if mixed:
        quantize(model, weights=qint8, include=attention)
        quantize(model, weights=qint4, include="model.layers.*.mlp.*")
    else:
        quantize(model, weights=qint4, exclude="lm_head")
    freeze(model)
    mappings = quantization_map(model)
    counts = dict(Counter(row["weights"] for row in mappings.values()))
    expected = {"qint4": 84, "qint8": 112} if mixed else {"qint4": 196}
    if counts != expected:
        raise ValueError(f"Quantized module inventory differs: {counts}")
    return counts


def compare(output, reference, names, gate):
    ref_id = reference.argmax(dim=1)
    observed = output.argmax(dim=1)
    candidates = output.topk(5).indices
    hits = candidates.eq(ref_id.unsqueeze(1)).any(dim=1).tolist()
    return {name: {"hits": sum(hits[start:end]), "required": gate,
                   "per_prompt": hits[start:end], "reference_ids": ref_id[start:end].tolist(),
                   "observed_ids": observed[start:end].tolist(), "passed": sum(hits[start:end]) >= gate}
            for name, start, end in names}


@torch.inference_mode()
def evaluate(args):
    previous = json.loads(args.original.read_text(encoding="utf-8"))
    holdout = json.loads(args.holdout.read_text(encoding="utf-8"))
    prompts = previous["prompts"] + holdout["prompts"]
    if len(previous["prompts"]) != 8 or len(holdout["prompts"]) != 8 or len(set(prompts)) != 16:
        raise ValueError("Predeclared prompt suites must contain eight disjoint inputs each")
    torch.set_num_threads(4)
    tokenizer = AutoTokenizer.from_pretrained(args.model, local_files_only=True, padding_side="left")

    def make_batch(text):
        batch = tokenizer(text, padding=True, return_tensors="pt")
        positions = (batch.attention_mask.long().cumsum(-1) - 1).clamp_min(0)
        return dict(batch), positions

    batches = [make_batch(text) for text in (prompts[:8], prompts[8:])]
    report = {"passed": False, "mode": "cpu_development_check" if args.cpu_only else "c500_validation",
              "framework": torch.__version__, "version_maca": getattr(torch.version, "maca", None),
              "reported_cuda": torch.version.cuda, "model": holdout["model"], "revision": holdout["revision"],
              "profiles": {}, "observed_inference_tokens": {"input_tokens": 0, "output_tokens": 0}}

    def logits(model, device):
        rows = []
        for batch, positions in batches:
            inputs = {key: tensor.to(device) for key, tensor in batch.items()}
            out = model(**inputs, position_ids=positions.to(device), logits_to_keep=1, use_cache=False).logits[:, -1]
            if not out.isfinite().all() or out.device.type != device:
                raise RuntimeError("Missing expected device logits or non-finite output")
            report["observed_inference_tokens"]["input_tokens"] += int(batch["attention_mask"].sum())
            rows.append(out.float().cpu())
        return torch.cat(rows)

    try:
        names = [("original", 0, 8), ("holdout", 8, 16)]
        reference = logits(load_model(args.model), "cpu")
        expected_ids = previous["reference_argmax_ids"]
        if len(expected_ids) != len(previous["prompts"]):
            raise ValueError("Frozen FP32 reference IDs do not match the original suite")
        report["frozen_reference_reproduced"] = reference[:8].argmax(dim=1).tolist() == expected_ids
        if not report["frozen_reference_reproduced"]:
            raise ValueError("Original FP32 reference differs")
        if not args.cpu_only:
            if torch.cuda.device_count() != 1 or torch.cuda.get_device_name(0) != "MetaX C500":
                raise RuntimeError("Exactly one visible MetaX C500 is required")
            report["device"] = torch.cuda.get_device_name(0)
            report["maca_sdk"] = Path("/opt/maca/Version.txt").read_text().strip()
            report["nvidia_unpack_registered"] = torch._C._dispatch_has_kernel_for_dispatch_key("quanto::unpack", "CUDA")
        for profile in ("int4", "attention_int8_mlp_int4"):
            model = load_model(args.model)
            counts = applied_profile(model, mixed=profile != "int4")
            expected = logits(model, "cpu")
            result = report["profiles"][profile] = {"modules": counts}
            observed = expected
            if not args.cpu_only:
                observed = logits(model.to("cuda"), "cuda")
                torch.cuda.synchronize()
                smi = subprocess.check_output(["mx-smi", "--show-process"], text=True, timeout=10)
                result["device_pid"] = os.getpid()
                result["device_process"] = bool(re.search(rf"\|\s*0\s+{os.getpid()}\s+.+?\s+[1-9]\d*\s*\|", smi))
                result["cpu_gpu_max_logit_abs_error"] = (expected - observed).abs().max().item()
                result["cpu_gpu_exact_argmax"] = expected.argmax(dim=1).equal(observed.argmax(dim=1))
            result["suites"] = compare(observed, reference, names, holdout["minimum_reference_top5_per_suite"])
            del model
            gc.collect()
            if not args.cpu_only:
                torch.cuda.empty_cache()
        candidate = report["profiles"]["attention_int8_mlp_int4"]
        report["int4_original_control_reproduced"] = report["profiles"]["int4"]["suites"]["original"]["hits"] == 5
        report["passed"] = report["int4_original_control_reproduced"] and all(row["passed"] for row in candidate["suites"].values())
        if not args.cpu_only:
            report["passed"] &= (
                not report["nvidia_unpack_registered"] and candidate["device_process"]
                and candidate["cpu_gpu_exact_argmax"]
                and candidate["cpu_gpu_max_logit_abs_error"] <= holdout["maximum_cpu_gpu_logit_error"]
            )
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as error:
        report["error"] = f"{type(error).__name__}: {error}"
    finally:
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return int(not report["passed"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("model", "original", "holdout", "out"):
        parser.add_argument(f"--{name}", required=True, type=Path)
    parser.add_argument("--cpu-only", action="store_true")
    raise SystemExit(evaluate(parser.parse_args()))
