"""Run frozen mini-infer and nanoPD stock engine cases on the same local checkpoint."""

from hashlib import file_digest
import json
from pathlib import Path
import re
import subprocess
import sys
from threading import Event, Thread
import traceback

import torch
import transformers
from transformers import AutoModelForCausalLM, AutoTokenizer


PROMPTS = [
    "A TCP client closes its connection. The server should",
    "请用一句话解释推理服务为什么使用 KV 缓存：",
    "The small queue separates prompt processing and token generation. This allows",
    "The meeting is on Wednesday. Complete this sentence with a weekday: The meeting is on",
]
MODEL_FILES = {
    "model.safetensors": "f47f71177f32bcd101b7573ec9171e6a57f4f4d31148d38e382306f42996874b",
    "tokenizer.json": "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
    "tokenizer_config.json": "d5d09f07b48c3086c508b30d1c9114bd1189145b74e982a265350c923acd8101",
    "config.json": "660db3b73d788119c04535e48cf9be5f55bc3100841a718637ae695b442f27dd",
}
OUTPUT_LIMIT = 12
DEVICE = "cuda:0"


def verify_model(model_path):
    for name, expected in MODEL_FILES.items():
        path = model_path / name
        with path.open("rb") as handle:
            assert file_digest(handle, "sha256").hexdigest() == expected, name
        if name in ("config.json", "tokenizer_config.json"):
            assert not json.loads(path.read_bytes()).get("auto_map"), name


def reference(model_path, per_token):
    tokenizer = AutoTokenizer.from_pretrained(model_path, local_files_only=True, trust_remote_code=False)
    model = AutoModelForCausalLM.from_pretrained(
        model_path, local_files_only=True, trust_remote_code=False, use_safetensors=True,
        torch_dtype=torch.float16, device_map=DEVICE,
    ).eval()
    rows = []
    with torch.inference_mode():
        for prompt in PROMPTS:
            inputs = tokenizer.encode(prompt, add_special_tokens=True)
            generated = []
            for _ in range(OUTPUT_LIMIT):
                tokens = torch.tensor([inputs + generated], device=DEVICE)
                output = model(tokens, use_cache=False)
                token = int(output.logits[0, -1].argmax().item())
                generated.append(token)
                if token == tokenizer.eos_token_id:
                    break
            if per_token:
                text = "".join(tokenizer.decode([token], skip_special_tokens=True) for token in generated)
            else:
                text = tokenizer.decode(generated, skip_special_tokens=True)
            rows.append({"input_tokens": len(inputs), "token_ids": generated, "text": text})
    return rows


def mini_infer(model_path, result):
    from mini_infer.core.config import EngineConfig
    from mini_infer.runtime.pd_engine import PDEngine
    from mini_infer.runtime.pd_worker import _load_model_and_tokenizer

    config = EngineConfig(model_name=str(model_path), device=DEVICE, num_hidden_layers=28,
                          num_kv_heads=8, head_dim=128, dtype="float16")
    if not transformers.utils.is_accelerate_available():
        _load_model_and_tokenizer(config)
        raise AssertionError("Stock loader unexpectedly ran without Accelerate")

    observed = set()
    stop = Event()
    result["stage"] = "two_stock_workers"
    with PDEngine(config) as engine:
        workers = {engine._prefill_proc.pid, engine._decode_proc.pid}
        result["worker_pids"] = sorted(workers)

        def watch():
            while not stop.is_set():
                try:
                    rows = subprocess.check_output(["mx-smi", "--show-process"], timeout=4).decode()
                    observed.update(pid for pid in workers if re.search(rf"(?<!\d){pid}(?!\d)", rows))
                except (OSError, subprocess.SubprocessError):
                    pass
                stop.wait(0.25)

        monitor = Thread(target=watch, daemon=True)
        monitor.start()
        try:
            actual = engine.generate_with_timing(PROMPTS, max_new_tokens=OUTPUT_LIMIT, timeout=REQUEST_TIMEOUT)
            repeat = engine.generate(PROMPTS[:1], max_new_tokens=OUTPUT_LIMIT, timeout=30)
        finally:
            stop.set()
            monitor.join()
            result["workers_seen_on_device"] = sorted(observed)
    result["worker_outputs"] = actual
    result["stage"] = "continuous_model_reference"
    expected = reference(model_path, per_token=True)
    result["reference"] = expected
    result["checks"] = {
        "two_workers_on_device": len(workers) == 2 and workers == observed,
        "matching_texts": len(expected) == len(actual) and all(
            spec["text"].strip() and spec["text"] == row["output_text"]
            for spec, row in zip(expected, actual)
        ),
        "positive_stage_times": all(row["prefill_time"] > 0 and row["decode_time"] > 0 for row in actual),
        "repeat_request": repeat == [expected[0]["text"]],
    }


