"""Independent inference check for a frozen nanochat source snapshot."""
import json
from pathlib import Path
import sys

import torch
import torch.nn.functional as F

sys.path.insert(0, sys.argv[1])
import nanochat.flash_attention as attention
from nanochat.engine import Engine, KVCache
from nanochat.gpt import GPT, GPTConfig


class FixedTokenizer:
    def encode_special(self, name):
        return {
            "<|python_start|>": 507, "<|python_end|>": 508,
            "<|output_start|>": 509, "<|output_end|>": 510, "<|assistant_end|>": 511,
        }[name]

    def get_bos_token_id(self):
        return 506


def check_close(expected, actual):
    assert actual.device.type == "cuda"
    actual = actual.cpu()
    error = (expected - actual).abs().max().item()
    torch.testing.assert_close(expected, actual, atol=1e-3, rtol=1e-2)
    return error


@torch.inference_mode()
def main():
    assert torch.cuda.is_available()
    device = torch.cuda.get_device_properties(0)
    assert any(name in device.name.upper() for name in ("METAX", "C500")), device.name
    assert not attention.USE_FA3, "NVIDIA FA3 is out of scope for this MetaX trial"
    torch.set_num_threads(2)
    torch.manual_seed(212)
    torch.set_float32_matmul_precision("highest")
    model = GPT(GPTConfig(sequence_len=32, vocab_size=128, n_layer=2,
                          n_head=4, n_kv_head=2, n_embd=64, window_pattern="LL")).eval()
    model.init_weights()
    for block in model.transformer.h:
        block.attn.c_proj.weight.normal_(std=0.04)
        block.mlp.c_proj.weight.normal_(std=0.04)
    model.smear_lambda.fill_(0.25)
    ids = torch.tensor([[1, 2, 3, 5, 8, 13, 21], [8, 6, 7, 5, 3, 0, 9]])
    independent = model(ids)
    prompt = [1, 6, 11, 16, 21]
    expected = []
    tokens = prompt.copy()
    for _ in range(4):
        token = int(model(torch.tensor([tokens]))[0, -1].argmax())
        expected.append(token)
        tokens.append(token)
    model.to("cuda:0")
    result = {
        "device": device.name, "visible_vram_bytes": device.total_memory,
        "framework": torch.__version__, "dtype": "float32", "seed": 212,
        "correctness_tolerance": {"atol": 1e-3, "rtol": 1e-2}, "cases": [],
    }
    ids = ids.to("cuda:0")
    result["cases"].append({"name": "prefill_gqa_cpu_reference",
                            "max_abs_error": check_close(independent, model(ids))})
    cache = KVCache(2, 2, 32, 16, 2, "cuda:0", torch.float32)
    offsets = [(0, 3), (3, 6), (6, 7)]
    cached = []
    for start, end in offsets:
        cached.append(model(ids[:, start:end], kv_cache=cache))
        assert cache.get_pos() == end
    result["cases"].append({"name": "chunk_and_single_token_decode",
                            "max_abs_error": check_close(independent, torch.cat(cached, dim=1))})
    engine = Engine(model, FixedTokenizer())
    got = [row for row, _ in engine.generate(prompt, num_samples=2, max_tokens=4, temperature=0.0)]
    assert got == [[token, token] for token in expected], (got, expected)
    torch.cuda.synchronize()
    result["cases"].append({"name": "two_sample_greedy_engine", "generated_per_sample": 4, "tokens": expected})
    result["cases_passed"] = len(result["cases"])
    result["peak_allocated_bytes"] = int(torch.cuda.max_memory_allocated())
    result["performance"] = "not_measured"
    Path(sys.argv[2]).write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
