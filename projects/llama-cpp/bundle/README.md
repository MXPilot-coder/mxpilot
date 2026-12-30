# llama.cpp b6000 on MACA

[English](README.md) · [简体中文](README.zh-CN.md)

## Migration scope

GGML uses mcBLAS for supported FP32 matrix multiplications. The fixed HTTP inference and KV-cache checks passed on a MetaX C500.

- Pinned upstream: [4762ad7316dcdec20016ab5985fb46a27902204d](https://github.com/ggml-org/llama.cpp/tree/4762ad7316dcdec20016ab5985fb46a27902204d)
- Evaluation, test fixtures and pass criteria: [EVALUATION.md](EVALUATION.md)
- [migration.patch](migration.patch)
- [evaluation.json](evaluation.json)
- [evaluate.py](evaluate.py)
- [LICENSE](LICENSE)
- [ggml/src/ggml-blas/CMakeLists.txt](ggml/src/ggml-blas/CMakeLists.txt)
- [ggml/src/ggml-blas/ggml-blas.cpp](ggml/src/ggml-blas/ggml-blas.cpp)
- [ggml/src/ggml-blas/ggml-blas-maca.h](ggml/src/ggml-blas/ggml-blas-maca.h)

## Coverage limits

Attention and token-by-token decode run on CPU. The trial covers one GGUF model and two related prompts. Full GPU backend coverage and speedup remain unmeasured.

## Single-card prefill re-evaluation with real GGUF models

The pinned Qwen2.5-1.5B and SmolLM2-1.7B Q4_K_M snapshots matched CPU/C500 greedy tokens on four regression prompts each. With context shifting disabled, both paths rejected overflow and recovered. Attention and token-by-token decoding ran on the host.

AMX buffers bypassed mcBLAS in the first clean build. The x86 native/AMX configuration guard restored C500 dispatch. Qwen passed the held-out checks. SmolLM2 failed strict token parity on one capitalization difference. Both failures are retained. Independent v1 acceptance remains pending.

[Plan](qa/plan.json) · [Qwen](qa/qwen/evaluation.json) · [SmolLM2](qa/smol/evaluation.json) · [Guarded plan](qa/guard/plan.json) · [Guarded Qwen](qa/guard/qwen/evaluation.json) · [Guarded SmolLM2](qa/guard/smol/evaluation.json)
