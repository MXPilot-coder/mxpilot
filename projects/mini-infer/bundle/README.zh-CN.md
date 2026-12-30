# mini-infer · MXPilot MACA

[English](README.md) · [简体中文](README.zh-CN.md)

在单张 C500 上运行 Qwen3-0.6B FP16 双进程 Prefill/Decode，并经主机内存交接 KV。

覆盖固定 Qwen3 版本和 Transformers 4.57.3 的主机中转路径。设备直传、RDMA、多卡和容量测试待测。

- [Evaluation / 评测](EVALUATION.zh-CN.md)
- [C500 replay / 实卡回执](evidence/result.json)
- [mini-cache.patch](mini-cache.patch)
- [mini-import.patch](mini-import.patch)
