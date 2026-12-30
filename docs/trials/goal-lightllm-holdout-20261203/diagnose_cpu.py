"""Replay the failed frozen holdout using independent greedy FP32 CPU generation."""

import hashlib
import json
import sys
from pathlib import Path

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

from squad_slice import fixtures, normalized
from lightllm_http import sha


def main(model_dir, dataset, root):
    plan_bytes = (root / "plan.json").read_bytes()
    plan = json.loads(plan_bytes)
    assert hashlib.sha256(dataset.read_bytes()).hexdigest() == plan["dataset_sha256"]
    for name, digest in plan["asset_hashes"].items():
        assert sha(model_dir / name) == digest, name
    torch.set_num_threads(8)
    tokenizer = AutoTokenizer.from_pretrained(model_dir, local_files_only=True)
    model = AutoModelForCausalLM.from_pretrained(model_dir, local_files_only=True, dtype=torch.float32,
                                                attn_implementation="eager", use_safetensors=True).eval()
    old = json.loads((root / "run-01/evidence/evaluation.json").read_bytes())
    start = plan["start_case"]
    cases = fixtures(dataset, start + plan["cases"])[start:]
    rows = []
    for case, reference in zip(cases, old["rows"], strict=True):
        assert case["id"] == reference["case"]
        background = f"[Background, not used for the answer]\n{case['background']}\n" if case["background"] else ""
        message = ("Copy the shortest answer verbatim from the passage. Return only the answer with no explanation.\n"
                   f"{background}[Passage]\n{case['context']}\n[Question]\n{case['q']}")
        prompt = tokenizer.apply_chat_template([{"role": "user", "content": message}], tokenize=False,
                                               add_generation_prompt=True)
        assert hashlib.sha256(prompt.encode()).hexdigest() == reference["prompt_sha256"]
        inputs = tokenizer(prompt, add_special_tokens=False, return_tensors="pt")
        with torch.inference_mode():
            output = model.generate(**inputs, do_sample=False, max_new_tokens=plan["new_tokens"])
        generated = output[0, inputs["input_ids"].shape[-1]:].tolist()
        answer = tokenizer.decode(generated, skip_special_tokens=True)
        rows.append({"case":case["id"], "input_tokens":inputs["input_ids"].shape[-1],
                     "output_tokens":len(generated), "cpu_answer":answer, "c500_answer":reference["answer"],
                     "exact_match":normalized(answer) in {normalized(t) for t in case["answers"]},
                     "same_normalized_answer":normalized(answer)==normalized(reference["answer"])})
    result = {"plan_sha256":hashlib.sha256(plan_bytes).hexdigest(), "model":plan["model"],
              "reference":"CPU Transformers independent FP32 greedy generation",
              "cpu_exact":sum(row["exact_match"] for row in rows), "c500_exact":old["correct"],
              "same_answers":sum(row["same_normalized_answer"] for row in rows), "rows":rows}
    (root / "cpu-diagnostic.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
