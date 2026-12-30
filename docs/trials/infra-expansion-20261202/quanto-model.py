"""Compare one pinned model checkpoint across CPU and C500 Quanto INT4 paths."""

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

import torch
from optimum.quanto import freeze, qint4, quantize
from transformers import AutoModelForCausalLM, AutoTokenizer


def main(model_path, fixture_path, output):
    fixture = Path(fixture_path).read_bytes()
    suite = json.loads(fixture)
    for name, expected in suite["assets"].items():
        if subprocess.check_output(["sha256sum", str(Path(model_path) / name)], text=True).split()[0] != expected:
            raise ValueError(f"Unexpected model asset: {name}")
    torch.set_num_threads(4)
    tokenizer = AutoTokenizer.from_pretrained(model_path, local_files_only=True, padding_side="left")
    batch = tokenizer(suite["prompts"], padding=True, return_tensors="pt")
    positions = (batch.attention_mask.long().cumsum(-1) - 1).clamp_min(0)
    model = AutoModelForCausalLM.from_pretrained(model_path, dtype=torch.float32, attn_implementation="eager",
                                               local_files_only=True).eval()

    @torch.no_grad()
    def logits(device):
        return model(**batch.to(device), position_ids=positions.to(device), logits_to_keep=1, use_cache=False).logits[:, -1]

    reference = logits("cpu")
    quantize(model, weights=qint4, exclude="lm_head")
    freeze(model)
    cpu = logits("cpu")
    model.to("cuda")
    gpu = logits("cuda")
    torch.cuda.synchronize()
    smi = subprocess.check_output(["mx-smi"], text=True)
    worker_seen = bool(re.search(r"\|\s+0\s+" + str(os.getpid()) + r"\s", smi))
    values = gpu.cpu()
    errors = (cpu - values).abs().amax(dim=1).tolist()
    stable = cpu.argmax(1).tolist() == values.argmax(1).tolist()
    hits = (values.topk(5).indices == reference.argmax(1).unsqueeze(-1)).any(-1).tolist()
    count = sum(getattr(w, "qtype", None) is qint4 for w in model.parameters())
    native = torch._C._dispatch_has_kernel_for_dispatch_key("quanto::unpack", "CUDA")
    checks = {"packed_int4_model": count > 0 and not native and gpu.is_cuda and worker_seen,
              "quantized_cpu_parity": stable and max(errors) <= 0.05,
              "reference_top5": sum(hits) >= 6}
    result = {"commit": "d0b252b64a93df68594cf8674818df509737c77b", "device": torch.cuda.get_device_name(0),
              "framework": torch.__version__, "maca_version": Path("/opt/maca/Version.txt").read_text().strip(),
              "fixture_sha256": hashlib.sha256(fixture).hexdigest(), "fp32_cpu_tokens": reference.argmax(1).tolist(),
              "int4_cpu_tokens": cpu.argmax(1).tolist(), "int4_gpu_tokens": values.argmax(1).tolist(),
              "int4_max_logit_abs_errors": errors, "reference_top5_per_prompt": hits,
              "packed_int4_parameter_count": count, "checks": checks, "passed": all(checks.values())}
    Path(output).write_text(json.dumps(result, indent=2) + "\n")
    return int(not result["passed"])


if __name__ == "__main__":
    raise SystemExit(main(*sys.argv[1:]))
