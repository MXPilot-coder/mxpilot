# mini-infer · MXPilot MACA

[English](README.md) · [简体中文](README.zh-CN.md)

Single-C500 FP16 two-worker Prefill/Decode with host-staged KV for Qwen3-0.6B.

One Qwen3 revision and Transformers 4.57.3. Scope covers host-staged KV. Direct transfer, RDMA, multi-card and capacity benchmarks remain untested.

- [Evaluation / 评测](EVALUATION.md)
- [C500 replay / 实卡回执](evidence/result.json)
- [mini-cache.patch](mini-cache.patch)
- [mini-import.patch](mini-import.patch)
