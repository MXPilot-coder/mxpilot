# DeepInfer bounded replay on C500

[English](README.md) · [简体中文](README.zh-CN.md)

This experiment keeps 27 producer layers of pinned Qwen3-0.6B and implements DeepInfer’s sliding-window consumer semantics in its final layer. It uses FP32 and a single C500, with a local safetensors handoff between two processes. The upstream build entry point accepts NVIDIA or Ascend. Full-model DeepSeek execution, cross-device transport and performance remain unmeasured.

Each run passed 4/4 cases with all eight continuation tokens matching. Maximum absolute logit difference was 3.636e-5. The 1,024-token case kept 140 consumer rows. All 27 producer layers retained their original state.

[Source](replay.py) · [Evaluation and reproduction](EVALUATION.md) · [Pinned upstream](https://github.com/deepseek-ai/DeepInfer/tree/68f0edbe7f273b2465303b014a5b763b0d3643df)
