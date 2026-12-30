# MXPilot candidate source audit

Started (UTC): 2026-11-17T06:44:20.087Z  
Completed (UTC): 2026-11-17T06:45:53.141Z

Read-only source: `http://127.0.0.1:48173/api/discovery` (GET). The audit queried 74 candidate records and 74 unique public source URLs.

## Results

- Repository candidates: 59; paper candidates: 15.
- HTTP 200: 73/74; URL checks requiring redirects: 0.
- Source outcomes: reachable: 73; timeout: 1.
- Missing commit: 63 overall; 48 repositories; 15 papers. Paper identifiers do not use repository commit semantics.

## What this establishes

The table records actual HTTP responses from the source URLs at the timestamps in the accompanying JSON. A reachable repository or paper URL is evidence that the source exists. It does not establish that every discovery field is accurate or that each candidate is a CUDA migration target.

- HTTP 200 establishes that the source URL responds, not that metadata, identity, CUDA relevance, quality, licensing, or migration results are verified.
- Repository commit values are reported metadata; commit objects were not fetched or validated.
- Paper entries are literature candidates, not executable CUDA projects.
- All candidate metadata remains source-reported. No repository code or benchmark was executed.
- 403/429/timeout/network errors leave source existence unverified; they do not prove a source is fabricated.

## Discovery metadata boundaries

Read-only inspection of the same remote discovery service also found:

- All 74 candidate records have `screening.status: not_run`; their scores are screening priorities, not execution or migration results.
- Only 11 of the 59 repositories have a recorded commit. A missing commit leaves the execution input unpinned; even recorded commits were not independently validated by this audit.
- The latest discovery scan reports `status: partial`. Some GitHub queries returned 403 and used cached data; the Hugging Face daily-papers provider reported a network error. These records cannot all be described as freshly verified discovery results.
- Ranking is explicitly rule-based: relevance, freshness, cumulative popularity, source evidence, and constrained feasibility. It is not an official trending feed or measured MetaX speedup.
- Some entries concern other accelerators, agent tools, or already-existing MACA integrations. Source availability alone does not establish that a candidate is a CUDA-to-MACA migration target.

## Method

At most 3 concurrent URL checks; each HTTP request times out after 12 seconds. Requests use HEAD, falling back to GET only for 405/501. Redirects are followed manually only to allowlisted public GitHub, arXiv, or Hugging Face hosts. No repository code is cloned or executed. No remote POST, SSH change, or task-state mutation is performed. Full per-URL timestamps, response codes, and redirect chains are retained in the JSON. Secrets, discovery settings, full README text, and full remote logs are excluded.

## Candidate results

