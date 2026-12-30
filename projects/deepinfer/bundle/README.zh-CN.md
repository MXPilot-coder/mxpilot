# DeepInfer 后缀回放机制的 C500 实验

[English](README.md) · [简体中文](README.zh-CN.md)

使用固定的 Qwen3-0.6B 权重、FP32 与单张 C500，保留 27 层 producer，在最后一层实现 DeepInfer 的滑窗 consumer 机制。Prefill 和 Decode 通过同节点 safetensors 文件交接。官方 DeepInfer 构建入口只接受 NVIDIA 与昇腾。完整 DeepSeek 模型、跨卡通信以及性能未测。

两轮各 4/4 用例通过，所有 8 个续解码 token 一致。汇总最大 logits 绝对误差 3.636e-5。1024 token 用例的 consumer 行数从 1024 降到 140，27 层 producer 不变。

[源码入口](replay.py) · [评测与复跑](EVALUATION.zh-CN.md) · [固定上游](https://github.com/deepseek-ai/DeepInfer/tree/68f0edbe7f273b2465303b014a5b763b0d3643df)
