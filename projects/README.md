# MetaX projects

[简体中文](README.zh-CN.md) · [English](README.md) · [MXPilot](../README.en.md) · [JSON](catalog.json)

**Download one project** using the ZIP link in the table. Extract it and run `python3 -IB verify.py` in the directory containing the script. [All 52 ZIPs](https://codeload.github.com/MXPilot-coder/mxpilot/zip/61d1b7eabe2059ca243322cfa15bcdf75b73cabf) · [SHA-256](https://github.com/MXPilot-coder/mxpilot/blob/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/SHA256SUMS)

If the ZIP link is unavailable, use the folder name from the repository root, e.g. `python3 -IB projects/download.py quest`. The script verifies SHA-256 and preserves existing files.

Browse by task. Select a project to inspect its code and instructions, or follow the evaluation link for environment, fixtures and replay commands. The device is the original test target.

## Three ways to start

- **Without a GPU**, inspect [DuoAttention](duo-attention/README.md) for complete changed files and per-case measurements.
- **On C500**, start with independent evaluations of [LitServe classification](litserve/README.md) or [FAISS retrieval](faiss/README.md).
- **On C550**, check 21 saved results in [CTranslate2](ctranslate2/README.md) before building its transliteration fixture.

Use Python 3.10+ from the repository root. These commands only read local files.

```bash
python3 -IB projects/check.py --list
python3 -IB projects/check.py --e2
python3 -IB projects/check.py --device C550
python3 -IB projects/check.py duo-attention
python3 -IB projects/check.py
```

## Interpreting the evidence

Six of 52 projects meet the independent E2 requirements. The rest comprise 25 C550 research packages and 21 historical experiments. This release adds no E3 results.

Local holdout uses additional fixtures. Paired runs exercise both baseline and candidate. Development reruns repeat the development tests. Read each scope note before reuse. Offline checks verify the saved delivery. Hardware replay requires the specified driver, SDK, inputs and any required model.

E2 projects · [mini-infer](mini-infer/README.md) · [Optimum Quanto](optimum-quanto/README.md) · [LitServe](litserve/README.md) · [CTranslate2](ctranslate2/README.md) · [FAISS](faiss/README.md) · [NVBench](nvbench/README.md)

## Attention and KV cache (9)

|Project|Scope|Device|Evidence|Replay|Download|
|---|---|---|---|---|---|
|[mini-infer](mini-infer/README.md)|Two-worker Qwen3 prefill and decode with host-staged KV|C500|E2|[Guide](mini-infer/bundle/EVALUATION.md) · [Data](mini-infer/bundle/evidence/result.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/mini-infer-maca.zip) · [Repo](https://github.com/MXPilot-coder/mini-infer-maca)|
|[DuoAttention](duo-attention/README.md)|Chunked prefill and incremental decoding with a hybrid Llama KV cache|C550|Local holdout|[Guide](duo-attention/bundle/EVALUATION.md) · [Data](duo-attention/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/duo-attention-maca.zip) · [Repo](https://github.com/MXPilot-coder/duo-attention-maca)|
|[Fast Transformers](fast-transformers/README.md)|Local attention products for variable-length classification|C550|Paired runs|[Guide](fast-transformers/bundle/EVALUATION.md) · [Data](fast-transformers/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/fast-transformers-maca.zip) · [Repo](https://github.com/MXPilot-coder/fast-transformers-maca)|
|[KIVI](kivi/README.md)|Two-bit KV cache updates and successive Llama attention decode steps|C550|Paired runs|[Guide](kivi/bundle/EVALUATION.md) · [Data](kivi/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/kivi-maca.zip) · [Repo](https://github.com/MXPilot-coder/kivi-maca)|
|[LMCache](lmcache/README.md)|KV handoff through a local cache server|C500|Historical|[Guide](lmcache/bundle/EVALUATION.md) · [Data](lmcache/bundle/raw-evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/lmcache-maca.zip) · [Repo](https://github.com/MXPilot-coder/lmcache-maca)|
|[LMDeploy](lmdeploy/README.md)|Paged cache writes, prefill and causal attention decoding|C550|Paired runs|[Guide](lmdeploy/bundle/EVALUATION.md) · [Data](lmdeploy/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/lmdeploy-maca.zip) · [Repo](https://github.com/MXPilot-coder/lmdeploy-maca)|
|[Longformer](longformer/README.md)|Local and global attention with dilated window products and gradients|C550|Local holdout|[Guide](longformer/bundle/EVALUATION.md) · [Data](longformer/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/longformer-maca.zip) · [Repo](https://github.com/MXPilot-coder/longformer-maca)|
|[Mooncake](mooncake/README.md)|Host-staged tensor transport over loopback TCP|C500|Historical|[Guide](mooncake/bundle/EVALUATION.md) · [Data](mooncake/bundle/raw-tcp-evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/mooncake-maca.zip) · [Repo](https://github.com/MXPilot-coder/mooncake-maca)|
|[Quest](quest/README.md)|Paged KV caching and multi-step decoding under a fixed budget|C550|Paired runs|[Guide](quest/bundle/EVALUATION.md) · [Data](quest/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/quest-maca.zip) · [Repo](https://github.com/MXPilot-coder/quest-maca)|

## Quantization (10)

|Project|Scope|Device|Evidence|Replay|Download|
|---|---|---|---|---|---|
|[Optimum Quanto](optimum-quanto/README.md)|INT2 and INT4 unpacking and mixed quantization for Qwen3|C500|E2|[Guide](optimum-quanto/bundle/EVALUATION.md) · [Data](optimum-quanto/bundle/evidence/result.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/optimum-quanto-maca.zip) · [Repo](https://github.com/MXPilot-coder/optimum-quanto-maca)|
|[bitsandbytes](bitsandbytes/README.md)|NF4 quantization, Linear4bit inference and state reload|C550|Development rerun|[Guide](bitsandbytes/bundle/EVALUATION.md) · [Data](bitsandbytes/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/bitsandbytes-maca.zip) · [Repo](https://github.com/MXPilot-coder/bitsandbytes-maca)|
|[GPTQ](gptq/README.md)|Quant3Linear three-bit weight unpacking and a small OPT inference pass|C550|Paired runs|[Guide](gptq/bundle/EVALUATION.md) · [Data](gptq/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/gptq-maca.zip) · [Repo](https://github.com/MXPilot-coder/gptq-maca)|
|[HQQ](hqq/README.md)|Four-bit group packing, dequantization and three-layer FP16 inference|C550|Development rerun|[Guide](hqq/bundle/EVALUATION.md) · [Data](hqq/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/hqq-maca.zip) · [Repo](https://github.com/MXPilot-coder/hqq-maca)|
|[Neural Compressor](neural-compressor/README.md)|RTN INT4 weight quantization and INC weight-only reload|C550|Development rerun|[Guide](neural-compressor/bundle/EVALUATION.md) · [Data](neural-compressor/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/neural-compressor-maca.zip) · [Repo](https://github.com/MXPilot-coder/neural-compressor-maca)|
|[QuaRot](quarot/README.md)|Hadamard rotations and simulated quantization|C550|Paired runs|[Guide](quarot/bundle/EVALUATION.md) · [Data](quarot/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/quarot-maca.zip) · [Repo](https://github.com/MXPilot-coder/quarot-maca)|
|[QuIP#](quip-sharp/README.md)|E8P12 weight decoding, Hadamard transforms and two-layer inference|C550|Development rerun|[Guide](quip-sharp/bundle/EVALUATION.md) · [Data](quip-sharp/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/quip-sharp-maca.zip) · [Repo](https://github.com/MXPilot-coder/quip-sharp-maca)|
|[SmoothQuant](smoothquant/README.md)|Activation calibration, weight smoothing and a W8A8 OPT forward pass|C550|Paired runs|[Guide](smoothquant/bundle/EVALUATION.md) · [Data](smoothquant/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/smoothquant-maca.zip) · [Repo](https://github.com/MXPilot-coder/smoothquant-maca)|
|[SqueezeLLM](squeezellm/README.md)|Four-bit lookup, sparse residuals and a three-layer classifier|C550|Paired runs|[Guide](squeezellm/bundle/EVALUATION.md) · [Data](squeezellm/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/squeezellm-maca.zip) · [Repo](https://github.com/MXPilot-coder/squeezellm-maca)|
|[Vector Quantize PyTorch](vector-quantize-pytorch/README.md)|Grouped residual vector quantization, code lookup and reconstruction|C550|Paired runs|[Guide](vector-quantize-pytorch/bundle/EVALUATION.md) · [Data](vector-quantize-pytorch/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/vector-quantize-pytorch-maca.zip) · [Repo](https://github.com/MXPilot-coder/vector-quantize-pytorch-maca)|

## Serving (5)

|Project|Scope|Device|Evidence|Replay|Download|
|---|---|---|---|---|---|
|[LitServe](litserve/README.md)|Automatic device discovery and batched Banking77 classification|C500|E2|[Guide](litserve/bundle/EVALUATION.md) · [Data](litserve/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/litserve-maca.zip) · [Repo](https://github.com/MXPilot-coder/litserve-maca)|
|[LightLLM](lightllm/README.md)|Prefill shared memory and Boolean scatter masks|C500|Historical|[Guide](lightllm/bundle/EVALUATION.md) · [Data](lightllm/bundle/holdout/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/lightllm-maca.zip) · [Repo](https://github.com/MXPilot-coder/lightllm-maca)|
|[SGLang-MetaX](sglang/README.md)|Single-device BF16 Qwen3 inference with Triton attention|C500|Historical|[Guide](sglang/bundle/EVALUATION.md) · [Data](sglang/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/sglang-maca.zip) · [Repo](https://github.com/MXPilot-coder/sglang-maca)|
|[Transformers](transformers/README.md)|Streaming and standard HTTP responses from a local Qwen service|C500|Historical|[Guide](transformers/bundle/EVALUATION.md) · [Data](transformers/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/transformers-maca.zip) · [Repo](https://github.com/MXPilot-coder/transformers-maca)|
|[vLLM](vllm/README.md)|Serving and KV reuse over shared storage|C500|Historical|[Guide](vllm/bundle/EVALUATION.md) · [Data](vllm/bundle/pd-evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/vllm-maca.zip) · [Repo](https://github.com/MXPilot-coder/vllm-maca)|

## Inference and decoding (6)

|Project|Scope|Device|Evidence|Replay|Download|
|---|---|---|---|---|---|
|[CTranslate2](ctranslate2/README.md)|C++ FP32 greedy translation with CPU comparison|C550|E2|[Guide](ctranslate2/bundle/EVALUATION.md) · [Data](ctranslate2/bundle/results/result.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/ctranslate2-maca.zip) · [Repo](https://github.com/MXPilot-coder/ctranslate2-maca)|
|[DeepInfer](deepinfer/README.md)|Last-layer sliding-window replay with Qwen3|C500|Historical|[Guide](deepinfer/bundle/EVALUATION.md) · [Data](deepinfer/bundle/evaluation-repeat.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/deepinfer-maca.zip)|
|[FlexLLMGen](flexllmgen/README.md)|Layer placement, batched generation and KV cache I/O on a small OPT model|C550|Paired runs|[Guide](flexllmgen/bundle/EVALUATION.md) · [Data](flexllmgen/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/flexllmgen-maca.zip) · [Repo](https://github.com/MXPilot-coder/flexllmgen-maca)|
|[llama.cpp](llama-cpp/README.md)|GGML matrix multiplication with mcBLAS and HTTP inference|C500|Historical|[Guide](llama-cpp/bundle/EVALUATION.md) · [Data](llama-cpp/bundle/qa/guard/smol/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/llama-cpp-maca.zip) · [Repo](https://github.com/MXPilot-coder/llama-cpp-maca)|
|[NanoChat](nanochat/README.md)|Isolating training dependencies and correcting cached chunk decoding|C500|Historical|[Guide](nanochat/bundle/EVALUATION.md) · [Data](nanochat/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/nanochat-maca.zip) · [Repo](https://github.com/MXPilot-coder/nanochat-maca)|
|[Punica](punica/README.md)|Segmented LoRA projections in a Llama MLP|C550|Paired runs|[Guide](punica/bundle/EVALUATION.md) · [Data](punica/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/punica-maca.zip) · [Repo](https://github.com/MXPilot-coder/punica-maca)|

## Retrieval (2)

|Project|Scope|Device|Evidence|Replay|Download|
|---|---|---|---|---|---|
|[FAISS](faiss/README.md)|Native FP32 Flat and IVFFlat search|C500|E2|[Guide](faiss/bundle/EVALUATION.md) · [Data](faiss/bundle/release-replay/replay.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/faiss-maca.zip) · [Repo](https://github.com/MXPilot-coder/faiss-maca)|
|[Sentence Transformers](sentence-transformers/README.md)|Explicit MetaX device selection and MiniLM retrieval|C500|Historical|[Guide](sentence-transformers/bundle/EVALUATION.md) · [Data](sentence-transformers/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/sentence-transformers-maca.zip) · [Repo](https://github.com/MXPilot-coder/sentence-transformers-maca)|

## Vision (4)

|Project|Scope|Device|Evidence|Replay|Download|
|---|---|---|---|---|---|
|[Deformable DETR](deformable-detr/README.md)|Device fallback and first derivatives for multiscale deformable attention|C550|Local holdout|[Guide](deformable-detr/bundle/EVALUATION.md) · [Data](deformable-detr/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/deformable-detr-maca.zip) · [Repo](https://github.com/MXPilot-coder/deformable-detr-maca)|
|[MMagic](mmagic/README.md)|BasicVSRNet 4× video upscaling with convolution precision restoration|C550|Local holdout|[Guide](mmagic/bundle/EVALUATION.md) · [Data](mmagic/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/mmagic-maca.zip) · [Repo](https://github.com/MXPilot-coder/mmagic-maca)|
|[PyTorch3D](pytorch3d/README.md)|Rigid point-cloud registration using tensor ICP without the native extension|C550|Development rerun|[Guide](pytorch3d/bundle/EVALUATION.md) · [Data](pytorch3d/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/pytorch3d-maca.zip) · [Repo](https://github.com/MXPilot-coder/pytorch3d-maca)|
|[PyTracking](pytracking/README.md)|ATOM box scoring, iterative refinement and scale updates|C550|Development rerun|[Guide](pytracking/bundle/EVALUATION.md) · [Data](pytracking/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/pytracking-maca.zip) · [Repo](https://github.com/MXPilot-coder/pytracking-maca)|

## Audio and speech (5)

|Project|Scope|Device|Evidence|Replay|Download|
|---|---|---|---|---|---|
|[HiFi-GAN](hifi-gan/README.md)|Variable-length upsampling, residual fusion and PCM values|C550|Development rerun|[Guide](hifi-gan/bundle/EVALUATION.md) · [Data](hifi-gan/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/hifi-gan-maca.zip) · [Repo](https://github.com/MXPilot-coder/hifi-gan-maca)|
|[Tacotron 2](tacotron2/README.md)|Batched variable-length text IDs to Mel features with gated stopping|C550|Paired runs|[Guide](tacotron2/bundle/EVALUATION.md) · [Data](tacotron2/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/tacotron2-maca.zip) · [Repo](https://github.com/MXPilot-coder/tacotron2-maca)|
|[WaveGlow](waveglow/README.md)|FP32 flow evaluation, inversion and precision restoration|C550|Paired runs|[Guide](waveglow/bundle/EVALUATION.md) · [Data](waveglow/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/waveglow-maca.zip) · [Repo](https://github.com/MXPilot-coder/waveglow-maca)|
|[WaveRNN](wavernn/README.md)|Mel upsampling, dual-GRU generation, mixture sampling and PCM checks|C550|Development rerun|[Guide](wavernn/bundle/EVALUATION.md) · [Data](wavernn/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/wavernn-maca.zip) · [Repo](https://github.com/MXPilot-coder/wavernn-maca)|
|[whisper.cpp](whisper-cpp/README.md)|Command-line transcription using mcBLAS|C500|Historical|[Guide](whisper-cpp/bundle/EVALUATION.md) · [Data](whisper-cpp/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/whisper-cpp-maca.zip) · [Repo](https://github.com/MXPilot-coder/whisper-cpp-maca)|

## Structured generation (5)

|Project|Scope|Device|Evidence|Replay|Download|
|---|---|---|---|---|---|
|[Guidance](guidance/README.md)|Constrained JSON decoding with Transformers and LLGuidance|C500|Historical|[Guide](guidance/bundle/EVALUATION.md) · [Data](guidance/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/guidance-maca.zip) · [Repo](https://github.com/MXPilot-coder/guidance-maca)|
|[LLGuidance](llguidance/README.md)|Applying host grammar bitmasks to device logits|C500|Historical|[Guide](llguidance/bundle/EVALUATION.md) · [Data](llguidance/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/llguidance-maca.zip) · [Repo](https://github.com/MXPilot-coder/llguidance-maca)|
|[LM Format Enforcer](lm-format-enforcer/README.md)|Greedy decoding under JSON schema constraints|C500|Historical|[Guide](lm-format-enforcer/bundle/EVALUATION.md) · [Data](lm-format-enforcer/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/lm-format-enforcer-maca.zip) · [Repo](https://github.com/MXPilot-coder/lm-format-enforcer-maca)|
|[Outlines](outlines/README.md)|Schema-constrained JSON generation|C500|Historical|[Guide](outlines/bundle/EVALUATION.md) · [Data](outlines/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/outlines-maca.zip) · [Repo](https://github.com/MXPilot-coder/outlines-maca)|
|[XGrammar](xgrammar/README.md)|Host-side grammar masking with Qwen on the device|C500|Historical|[Guide](xgrammar/bundle/EVALUATION.md) · [Data](xgrammar/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/xgrammar-maca.zip) · [Repo](https://github.com/MXPilot-coder/xgrammar-maca)|

## Clients and agents (5)

|Project|Scope|Device|Evidence|Replay|Download|
|---|---|---|---|---|---|
|[Instructor](instructor/README.md)|Structured integer responses and strict validation|C500|Historical|[Guide](instructor/bundle/EVALUATION.md) · [Data](instructor/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/instructor-maca.zip) · [Repo](https://github.com/MXPilot-coder/instructor-maca)|
|[LangChain OpenAI](langchain/README.md)|Local chat requests and streaming responses|C500|Historical|[Guide](langchain/bundle/EVALUATION.md) · [Data](langchain/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/langchain-maca.zip) · [Repo](https://github.com/MXPilot-coder/langchain-maca)|
|[OpenAI Agents SDK](openai-agents-python/README.md)|Local chat requests, token usage and model turns|C500|Historical|[Guide](openai-agents-python/bundle/EVALUATION.md) · [Data](openai-agents-python/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/openai-agents-python-maca.zip)|
|[OpenAI Python](openai-python/README.md)|Model discovery and streaming chat against a local endpoint|C500|Historical|[Guide](openai-python/bundle/EVALUATION.md) · [Data](openai-python/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/openai-python-maca.zip)|
|[Pydantic AI](pydantic-ai/README.md)|Typed responses from a local Qwen service|C500|Historical|[Guide](pydantic-ai/bundle/EVALUATION.md) · [Data](pydantic-ai/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/pydantic-ai-maca.zip) · [Repo](https://github.com/MXPilot-coder/pydantic-ai-maca)|

## Tools (1)

|Project|Scope|Device|Evidence|Replay|Download|
|---|---|---|---|---|---|
|[NVBench](nvbench/README.md)|MACA build detection, device timing and copy checks|C500|E2|[Guide](nvbench/bundle/EVALUATION.md) · [Data](nvbench/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/nvbench-maca.zip) · [Repo](https://github.com/MXPilot-coder/nvbench-maca)|

## Files and licensing

Each `bundle/` preserves the Git tree of its original public release. Treat it as the delivery root when following the original guides. Some experiments use patches or adapters and require a pinned upstream checkout. The 25 C550 research packages also include full modified files in `adapted/`. Refer to the license and provenance in each package, including any separate terms for weights and datasets.
