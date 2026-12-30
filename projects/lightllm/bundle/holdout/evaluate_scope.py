"""Run the pinned LightLLM port on the shared SQuAD slice and a CPU reference."""

import argparse
import hashlib
import json
from pathlib import Path

import torch
from transformers import AutoTokenizer

from lightllm_http import capture, ids, reference, sha
from squad_slice import fixtures, normalized


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("model", "plan", "source", "dataset", "out"):
        parser.add_argument("--" + name, type=lambda value: Path(value).resolve(), required=True)
    args = parser.parse_args()
    plan = json.loads(args.plan.read_bytes())
    assert sha(args.dataset) == plan["dataset_sha256"], "Dataset differs from frozen plan"
    for filename, digest in plan["asset_hashes"].items():
        assert sha(args.model / filename) == digest, filename
    args.out.mkdir()
    torch.set_num_threads(4)
    tokenizer = AutoTokenizer.from_pretrained(args.model, local_files_only=True)
    start = plan["start_case"]
    cases = fixtures(args.dataset, start + plan["cases"])[start:]
    prompts = []
    for case in cases:
        background = f"[Background, not used for the answer]\n{case['background']}\n" if case["background"] else ""
        message = ("Copy the shortest answer verbatim from the passage. Return only the answer with no explanation.\n"
                   f"{background}[Passage]\n{case['context']}\n[Question]\n{case['q']}")
        prompts.append(tokenizer.apply_chat_template([{"role": "user", "content": message}],
                                                     tokenize=False, add_generation_prompt=True))
    assert all(len(tokenizer.encode(prompt, add_special_tokens=False)) + plan["new_tokens"] <= 512
               for prompt in prompts)
    raw = capture(args, plan, prompts)
    (args.out / "http.json").write_text(json.dumps(raw, indent=2) + "\n")
    serial, parallel = raw["serial"], raw["parallel"]
    rows = []
    for case, prompt, sole, concurrent in zip(cases, prompts, serial, parallel, strict=True):
        token_ids = ids(sole)
        answer = tokenizer.decode(token_ids, skip_special_tokens=True)
        rows.append({
            "case": case["id"], "prompt_sha256": hashlib.sha256(prompt.encode()).hexdigest(),
            "answer": answer, "reference_answers": case["answers"],
            "exact_match": normalized(answer) in {normalized(value) for value in case["answers"]},
            "serial_parallel_equal": bool(token_ids) and token_ids == ids(concurrent) and
            all(sole["response"][field] == concurrent["response"][field]
                for field in ("prompt_tokens", "finish_reason")),
        })
    cpu_reference = reference(args, prompts, serial)
    compared = [entry for row in cpu_reference for entry in row["tokens"]]
    matches = sum(entry["passed"] for entry in compared)
    exact = sum(row["exact_match"] for row in rows)
    device = torch.cuda.get_device_name()
    maca = Path("/opt/maca/Version.txt").read_text().strip().split(":")[-1]
    checks = {
        "gpu_worker": raw["gpu_match"] and device == plan["device"] and maca == plan["maca"],
        "quality": exact >= plan["minimum_exact_match"],
        "serial_parallel": all(row["serial_parallel_equal"] for row in rows),
        "cpu_reference": bool(compared) and len(compared) == sum(len(ids(row)) for row in serial)
        and matches / len(compared) >= plan["minimum_cpu_top3"],
        "invalid_and_recovery": 400 <= raw["invalid"]["http"] < 500
        and bool(ids(raw["recovered"])) and ids(raw["recovered"]) == ids(serial[0]),
    }
    result = {
        "task_id": plan["task_id"], "run_id": plan["run_id"], "plan_sha256": sha(args.plan),
        "evaluator_sha256": sha(Path(__file__)), "device": device, "maca_version": maca,
        "framework": torch.__version__, "visible_vram_bytes": torch.cuda.get_device_properties(0).total_memory,
        "checks": {name: {"passed": value} for name, value in checks.items()}, "passed": all(checks.values()),
        "rows": rows, "correct": exact, "samples": len(rows), "matched_cpu_top3": matches,
        "cpu_reference_total": len(compared), "cpu_reference": cpu_reference, "worker_pids": raw["worker_pids"],
        "observed_inference_tokens": {
            "input_tokens": sum(row["response"]["prompt_tokens"] for row in serial + parallel if row["http"] == 200),
            "output_tokens": sum(len(ids(row)) for row in serial + parallel),
        },
    }
    (args.out / "evaluation.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({"checks": checks, "exact_match": exact, "cpu_top3": [matches, len(compared)]}), flush=True)
    return int(not result["passed"])


if __name__ == "__main__":
    raise SystemExit(main())
