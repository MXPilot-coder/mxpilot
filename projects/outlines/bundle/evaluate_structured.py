"""Run schema-constrained Qwen generation through the selected library on C500."""

import argparse
from importlib.metadata import version
import json
from pathlib import Path


CASES = {
    "route_enum": ("Return a JSON object with route equal to prefill or decode.", {
        "type": "object", "properties": {"route": {"enum": ["prefill", "decode"]}},
        "required": ["route"], "additionalProperties": False,
    }),
    "nested_object": ("Return a JSON object with a nested worker assignment.", {
        "type": "object", "properties": {"worker": {
            "type": "object", "properties": {"enabled": {"type": "boolean"}}, "required": ["enabled"],
            "additionalProperties": False,
        }}, "required": ["worker"], "additionalProperties": False,
    }),
    "count_schema": ("Return a JSON object with a count equal to 1 or 2.", {
        "type": "object", "properties": {"count": {"enum": [1, 2]}},
        "required": ["count"], "additionalProperties": False,
    }),
}
VERSIONS = {"outlines": "1.2.8", "lm-format-enforcer": "0.11.3"}


def generate_outlines(model, tokenizer, prompt, schema):
    import outlines
    from outlines.types import JsonSchema

    wrapped = outlines.from_transformers(model, tokenizer)
    generator = outlines.Generator(wrapped, JsonSchema(schema), backend="outlines_core")
    return generator(prompt, max_new_tokens=64, do_sample=False)


def generate_lmfe(model, tokenizer, prompt, schema):
    from lmformatenforcer import JsonSchemaParser
    from lmformatenforcer.integrations.transformers import build_transformers_prefix_allowed_tokens_fn

    inputs = tokenizer(prompt, return_tensors="pt").to(model.device)
    prefix = build_transformers_prefix_allowed_tokens_fn(tokenizer, JsonSchemaParser(schema))
    tokens = model.generate(**inputs, prefix_allowed_tokens_fn=prefix, max_new_tokens=64, do_sample=False)
    return tokenizer.decode(tokens[0, inputs.input_ids.shape[-1]:], skip_special_tokens=True)


def main():
    import jsonschema
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", choices=tuple(VERSIONS), required=True)
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    runtime = Path("/opt/maca/Version.txt").read_text().strip().split(":")[-1].strip()
    gpu = torch.cuda.get_device_properties(0)
    if runtime != "3.3.0.15" or "MetaX C500" not in gpu.name or torch.__version__ != "2.8.0+metax3.3.0.2":
        raise RuntimeError("The run requires the frozen C500 and MACA environment")
    package_version = version(args.project)
    if package_version != VERSIONS[args.project] or version("transformers") != "4.57.3":
        raise RuntimeError("Dependency versions differ from the migration recipe")
    model = AutoModelForCausalLM.from_pretrained(args.model_dir, local_files_only=True, torch_dtype=torch.float16).to("cuda:0").eval()
    tokenizer = AutoTokenizer.from_pretrained(args.model_dir, local_files_only=True)
    generator = generate_outlines if args.project == "outlines" else generate_lmfe
    checks = {}
    with torch.inference_mode():
        for name, (request, schema) in CASES.items():
            prompt = tokenizer.apply_chat_template([{"role": "user", "content": request}], tokenize=False,
                                                   add_generation_prompt=True, enable_thinking=False)
            response = generator(model, tokenizer, prompt, schema)
            payload = json.loads(response)
            jsonschema.validate(payload, schema)
            checks[name] = {"passed": True, "value": payload}
    allocated = int(torch.cuda.max_memory_allocated(0))
    checks["gpu_execution"] = {"passed": model.device.type == "cuda" and allocated > 0,
                                "model_device": str(model.device), "allocated_bytes": allocated}
    args.out.write_text(json.dumps({"passed": all(row["passed"] for row in checks.values()), "checks": checks,
                                   "device": gpu.name, "visible_vram_bytes": gpu.total_memory,
                                   "maca_version": runtime, "framework": torch.__version__,
                                   "package_version": package_version}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
