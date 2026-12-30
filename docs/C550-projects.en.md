# MXPilot project directory

[简体中文](C550-projects.md) · [English](C550-projects.en.md) · [JSON](C550-projects.json) · [MXPilot](../README.en.md)

2026-12-28 · 52 public upstream projects. This release adds 25 C550 research packages to 27 earlier projects. Six of the earlier projects meet the criteria for the 50-project goal.

## Where to start

- **Read results**. Choose a new package and follow the case table in `EVALUATION.md` to the individual numerical records.
- **Check the saved evidence**. The example below uses DuoAttention. After cloning, only Python 3.10+ is needed.
- **Apply or replay**. Download the pinned upstream archive following the package README. Check the SHA-256 with `--check-patch`, then use `--export` to prepare a fresh source tree. A hardware replay needs the specified vendor environment.

~~~bash
git clone https://www.gitlink.org.cn/MXPilot/maca-duo-attention-4c14327b.git
cd maca-duo-attention-4c14327b
python3 -IB evaluate.py --verify
~~~

Look for `VERIFIED` after the offline check. Use `--run` on a C550 to execute the candidate tests.

## 25 C550 research packages

The packages cover bounded local tests. Four used independent fixtures, 13 used paired stock and patched runs, and eight repeated development tests. None has formal E2/E3 status. Each includes bilingual documentation, upstream license, patch, input generators, records and replay commands.

### Attention and KV cache