def nanopd(model_path, result):
    from engine import model_runner

    result["flashinfer_available"] = model_runner._HAS_FLASHINFER
    if "--native" in sys.argv[4:]:
        model_runner._HAS_FLASHINFER = False
    result["flashinfer_selected"] = model_runner._HAS_FLASHINFER
    result["stage"] = "native_engine_init"
    runner = model_runner.ModelRunner(str(model_path), device=DEVICE, max_blocks=64, block_size=16)
    result["stage"] = "native_prefill_decode"
    actual = []
    for prompt in PROMPTS:
        tokens = runner.tokenizer(prompt, return_tensors="pt").input_ids.to(DEVICE)
        block_table = list(range(64))
        token = runner.prefill_chunk(tokens, block_table, start_position=0, is_last_chunk=True)
        generated = [token.item()]
        for step in range(OUTPUT_LIMIT - 1):
            if generated[-1] == runner.tokenizer.eos_token_id:
                break
            token = runner.decode_step(token, block_table, tokens.size(1) + step)
            generated.append(token.item())
        torch.cuda.synchronize()
        actual.append(generated)
    expected = reference(model_path, per_token=False)
    result["actual"] = actual
    result["reference"] = expected
    result["checks"] = {
        "native_attention": not model_runner._HAS_FLASHINFER,
        "exact_token_parity": actual == [row["token_ids"] for row in expected],
        "cache_path_exercised": all(len(row) > 1 for row in actual),
    }


def litgpt(model_path, result):
    from litgpt.config import Config
    from litgpt.generate.base import generate
    from litgpt.model import GPT
    from litgpt.scripts.convert_hf_checkpoint import convert_hf_checkpoint

    folder = Path.cwd() / "lit-checkpoint"
    folder.mkdir(exist_ok=True)
    if not (folder / "model.safetensors").exists():
        (folder / "model.safetensors").symlink_to(model_path / "model.safetensors")
    result["stage"] = "convert_stock_checkpoint"
    convert_hf_checkpoint(folder, model_name="Qwen3-0.6B", dtype="float16")
    result["stage"] = "litgpt_generate"
    config = Config.from_file(folder / "model_config.yaml")
    model = GPT(config).to(device=DEVICE, dtype=torch.float16).eval()
    model.load_state_dict(torch.load(folder / "lit_model.pth", map_location="cpu", weights_only=True, mmap=True))
    tokenizer = AutoTokenizer.from_pretrained(model_path, local_files_only=True, trust_remote_code=False)
    actual = []
    for prompt in PROMPTS:
        tokens = torch.tensor(tokenizer.encode(prompt, add_special_tokens=True), device=DEVICE)
        model.max_seq_length = tokens.numel() + OUTPUT_LIMIT
        model.set_kv_cache(batch_size=1, device=torch.device(DEVICE), dtype=torch.float16)
        generated = generate(model, tokens, model.max_seq_length, temperature=0, top_k=1,
                             eos_id=tokenizer.eos_token_id, include_prompt=False)
        actual.append(generated.tolist())
    result["actual"] = actual
    expected = reference(model_path, per_token=False)
    result["reference"] = expected
    result["checks"] = {"exact_token_parity": actual == [row["token_ids"] for row in expected]}
    try:
        import bitsandbytes  # noqa: F401
    except ImportError as error:
        result["quantization"] = {"status": "blocked", "error": str(error)}


def dynamic_cache_control(model_path, result):
    from transformers import DynamicCache

    result["stage"] = "dynamic_cache_control"
    result["cases"] = []
    tokenizer = AutoTokenizer.from_pretrained(model_path, local_files_only=True, trust_remote_code=False)
    tokens = tokenizer(PROMPTS[0], return_tensors="pt").input_ids
    for device in ("cpu", DEVICE):
        for enabled in (False, True):
            model = AutoModelForCausalLM.from_pretrained(
                model_path, local_files_only=True, trust_remote_code=False, use_safetensors=True,
                torch_dtype=torch.float16, device_map=device,
            ).eval()
            row = {"device": device, "cache_enabled": enabled}
            try:
                with torch.inference_mode():
                    output = model(tokens.to(device), past_key_values=DynamicCache() if enabled else None,
                                   use_cache=enabled)
                    row["top1"] = int(output.logits[0, -1].argmax())
                    row["passed"] = True
            except Exception as error:
                row.update(passed=False, error=f"{type(error).__name__}: {error}")
                traceback.print_exc()
            result["cases"].append(row)
    result["checks"] = {"cached_and_uncached_forward": all(row["passed"] for row in result["cases"])}


if __name__ == "__main__":
    mode, model, output = sys.argv[1:4]
    model = Path(model)
    REQUEST_TIMEOUT = 80
    result = {"engine": mode, "stage": "inputs", "torch": torch.__version__,
              "transformers": transformers.__version__, "model_files": MODEL_FILES,
              "accelerate": transformers.utils.is_accelerate_available(), "passed": False}
    try:
        if "--fixture" in sys.argv[4:]:
            fixture_path = Path(sys.argv[sys.argv.index("--fixture") + 1])
            with fixture_path.open("rb") as fixture_file:
                result["fixture_sha256"] = file_digest(fixture_file, "sha256").hexdigest()
            fixture = json.loads(fixture_path.read_bytes())
            PROMPTS = fixture["prompts"]
            OUTPUT_LIMIT = fixture["output_limit"]
            REQUEST_TIMEOUT = fixture["request_timeout_seconds"]
        verify_model(model)
        result["device"] = torch.cuda.get_device_name(0)
        {"mini-infer": mini_infer, "nanopd": nanopd, "litgpt": litgpt,
         "dynamic-cache-control": dynamic_cache_control}[mode](model, result)
        result["passed"] = all(result["checks"].values())
    except Exception as error:
        result["error"] = f"{type(error).__name__}: {error}"
        traceback.print_exc()
    finally:
        Path(output).write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    sys.exit(0 if result["passed"] else 1)
