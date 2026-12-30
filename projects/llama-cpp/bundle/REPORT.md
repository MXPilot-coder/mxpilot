# llama.cpp b6000 on MetaX C500

The GGML BLAS backend offloads supported FP32 SGEMM calls through mcBLAS. The HTTP server ran the pinned TinyStories 15M Q4_0 GGUF. Acceptance checks CPU/GPU token parity, observed mcBLAS calls and cached continuation. The test leaves attention, token-by-token decode and unsupported operations on CPU. Full CUDA backend parity, GGUF model coverage and comparative performance are outside this run.

Reproduce with the fixed b6000 source, `git apply migration.patch`, `cmake -S . -B build -DGGML_BLAS=ON -DGGML_BLAS_VENDOR=MetaX -DMACA_ROOT=/opt/maca -DGGML_CPU_REPACK=OFF -DLLAMA_CURL=OFF`, then build `llama-server`. See `evaluate.py` and `evaluation.json`. The model revision is `499bc8821c6b12b4e53c5bffcb21ec206f212d81`.