|Project|Tested workload|Evidence|
|---|---|---|
|[DuoAttention](https://www.gitlink.org.cn/MXPilot/maca-duo-attention-4c14327b)|Chunked prefill and incremental decoding with a hybrid Llama KV cache|Independent fixtures|
|[Fast Transformers](https://www.gitlink.org.cn/MXPilot/maca-fast-transformers-32c96a14)|Local attention products for variable-length classification|Paired replay|
|[KIVI](https://www.gitlink.org.cn/MXPilot/maca-kivi-5dafedbb)|Two-bit KV cache updates and successive Llama attention decode steps|Paired replay|
|[LMDeploy](https://www.gitlink.org.cn/MXPilot/maca-lmdeploy-bab0399b)|Paged cache writes, prefill and causal attention decoding|Paired replay|
|[Longformer](https://www.gitlink.org.cn/MXPilot/maca-longformer-4f123d47)|Local and global attention with dilated window products and gradients|Independent fixtures|
|[Quest](https://www.gitlink.org.cn/MXPilot/maca-quest-3eeaee90)|Paged KV caching and multi-step decoding under a fixed budget|Paired replay|

### Quantization and low-bit weights

|Project|Tested workload|Evidence|
|---|---|---|
|[bitsandbytes](https://www.gitlink.org.cn/MXPilot/maca-bitsandbytes-1820a707)|NF4 quantization, Linear4bit inference and state reload|Development replay|
|[GPTQ](https://www.gitlink.org.cn/MXPilot/maca-gptq-df3acaba)|Quant3Linear three-bit weight unpacking and a small OPT inference pass|Paired replay|
|[HQQ](https://www.gitlink.org.cn/MXPilot/maca-hqq-550e27d2)|Four-bit group packing, dequantization and three-layer FP16 inference|Development replay|
|[Neural Compressor](https://www.gitlink.org.cn/MXPilot/maca-neural-compressor-a4bc1668)|RTN INT4 weight quantization and INC weight-only reload|Development replay|
|[QuaRot](https://www.gitlink.org.cn/MXPilot/maca-quarot-f14f2c0d)|Hadamard rotations and simulated quantization|Paired replay|
|[QuIP#](https://www.gitlink.org.cn/MXPilot/maca-quip-sharp-0d062cd2)|E8P12 weight decoding, Hadamard transforms and two-layer inference|Development replay|
|[SmoothQuant](https://www.gitlink.org.cn/MXPilot/maca-smoothquant-eb9a98b7)|Activation calibration, weight smoothing and a W8A8 OPT forward pass|Paired replay|
|[SqueezeLLM](https://www.gitlink.org.cn/MXPilot/maca-squeezellm-21fd49f9)|Four-bit lookup, sparse residuals and a three-layer classifier|Paired replay|
|[Vector Quantize PyTorch](https://www.gitlink.org.cn/MXPilot/maca-vector-quantize-pytorch-92a38e34)|Grouped residual vector quantization, code lookup and reconstruction|Paired replay|

### Generation and inference

|Project|Tested workload|Evidence|
|---|---|---|
|[FlexLLMGen](https://www.gitlink.org.cn/MXPilot/maca-flexllmgen-fb90a79e)|Layer placement, batched generation and KV cache I/O on a small OPT model|Paired replay|
|[Punica](https://www.gitlink.org.cn/MXPilot/maca-punica-68ce9af7)|Segmented LoRA projections in a Llama MLP|Paired replay|

### Vision and 3D

|Project|Tested workload|Evidence|
|---|---|---|
|[Deformable DETR](https://www.gitlink.org.cn/MXPilot/maca-deformable-detr-38a0a487)|Device fallback and first derivatives for multiscale deformable attention|Independent fixtures|
|[MMagic](https://www.gitlink.org.cn/MXPilot/maca-mmagic-fba3cbb0)|BasicVSRNet 4× video upscaling with convolution precision restoration|Independent fixtures|
|[PyTorch3D](https://www.gitlink.org.cn/MXPilot/maca-pytorch3d-dc021e28)|Rigid point-cloud registration using tensor ICP without the native extension|Development replay|
|[PyTracking](https://www.gitlink.org.cn/MXPilot/maca-pytracking-94092564)|ATOM box scoring, iterative refinement and scale updates|Development replay|

### Speech and audio

|Project|Tested workload|Evidence|
|---|---|---|
|[HiFi-GAN](https://www.gitlink.org.cn/MXPilot/maca-hifi-gan-e91b0502)|Variable-length upsampling, residual fusion and PCM values|Development replay|
|[Tacotron 2](https://www.gitlink.org.cn/MXPilot/maca-tacotron2-2e6ddc7b)|Batched variable-length text IDs to Mel features with gated stopping|Paired replay|
|[WaveGlow](https://www.gitlink.org.cn/MXPilot/maca-waveglow-41e7263d)|FP32 flow evaluation, inversion and precision restoration|Paired replay|
|[WaveRNN](https://www.gitlink.org.cn/MXPilot/maca-wavernn-ab288ad1)|Mel upsampling, dual-GRU generation, mixture sampling and PCM checks|Development replay|

**Known limits**. Longformer still fails its optional package import. Use the tested source modules. Run MMagic and WaveGlow in separate processes because they change precision settings. Each claim is confined to the listed workload.

## 6 public projects with independent E2 acceptance

These six belong to the original 27. Scope is limited to each recorded plan. The CTranslate2 repair restores the runner and holdout paths. Its 21 saved checks passed offline verification. The original hardware assessment stands.

|Repository|Accepted scope|Score|
|---|---|---:|
|[huggingface/optimum-quanto](https://www.gitlink.org.cn/MXPilot/maca-optimum-quanto-bdd8d091)|INT2/INT4 unpack and mixed quantization|77.50|
|[NVIDIA/nvbench](https://www.gitlink.org.cn/MXPilot/maca-nvbench-58f65bad)|GPU event timing and device copies|73.75|
|[facebookresearch/faiss](https://www.gitlink.org.cn/MXPilot/maca-faiss-fcf34f80)|Single-card Flat and IVFFlat retrieval|71.25|
|[Lightning-AI/LitServe](https://www.gitlink.org.cn/MXPilot/maca-litserve-32d71703)|Batched support-ticket classification|71.25|
|[psmarter/mini-infer](https://www.gitlink.org.cn/MXPilot/maca-mini-infer-132f9119)|Two workers on one card with host-staged KV|67.50|
|[OpenNMT/CTranslate2](https://www.gitlink.org.cn/MXPilot/maca-ctranslate2-675c7abf)|C++ FP32 greedy transliteration|61.25|

## 21 other historical projects

These repositories preserve earlier compatibility experiments and evaluations. Entries indicate public availability only. Read each project’s original scope and limitations.

### Inference, caching and libraries

- [ggml-org/llama.cpp](https://www.gitlink.org.cn/MXPilot/maca-llama-cpp-1850b235)
- [ModelTC/lightllm](https://www.gitlink.org.cn/MXPilot/maca-lightllm-d6cedf65)
- [MetaX-MACA/sglang](https://www.gitlink.org.cn/MXPilot/maca-sglang-5c52ca40)
- [ggml-org/whisper.cpp](https://www.gitlink.org.cn/MXPilot/maca-whisper-cpp-b3f9f8da)
- [karpathy/nanochat](https://www.gitlink.org.cn/MXPilot/maca-nanochat-f0a12fb0)
- [MetaX-MACA/Mooncake](https://www.gitlink.org.cn/MXPilot/maca-mooncake-12beffaa)
- [mlc-ai/xgrammar](https://www.gitlink.org.cn/MXPilot/maca-xgrammar-6e37fb36)
- [huggingface/transformers](https://www.gitlink.org.cn/MXPilot/maca-transformers-e5346d3a)

### Serving, integrations and structured outputs

- [guidance-ai/guidance](https://www.gitlink.org.cn/MXPilot/maca-guidance-11f2950f)
- [huggingface/sentence-transformers](https://www.gitlink.org.cn/MXPilot/maca-sentence-transformers-28f400cd)
- [vllm-project/vllm](https://www.gitlink.org.cn/MXPilot/maca-vllm-590a2bad)
- [dottxt-ai/outlines](https://www.gitlink.org.cn/MXPilot/maca-outlines-9bd220e9)
- [LMCache/LMCache](https://www.gitlink.org.cn/MXPilot/maca-lmcache-516adbd3)
- [microsoft/llguidance](https://www.gitlink.org.cn/MXPilot/maca-llguidance-a8facc25)
- [noamgat/lm-format-enforcer](https://www.gitlink.org.cn/MXPilot/maca-lm-format-enforcer-0e075ecf)
- [pydantic/pydantic-ai](https://www.gitlink.org.cn/MXPilot/maca-pydantic-ai-d7df01fd)
- [instructor-ai/instructor](https://www.gitlink.org.cn/MXPilot/maca-instructor-4febaa47)
- [langchain-ai/langchain](https://www.gitlink.org.cn/MXPilot/maca-langchain-b2e91015)
- [openai/openai-agents-python](https://www.gitlink.org.cn/MXPilot/maca-openai-agents-python-788131d4)
- [openai/openai-python](https://www.gitlink.org.cn/MXPilot/maca-openai-python-478b5bc7)
- [deepseek-ai/DeepInfer](https://www.gitlink.org.cn/MXPilot/maca-deepinfer-5c74adfc)

## Verifying versions

Run `git rev-parse HEAD` in a project repository and compare the result with `head` in the [JSON directory](C550-projects.json). The `commit` field identifies the upstream revision. See [Unified Evaluation v1](MIGRATION_EVALUATION_STANDARD.md).
