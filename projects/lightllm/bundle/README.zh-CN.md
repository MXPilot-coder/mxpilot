# LightLLM v1.1.0 单卡 MACA 适配

[English](README.md) · [简体中文](README.zh-CN.md)

原版在 C500 启动时为 prefill 申请 98,304 字节共享内存，超过 65,536 字节上限。补丁给 MetaX 设备选择 64 的 tile，并修复 token scatter 的布尔 mask。模型用 C500 执行，词频统计使用上游已有的 CPU 路径。

新进程两轮各通过 4/4 检查。每轮 4 条串行／并发序列完全一致，32/32 个输出 token 落在 CPU top-3，拒绝非法输出上限后可继续复跑。单卡 BF16、短续写和合成样本，尚无严格 E2 评审、CUDA 性能或跨卡验收。

[固定上游](https://github.com/ModelTC/lightllm/tree/0f5d0ccf98b654e77fe9b0d9de81bda19cb907ad) · [评测与复跑](EVALUATION.zh-CN.md)

## 公开问答负载复验

单卡 C500 BF16 实测 Qwen2.5-1.5B-Instruct。固定 SQuAD 样本完全匹配 8/8，串并行一致，33/33 个生成 token 位于同前缀 CPU 参考 top-3。错误请求被拒绝，随后有效请求恢复。本次交付包含原两份补丁，独立 v1 价值评审待完成。

[评测计划](squad/plan.json) · [评测结果](squad/evaluation.json)

## 同卡上游对照

关闭两份源码补丁后，同一 C500 的 prefill 申请 98,304 字节，超出 65,536 字节上限，服务启动失败。

[退出回执](squad/without-patches-status.json) · [失败摘录](squad/without-patches.txt) · [待独立复评的评测回执](assessment.json)

## 独立样本与上游归属

八条额外冻结样本在 C500 和 FP32 CPU 贪心生成中均答对 5/8，标准化答案逐条一致，低于预设 6/8。对提交 6fdb314e 的独立价值复评为 67.5 分。

固定 v1.1.0 的补丁是兼容回移。较早的上游开发提交已有 MetaX tile 64 和掩码布尔转换的同类修改。其二进制运行仍待核验。本次交付保留兼容性证据，当前范围不进入统一 v1 正式迁移计数。

[样本计划](holdout/plan.json) · [C500 失败回执](holdout/evaluation.json) · [CPU 诊断](holdout/cpu-diagnostic.json) · [独立评审](holdout/independent-review.json) · [固定版本源码](holdout/upstream-provenance.json) · [PR #1198](https://github.com/ModelTC/LightLLM/pull/1198) · [PR #1335](https://github.com/ModelTC/LightLLM/pull/1335)
