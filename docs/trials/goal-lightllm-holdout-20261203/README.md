# LightLLM · 独立样本复验与上游归属

沿用 Qwen2.5-1.5B-Instruct、原质量阈值和同一对源码补丁，预先冻结原公开回归切片之后的八个不同 SQuAD v1.1 样本。C500 两组正式请求合计 5,014 输入 token 和 74 输出 token。设备进程、串并行一致、同前缀 CPU top-3 和失败恢复通过，完全匹配 **5/8**，低于 **6/8** 的门槛。GPU 端记录的 37/37 输出 token 全部位于 CPU 参考 top-3。 [计划](plan.json) · [C500 终态](run-01/status.json) · [实测结果](run-01/evidence/evaluation.json)

随后用相同输入独立运行 FP32 CPU 贪心生成。CPU 与 C500 的 8 条标准化回答全部一致，CPU 同为 5/8。两端复现了相同的答案偏差，原门槛与失败回执照原样保存。 [CPU 诊断](cpu-diagnostic.json) · [复跑脚本](diagnose_cpu.py)

Codex 独立评审给原公开包 67.5 分。报告记录了环境复现和迁移增量归属的缺口。随后读取两个上游 PR 的固定提交，确认 MetaX prefill tile 64 和整数掩码转布尔已有对应实现。本项目公开结果可用于复现固定 v1.1.0 上的回移及实测，当前范围从 50 项目标排除。对应上游 PR 的 C500 表现仍待测。 [独立评审](../goal-lightllm-squad-20261202/review-01-final.txt) · [固定源码证据](upstream-provenance.json) · [上游 PR #1198](https://github.com/ModelTC/LightLLM/pull/1198) · [上游 PR #1335](https://github.com/ModelTC/LightLLM/pull/1335)

已把独立样本失败、CPU 诊断、独立评审和上游归属发布到默认提交 b5c4ad590c6be2e0c81df1aeca12d4b2cd465e0e。匿名拉取后核对 44 个文件的字节和摘要。 [公开仓库](https://www.gitlink.org.cn/MXPilot/maca-lightllm-d6cedf65) · [回读回执](public-readback.json)
