# llama.cpp b6000 on MACA · Evaluation

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

## Test inputs

The evaluation script embeds two prompts and uses greedy decoding with seed 42, ten generated tokens and one server slot. The model must match the pinned SHA-256.

- Machine-readable test manifest: [test-suite.json](test-suite.json)
- Evaluator: [evaluate.py](evaluate.py)
- Raw results: [evaluation.json](evaluation.json)

## How to evaluate

Set DELIVERY to this repository and UPSTREAM to a fresh pinned llama.cpp checkout. Set MODEL to the pinned GGUF. The evaluator runs CPU and C500 servers on loopback.

```sh
git -C "$UPSTREAM" apply "$DELIVERY/migration.patch"
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export LD_LIBRARY_PATH=/opt/maca/lib:/opt/maca/lib64:${LD_LIBRARY_PATH:-}
cmake -S "$UPSTREAM" -B "$UPSTREAM/build" -DGGML_BLAS=ON -DGGML_BLAS_VENDOR=MetaX -DGGML_CPU_REPACK=OFF -DLLAMA_CURL=OFF
cmake --build "$UPSTREAM/build" --target llama-server -j 8
mkdir -p "$PWD/llama-evaluation/artifacts"
cp "$DELIVERY/migration.patch" "$PWD/llama-evaluation/artifacts/"
python3 "$DELIVERY/evaluate.py" "$UPSTREAM/build/bin/llama-server" "$MODEL" "$PWD/llama-evaluation/artifacts"
```

## Pass criteria

- `http_completion` — Both HTTP requests return 10 generated tokens.
- `maca_prefill` — Prefill records at least one mcBLAS SGEMM call and the CPU reference records zero.
- `cpu_gpu_greedy_parity` — CPU and MACA paths return identical greedy token IDs on both prompts.
- `kv_cache_resume` — Cached and cold output tokens match, and the cached request evaluates fewer prompt tokens.

## Coverage limits

Attention and token-by-token decode run on CPU. The trial covers one GGUF model and two related prompts. Full GPU backend coverage and speedup remain unmeasured.

## Single-card prefill re-evaluation with real GGUF models

The pinned Qwen2.5-1.5B and SmolLM2-1.7B Q4_K_M snapshots matched CPU/C500 greedy tokens on four regression prompts each. With context shifting disabled, both paths rejected overflow and recovered. Attention and token-by-token decoding ran on the host.

AMX buffers bypassed mcBLAS in the first clean build. The x86 native/AMX configuration guard restored C500 dispatch. Qwen passed the held-out checks. SmolLM2 failed strict token parity on one capitalization difference. Both failures are retained. Independent v1 acceptance remains pending.

[Plan](qa/plan.json) · [Qwen](qa/qwen/evaluation.json) · [SmolLM2](qa/smol/evaluation.json) · [Guarded plan](qa/guard/plan.json) · [Guarded Qwen](qa/guard/qwen/evaluation.json) · [Guarded SmolLM2](qa/guard/smol/evaluation.json)

Use a clean pinned upstream source tree, MACA 3.3.0.15 and the matching compiler. DELIVERY is this repository. Match SQUAD_FILE and MODEL to the plan digests. MODEL_KEY is qwen or smol.

~~~sh
git -C "$UPSTREAM" apply "$DELIVERY/qa/guard/migration.patch"
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64:$LD_LIBRARY_PATH"
cmake -S "$UPSTREAM" -B "$UPSTREAM/build" -DGGML_BLAS=ON -DGGML_BLAS_VENDOR=MetaX -DGGML_CPU_REPACK=OFF -DGGML_NATIVE=OFF -DLLAMA_CURL=OFF -DCMAKE_BUILD_TYPE=Release
cmake --build "$UPSTREAM/build" --target llama-server -j 8
python3 "$DELIVERY/qa/guard/evaluate.py" --server "$UPSTREAM/build/bin/llama-server" --patch "$DELIVERY/qa/guard/migration.patch" --plan "$DELIVERY/qa/guard/plan.json" --dataset "$SQUAD_FILE" --model "$MODEL" --key "$MODEL_KEY" --out qa-evaluation
~~~

[SQuAD v1.1](https://rajpurkar.github.io/SQuAD-explorer/) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [Qwen2.5 GGUF](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/tree/91cad51170dc346986eccefdc2dd33a9da36ead9) · [SmolLM2 GGUF](https://huggingface.co/HuggingFaceTB/SmolLM2-1.7B-Instruct-GGUF/tree/2d4a76a30b4af41ecd395c35725ac11688d4cfe4)
