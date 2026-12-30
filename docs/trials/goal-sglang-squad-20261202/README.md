# SGLang · C500 上的 SQuAD 双模型复评

批次 `maca-goal-sglang-squad-20261202-a`，复用任务 `ssh_5a211f50-e71d-4635-ac00-b5ba9e9fbbc1` 的适配构建。单张 MetaX C500、MACA 3.3.0.15、mcPyTorch 2.8.0+metax3.3.0.2、BF16。固定八条 SQuAD v1.1 样本，两种模型的确定性模式各需达到 6/8 完全匹配。串行和并发 4 的内容、结束原因和请求用量须逐条一致，并验证无效模型请求和恢复请求。 [固定计划](plan.json) · [评测器](evaluate_scope.py) · [终态回执](run-01/status.json) · [原始文件摘要](run-01/evidence.sha256)

| 模型 | 模式 | 完全匹配 | 串行与并发一致 | GPU / 错误恢复 | 推理输入 / 输出 token |
| --- | --- | --- | --- | --- | --- |
| Qwen2.5-1.5B-Instruct | 确定性 | 8/8 | 8/8 | 通过 / 通过 | 4,424 / 66 |
| Qwen3-0.6B | 确定性 | 3/8 | 8/8 | 通过 / 通过 | 4,152 / 154 |
| Qwen3-0.6B | 普通对照 | 3/8 | 8/8 | 通过 / 通过 | 4,152 / 154 |

两种 Qwen3 模式在这个切片的回答、结束原因和 token 数一致。Qwen3 的五个失配中有三个输出含答案的长句或改写，另外两个给错实体或事件。总批次退出码为 1。普通模式也未达到答题质量线，现有证据不足以把失配归因到确定性补丁。数据量也不足以据此声明普通模式全局确定。 [Qwen2.5 原始结果](run-01/qwen25-deterministic/evaluation.json) · [Qwen3 确定性](run-01/qwen3-deterministic/evaluation.json) · [Qwen3 普通对照](run-01/qwen3-normal/evaluation.json)

三轮串行和并发请求合计 12,728 输入与 374 输出推理 token，另行保留恢复请求和负例。这个结果增加了已有发布的适用范围和已知限制，双模型验收仍待通过。数据引用遵循 SQuAD v1.1 的 CC BY-SA 4.0。 [SQuAD v1.1](https://rajpurkar.github.io/SQuAD-explorer/)
