"""Run the same pinned Transformers workload on an accelerator and record raw samples."""

import argparse
import hashlib
import json
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path
import platform
import time

from run_trial import MANIFEST, verify_snapshot


PASSAGES = (
    "A weather station measures wind speed, temperature and cloud cover. ",
    "The library catalog records the title, author and location of each book. ",
    "A railway schedule lists each station, its arrival time and the platform. ",
    "河流观测站每天记录水位、降雨和水温。工作人员对比历史数据。",
)


class TokenClock:
    def __init__(self):
        self.prompt_received = False
        self.ids = []
        self.timestamps = []

    def put(self, value):
        if not self.prompt_received:
            self.prompt_received = True
            return
        if value.numel() != 1:
            raise ValueError("Expected one generated token per streaming callback")
        self.ids.append(int(value.item()))
        self.timestamps.append(time.perf_counter_ns())

    def end(self):
        pass


def measure(torch, model, tokenizer, passage, context, output_tokens, repeat):
    prompt = tokenizer.encode(passage * (context // 3 + 8), add_special_tokens=False)[:context]
    if len(prompt) != context:
        raise ValueError("Prompt fixture did not produce the expected length")
    inputs = torch.tensor([prompt], device=model.device, dtype=torch.long)
    mask = torch.ones_like(inputs)
    clock = TokenClock()
    torch.cuda.synchronize()
    torch.cuda.reset_peak_memory_stats()
    start = time.perf_counter_ns()
    with torch.inference_mode():
        sequence = model.generate(input_ids=inputs, attention_mask=mask, do_sample=False, use_cache=True,
                                  temperature=1.0, top_p=1.0, top_k=50, min_new_tokens=output_tokens,
                                  max_new_tokens=output_tokens, pad_token_id=tokenizer.eos_token_id, streamer=clock)
    torch.cuda.synchronize()
    end = time.perf_counter_ns()
    tokens = sequence[0, context:].tolist()
    if len(tokens) != output_tokens or tokens != clock.ids:
        raise ValueError("Generated token count or streaming sequence differs")
    return {"prompt_tokens": context, "prompt_ids_sha256": hashlib.sha256(json.dumps(prompt).encode()).hexdigest(),
            "output_tokens": len(tokens), "repeat": repeat, "token_ids": tokens,
            "ttft_ms": (clock.timestamps[0] - start) / 1e6,
            "tpot_ms": (clock.timestamps[-1] - clock.timestamps[0]) / (1e6 * (output_tokens - 1)),
            "end_to_end_ms": (end - start) / 1e6,
            "peak_allocated_bytes": torch.cuda.max_memory_allocated(), "peak_reserved_bytes": torch.cuda.max_memory_reserved()}


def main():
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--repeats", type=int, default=3)
    parser.add_argument("--torch-series", default="2.8.0", choices=("2.8.0", "2.7.1"),
                        help="Use 2.7.1 only for a separately labeled CUDA reference.")
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error("--repeats must be positive")
    if (not torch.cuda.is_available() or version("transformers") != "4.57.3"
            or torch.__version__.split("+", 1)[0] != args.torch_series):
        raise RuntimeError(f"Requires Transformers 4.57.3 and GPU-enabled PyTorch {args.torch_series}")
    snapshot = json.loads(MANIFEST.read_text(encoding="utf-8"))
    verify_snapshot(args.model_dir, snapshot)
    torch.manual_seed(42)
    torch.backends.cuda.matmul.allow_tf32 = False
    tokenizer = AutoTokenizer.from_pretrained(args.model_dir, local_files_only=True, trust_remote_code=False)
    model = AutoModelForCausalLM.from_pretrained(args.model_dir, local_files_only=True, trust_remote_code=False,
                                               dtype=torch.float16, attn_implementation="eager").to("cuda:0").eval()
    samples = []
    for context in (128, 512, 1024):
        measure(torch, model, tokenizer, PASSAGES[0], context, 24, -1)
        for repeat in range(args.repeats):
            for fixture, passage in enumerate(PASSAGES):
                samples.append({"fixture": fixture, **measure(torch, model, tokenizer, passage, context, 24, repeat)})
        print(f"{context}: {len(samples)} samples complete", flush=True)
    gpu = torch.cuda.get_device_properties(0)
    maca = Path("/opt/maca/Version.txt")
    report = {"schema_version": 1, "timestamp": datetime.now(timezone.utc).isoformat(), "model": snapshot["model"],
              "model_revision": snapshot["revision"], "dtype": "float16", "attention": "eager", "concurrency": 1,
              "gpu": gpu.name, "gpu_total_bytes": int(gpu.total_memory), "os": platform.platform(),
              "torch": torch.__version__, "transformers": version("transformers"), "cuda": torch.version.cuda,
              "maca": maca.read_text().strip() if maca.is_file() else None,
              "evaluator_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), "samples": samples}
    with args.out.open("x", encoding="utf-8") as target:
        json.dump(report, target, indent=2)
        target.write("\n")


if __name__ == "__main__":
    main()
