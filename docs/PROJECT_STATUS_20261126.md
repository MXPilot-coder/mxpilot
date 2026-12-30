# MXPilot 项目进展 · 2026-11-26

[English](PROJECT_STATUS_20261126.en.md) · [首页](../README.md)

## 真实迁移与发布

四项成果已进入各自 Gitlink 仓库的默认分支。每份交付记录固定上游版本、适配文件、独立评测脚本和逐项结果。2026-11-26 核验了默认分支提交及双语交付文件。

| 项目与固定上游 | C500 验收结论 | 评测边界 |
| --- | --- | --- |
| Sentence Transformers v5.1.2，`dfcbbd9` | 固定 MiniLM 检索通过 5 项。三条查询的 top‑1 与 CPU 一致，向量最大绝对误差约 `1.62e-7`。 [固定交付](https://www.gitlink.org.cn/MXPilot/maca-sentence-transformers-28f400cd/tree/f06ce9e45f429ba62b80327b560c846f58f2384b) | 显式 MACA 设备选择、单模型英文检索。训练、多语言和吞吐未测。 |
| llama.cpp b6000，`4762ad7` | 固定 GGUF 的 HTTP 验收通过 4 项。首段处理观察到 39 次 mcBLAS SGEMM，缓存续跑重新处理 12 个输入 token，冷跑为 82 个。 [固定交付](https://www.gitlink.org.cn/MXPilot/maca-llama-cpp-1850b235/tree/0a2373112699040e73bc62e4f96d5c42b8bce2ec) | 卸载受支持的 FP32 矩阵乘法。注意力和逐 token 解码仍在 CPU，完整 GPU 后端兼容性及速度未测。 |
| whisper.cpp v1.7.6，`a8d002c` | tiny.en 的固定英文音频通过 4 项。C500 调用 56 次 mcBLAS，转录与分段时间均与 CPU 一致。 [固定交付](https://www.gitlink.org.cn/MXPilot/maca-whisper-cpp-b3f9f8da/tree/405a2a448b9cb02cfd164f314ffda8c0d0bce699) | 单段音频的 CLI 评测。其他语言、WER 语料、服务和速度未测。 |
| NanoChat，`92d63d4` | 预填充、分块续跑与两条样本的贪心生成通过 3 项。完成 tokenizer 可选依赖延迟加载和 KV 分块首 token 状态修复。 [固定交付](https://www.gitlink.org.cn/MXPilot/maca-nanochat-f0a12fb0/tree/3632f90d06444fd9648355c34832550ff6460175) | 固定种子生成的 FP32 小模型。预训练权重、服务、分布式执行和速度未测。 |

另外，本地控制台保留独立的历史试跑。Transformers 使用 Qwen2.5-0.5B-Instruct 完成 7 项 HTTP 检查。vectorAdd 完成 6 组 FP32 CPU/GPU 比对。两项均补齐了本地测试清单与中英文复跑说明。

## 控制台与复跑

- **项目发现**保留 74 条来源档案，包括 59 个代码仓库、15 篇论文。可以手动导入 GitHub、论文链接或 DOI。候选进入队列前固定上游 commit 和评测标准。
- **算力管理**保存节点、主机指纹、上次成功连接和最新采样。已连接且页面可见时，约每 10 秒通过 SSH 更新 GPU 和 CLI 快照。Bridge 重启后重新认证，同一个任务 ID 可继续收取远端回执。
- **批量执行**按固定配方运行迁移、自审及独立验收。内置 llama.cpp 和 whisper.cpp 已通过工作台派发。NanoChat 有固定版本回放配方。Sentence Transformers 由 SSH 实测，验收包已纳入本机 Publisher。新增项目需定义自己的构建环境、迁移范围与通过标准。
- **双语交付**要求 `README.md`、`README.zh-CN.md`、`EVALUATION.md`、`EVALUATION.zh-CN.md`、`test-suite.json`、评测入口与原始结果。发布器核对用例 ID，并校验默认分支文件与审核摘要一致。默认逐项审核，也可在批次创建时授权验收后自动发布。
- **MacaWiki**按设备、MACA 版本、框架和项目范围匹配经验。NanoChat 的 KV 缓存对照方法用在 llama.cpp，llama.cpp 的 GGML 调度核验方法又用在 whisper.cpp。

Windows 控制台工作区以 `npm start` 启动，监听 `127.0.0.1:4173`。可在同一工作区让 Codex 或 Claude Code 运行 `node scripts/mxpilot.mjs start llama.cpp` 或 `node scripts/mxpilot.mjs start whisper.cpp`。本仓库的 [早期实验记录](PROJECT_STATUS_20261119.md) 对应 Python 实验台和历史测量。

## 待验收

通用项目的自动改码、验收和无人值守发布仍需逐项目配方及实测。vLLM、SGLang 和完整的 GGML GPU 后端没有列入本次已验收成果。后续性能结论需要在明确的设备、模型、精度和请求条件下实测基线、时延及吞吐。