| Candidate | Type | Public source | HTTP check | Reported commit |
| --- | --- | --- | --- | --- |
| RightNow-AI/autokernel | repository | [source](https://github.com/RightNow-AI/autokernel) | reachable (HTTP 200) | 77bfaa4b2d45 |
| linkedin/Liger-Kernel | repository | [source](https://github.com/linkedin/Liger-Kernel) | reachable (HTTP 200) | 83746f4007d1 |
| Gxj230958/TritonAscendBench | repository | [source](https://github.com/Gxj230958/TritonAscendBench) | reachable (HTTP 200) | 8a395c87f60a |
| flashinfer-ai/flashinfer | repository | [source](https://github.com/flashinfer-ai/flashinfer) | reachable (HTTP 200) | a0b040ea9d49 |
| pegainfer-project/pegainfer | repository | [source](https://github.com/pegainfer-project/pegainfer) | reachable (HTTP 200) | af149335429d |
| sgl-project/SpecForge | repository | [source](https://github.com/sgl-project/SpecForge) | reachable (HTTP 200) | 9f8daeb06aa9 |
| flashrt-project/FlashRT | repository | [source](https://github.com/flashrt-project/FlashRT) | reachable (HTTP 200) | f4fb66355a2c |
| vllm-project/speculators | repository | [source](https://github.com/vllm-project/speculators) | reachable (HTTP 200) | 86641afa66b1 |
| Leonccaa/ReVolta | repository | [source](https://github.com/Leonccaa/ReVolta) | reachable (HTTP 200) | ea26a47a6cf9 |
| An Empirical Study of Issues in GPU Kernel Libraries for LLM Systems | paper | [source](https://arxiv.org/abs/2611.09280v1) | reachable (HTTP 200) | Missing |
| meta-pytorch/tritonparse | repository | [source](https://github.com/meta-pytorch/tritonparse) | reachable (HTTP 200) | 3b431df38b53 |
| zengxiao-he/tessera | repository | [source](https://github.com/zengxiao-he/tessera) | reachable (HTTP 200) | 70a7533df11a |
| NVIDIA/Model-Optimizer | repository | [source](https://github.com/NVIDIA/Model-Optimizer) | reachable (HTTP 200) | Missing |
| inclusionAI/ASpec | repository | [source](https://github.com/inclusionAI/ASpec) | reachable (HTTP 200) | Missing |
| ForeSpark: Joint Draft and Verification Budget Scheduling for Parallel Speculative Decoding | paper | [source](https://arxiv.org/abs/2611.13442v2) | reachable (HTTP 200) | Missing |
| ForeSpark: Joint Draft and Verification Budget Scheduling for Parallel Speculative Decoding | paper | [source](https://arxiv.org/abs/2611.13442v1) | reachable (HTTP 200) | Missing |
| lightseekorg/TorchSpec | repository | [source](https://github.com/lightseekorg/TorchSpec) | reachable (HTTP 200) | Missing |
| harleyszhang/rapid_llm | repository | [source](https://github.com/harleyszhang/rapid_llm) | reachable (HTTP 200) | Missing |
| MetaX-MACA/mcoplib | repository | [source](https://github.com/MetaX-MACA/mcoplib) | reachable (HTTP 200) | Missing |
| dphnAI/sonar | repository | [source](https://github.com/dphnAI/sonar) | reachable (HTTP 200) | Missing |
| turboderp-org/exllamav3 | repository | [source](https://github.com/turboderp-org/exllamav3) | reachable (HTTP 200) | Missing |
| alibaba/rtp-llm | repository | [source](https://github.com/alibaba/rtp-llm) | reachable (HTTP 200) | Missing |
| jmaczan/tiny-vllm | repository | [source](https://github.com/jmaczan/tiny-vllm) | reachable (HTTP 200) | Missing |
| vllm-project/vllm | repository | [source](https://github.com/vllm-project/vllm) | reachable (HTTP 200) | Missing |
| MetaX-MACA/vLLM-metax | repository | [source](https://github.com/MetaX-MACA/vLLM-metax) | reachable (HTTP 200) | Missing |
| sgl-project/sglang | repository | [source](https://github.com/sgl-project/sglang) | reachable (HTTP 200) | Missing |
| wangmiaozero/pi-harness | repository | [source](https://github.com/wangmiaozero/pi-harness) | timeout | Missing |
| Picovoice/picollm | repository | [source](https://github.com/Picovoice/picollm) | reachable (HTTP 200) | Missing |
| MMFlash: Faster Speculative Decoding for Vision-Language Models | paper | [source](https://arxiv.org/abs/2611.18482v1) | reachable (HTTP 200) | Missing |
| Callo: Serving Cache-Miss Requests with Speculative Decoding on Invalidated KV under Prefill-Decode Disaggregation | paper | [source](https://arxiv.org/abs/2611.18459v1) | reachable (HTTP 200) | Missing |
| mlc-ai/web-llm | repository | [source](https://github.com/mlc-ai/web-llm) | reachable (HTTP 200) | Missing |
| alibaba/MNN | repository | [source](https://github.com/alibaba/MNN) | reachable (HTTP 200) | Missing |
| jayleaton/deepseek-v41-tensorfold-spark | repository | [source](https://github.com/jayleaton/deepseek-v41-tensorfold-spark) | reachable (HTTP 200) | Missing |
| rpamis/comet | repository | [source](https://github.com/rpamis/comet) | reachable (HTTP 200) | Missing |
| spiceai/spiceai | repository | [source](https://github.com/spiceai/spiceai) | reachable (HTTP 200) | Missing |
| warpfront/hipfire | repository | [source](https://github.com/warpfront/hipfire) | reachable (HTTP 200) | Missing |
| ashhart/TensorFold | repository | [source](https://github.com/ashhart/TensorFold) | reachable (HTTP 200) | Missing |
| xLLM-AI/xllm | repository | [source](https://github.com/xLLM-AI/xllm) | reachable (HTTP 200) | Missing |
| ZHangZHengEric/Sage | repository | [source](https://github.com/ZHangZHengEric/Sage) | reachable (HTTP 200) | Missing |
| Epistates/pmetal | repository | [source](https://github.com/Epistates/pmetal) | reachable (HTTP 200) | Missing |
| claw-eval/claw-eval | repository | [source](https://github.com/claw-eval/claw-eval) | reachable (HTTP 200) | Missing |
| RustingStudio/RustingStrata | repository | [source](https://github.com/RustingStudio/RustingStrata) | reachable (HTTP 200) | Missing |
| zhongkaifu/TensorSharp | repository | [source](https://github.com/zhongkaifu/TensorSharp) | reachable (HTTP 200) | Missing |
| lucasjinreal/Crane | repository | [source](https://github.com/lucasjinreal/Crane) | reachable (HTTP 200) | Missing |
| zolotukhin/zinc | repository | [source](https://github.com/zolotukhin/zinc) | reachable (HTTP 200) | Missing |
| responsibleai/ASSERT | repository | [source](https://github.com/responsibleai/ASSERT) | reachable (HTTP 200) | Missing |
| RobTand/prismaquant | repository | [source](https://github.com/RobTand/prismaquant) | reachable (HTTP 200) | Missing |
| KernelAudit: Contract-Aware Auditing of Validators for LLM-Generated GPU Kernels | paper | [source](https://arxiv.org/abs/2611.15506v1) | reachable (HTTP 200) | Missing |
| KernelMutate: Mutation-Guided Validation of Generated GPU Kernels | paper | [source](https://arxiv.org/abs/2611.15441v1) | reachable (HTTP 200) | Missing |
| Phrase-Level Speculative Decoding on a Frozen Target | paper | [source](https://arxiv.org/abs/2611.12464v1) | reachable (HTTP 200) | Missing |
| Reconstructing Fine-grained Memory Reuse Structure in GPU Kernels | paper | [source](https://arxiv.org/abs/2611.14741v1) | reachable (HTTP 200) | Missing |
| Mercor-Intelligence/archipelago | repository | [source](https://github.com/Mercor-Intelligence/archipelago) | reachable (HTTP 200) | Missing |
| paper-instruments/feather-train | repository | [source](https://github.com/paper-instruments/feather-train) | reachable (HTTP 200) | Missing |
| StargazerX0/SpecPilot | repository | [source](https://github.com/StargazerX0/SpecPilot) | reachable (HTTP 200) | Missing |
| katopz/katgpt-rs | repository | [source](https://github.com/katopz/katgpt-rs) | reachable (HTTP 200) | Missing |
| Jit-Roy/WeeLLM | repository | [source](https://github.com/Jit-Roy/WeeLLM) | reachable (HTTP 200) | Missing |
| Correct First, Fast Second: What a Local 7B Code Model Can and Cannot Do for GPU Kernel Optimization | paper | [source](https://arxiv.org/abs/2611.12079v2) | reachable (HTTP 200) | Missing |
| Towards Green Text Generation: Memory-Based Speculative Decoding | paper | [source](https://arxiv.org/abs/2611.16714v1) | reachable (HTTP 200) | Missing |
| D-REAL: Acceptance-Length Optimization with Unbiased Gradients for Speculative Decoding | paper | [source](https://arxiv.org/abs/2611.10432v1) | reachable (HTTP 200) | Missing |
| Multi-Future Drafting: Mixture Block Drafters for Tree-Verified Speculative Decoding | paper | [source](https://arxiv.org/abs/2611.13017v1) | reachable (HTTP 200) | Missing |
| JeiKeiLim/tenet | repository | [source](https://github.com/JeiKeiLim/tenet) | reachable (HTTP 200) | Missing |
| King-ty/speculators | repository | [source](https://github.com/King-ty/speculators) | reachable (HTTP 200) | Missing |
| lightseekorg/tokenspeed | repository | [source](https://github.com/lightseekorg/tokenspeed) | reachable (HTTP 200) | Missing |
| DForkTree: Accelerating Speculative Decoding with Fork-Aware Block Diffusion Draft Trees | paper | [source](https://arxiv.org/abs/2611.12356v2) | reachable (HTTP 200) | Missing |
| REAL Loss: Optimizing Real Expected Acceptance Length for Speculative Decoding | paper | [source](https://arxiv.org/abs/2611.14399v1) | reachable (HTTP 200) | Missing |
| Dao-AILab/flash-attention | repository | [source](https://github.com/Dao-AILab/flash-attention) | reachable (HTTP 200) | Missing |
| SafeAILab/EAGLE | repository | [source](https://github.com/SafeAILab/EAGLE) | reachable (HTTP 200) | Missing |
| harbor-framework/harbor | repository | [source](https://github.com/harbor-framework/harbor) | reachable (HTTP 200) | Missing |
| z-lab/dflash | repository | [source](https://github.com/z-lab/dflash) | reachable (HTTP 200) | Missing |
| karpathy/autoresearch | repository | [source](https://github.com/karpathy/autoresearch) | reachable (HTTP 200) | Missing |
| MetaX-MACA/Physics | repository | [source](https://github.com/MetaX-MACA/Physics) | reachable (HTTP 200) | Missing |
| MetaX-MACA/goutils | repository | [source](https://github.com/MetaX-MACA/goutils) | reachable (HTTP 200) | Missing |
| MetaX-MACA/verl-metax | repository | [source](https://github.com/MetaX-MACA/verl-metax) | reachable (HTTP 200) | Missing |
| MetaX-MACA/WeatherForecast | repository | [source](https://github.com/MetaX-MACA/WeatherForecast) | reachable (HTTP 200) | Missing |
