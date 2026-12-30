# 参考与设计取舍

MXPilot 工作台的界面、图标和星形吉祥物为原创实现。新增的终端主题预览展示 Claude Code 原有的 Clawd 形象，采用用户要求的紫色配色，通过其原生主题机制实现。两者分别注明来源。

| 来源 | 参考内容 | 本项目中的取舍 |
| --- | --- | --- |
| [OpenHands / Agent Canvas](https://github.com/OpenHands/OpenHands) | 可接入不同执行器的开发控制中心 | 任务详情与工作区分离；首版只接 Codex |
| [Harbor](https://github.com/laude-institute/harbor) | 任务、执行环境和评测框架分离 | 以独立控制器输出证据，不以 Agent 自评验收 |
| [autoresearch](https://github.com/karpathy/autoresearch) | 固定评测、有预算的实验和保留/回退循环 | 有限预算、持久化任务与失败复测；不照搬训练目标 |
| [SpecPilot, arXiv:2611.02501](https://arxiv.org/abs/2611.02501) | 部署相关优化、独立控制器、token forcing、结构化记忆 | CPU 逐 token 演练与 RSI 结构；尚未实现其完整系统，也不引用其收益为 C500 结果 |
| [Macawiki](https://gitlink.org.cn/ccf-ai-infra/macawiki) | 版本范围、来源、评测门禁、证据状态 | 带 commit 的知识快照、环境指纹、原始结果与非自动 verified |
| [vLLM MetaX](https://github.com/MetaX-MACA/vLLM-metax) | 沐曦推理插件 | 后续端到端推理底座；当前环境未安装，未声称已适配 |
| [Spec-Bench](https://github.com/hemingkx/Spec-Bench) | 推测解码多任务与接受长度评测 | 作为后续模型级评测参考 |
| [EAGLE](https://github.com/SafeAILab/EAGLE)、[DFlash](https://github.com/z-lab/dflash) | 有公开实现与权重的推测解码方法 | 仅登记候选和公开入口，未填写 C500 模型级收益 |
| [PyTorch RMSNorm](https://docs.pytorch.org/docs/stable/generated/torch.nn.functional.rms_norm.html) | 参考算子语义 | 独立验证 FP32 reduction / FP16 output 与容差 |

Macawiki 快照来源及 commit 见 `knowledge/macawiki/snapshot.json`；保留了其 LICENSE。其关于历史 MACA 版本的记录不是当前设备的事实。

额外核对的上游内容：vLLM 的 `docs/features/speculative_decoding/n_gram.md`（Git blob `7346875ea832773f9eb4a648fa756c3bb3d0c198`）、DFlash README（`e84d215cee572291cccb95cfb070c0b169aee909`）、vLLM-MetaX README（`190530b74bc4129bf5d80f5af981114df6e1c42f`）。这些是来源内容的版本标记，不是已安装的依赖版本，也不证明在本机运行成功。

Codex 命令能力通过本机 CLI `0.167.2` 的 `exec --help` 核对。OpenAI 官方文档页面在本次环境访问中返回 403，因此没有将未读取的网页作为能力事实依据。真实 `gpt-6.1` 请求返回过模型网关 503；该情况直接保留为执行记录。

紫色 Clawd 使用 [Claude Code 官方自定义主题机制](https://code.claude.com/docs/en/terminal-config#create-a-custom-theme)，通过官方 Markdown 文档和本机 2.1.322 实际启动确认。原生终端捕获验证 `clawd_body` / `clawd_background` 的实际颜色效果。它不改变迁移执行器或声称 GPT-6.1 已连通。
