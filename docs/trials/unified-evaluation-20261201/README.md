# MXPilot 现有迁移成果审计

审计日期为 2026-12-01。逐项读取本机 Gitlink Publisher 保存的默认分支回读和对应的评测文件，按上游去重。旧口径共有 **19 个已实测发布的独立工程**，另有 **4 个模型部署**。仓库数量包含同一上游的多版本与厂商分支。首次按 [统一评测 v1](../../MIGRATION_EVALUATION_STANDARD.md) 核对时，这 19 项均有 E1 范围的实机证据，尚无一项的现有记录能同时证明 v1 的 E2 全门槛。差项用于安排复评，历史发布继续可查。价值分是按现有证据给出的初评，括号顺序为用户场景、MACA 缺口、交付增量、复用、维护。得分用于实测复评排程，受益方与真实工作负载应在立项复核时补齐。

## 9 个推理与缓存工程

| 项目 | 实测与工程价值 | 上游差距与优先补测 | 初评分 |
| --- | --- | --- | ---: |
| vLLM | 单张 C500 跑 HTTP 流式、并发和错误处理。顺序启动的三个 GPU 进程对照冷跑和文件系统 KV 复用。Prefill 28 层落盘，Decode 导入 128/130 个 prompt token，9 个生成 token 与冷跑一致。现有厂商分支和 MXPilot 扩展归同一上游。 | 高优先。首先测同卡合并 serving 与 P/D，控制缓存命中率、并发和前缀长度，再与同版本 CUDA 比。跨卡/跨节点、RDMA、真实 goodput 均待测。[发布](https://www.gitlink.org.cn/MXPilot/maca-vllm-590a2bad) | 71.25 (3/3/3/3/2) |
| SGLang | 在厂商分支上修复可选依赖与 Triton 兼容问题。原预热申请 98,304 字节共享内存，超出节点 65,536 字节限制。BF16 Triton 的确定性路径通过 HTTP、流式和双请求验证。 | 高优先。按上游等价版本清洁重建，对照确定性开关，测试长上下文、高并发、覆盖范围和每种模式的质量与速度。[发布](https://www.gitlink.org.cn/MXPilot/maca-sglang-5c52ca40) | 67.50 (3/3/3/2/2) |
| LMCache | Qwen KV 经同节点 TCP 复用，8 次写入、8 次读取，128/130 prompt token 导入，冷/热输出一致。证明确有缓存接入。 | 高优先。补冷/热、缓存关闭、不同命中率、损坏块或断链下回退、跨节点测量。报告传输代价和服务 goodput。[发布](https://www.gitlink.org.cn/MXPilot/maca-lmcache-516adbd3) | 71.25 (3/3/3/3/2) |
| Mooncake | 512 KiB FP16 张量经 TCP 回环与 host staging 校验一致。经验卡记录直接读取设备显存虽返回成功，262,144 个值中有 261,096 个不匹配。 | 高优先。直传先过完整性门槛，再测带宽；把主机中转用作功能基线。当前结论限定为张量传输，实际引擎 KV、跨节点和 RDMA 待测。[发布](https://www.gitlink.org.cn/MXPilot/maca-mooncake-12beffaa) | 61.25 (2/3/3/2/2) |
| llama.cpp | C500 预填充触发 39 次 mcBLAS SGEMM，CPU 和 MACA 的固定生成 token 相同。热缓存处理 12 个前缀 token，冷跑为 82，下降约 85.4%。 | Attention 和逐 token Decode 走 CPU。82→12 是计算量代理，速度差待测。先对主流 GGUF、长上下文和上游 CUDA 测分段速度与显存。[发布](https://www.gitlink.org.cn/MXPilot/maca-llama-cpp-1850b235) | 71.25 (3/3/3/3/2) |
| Transformers | Qwen2.5-0.5B 实机 FP16 路径验证中英、流式和错误输入。另完成下文的固定模型内部计时。 | 可当参考后端。优化前补多模型、任务质量、CUDA 同负载和同卡 attention/cache 消融。当前发布包含服务复现，迁移增量须按具体路径再审查。[发布](https://www.gitlink.org.cn/MXPilot/maca-transformers-e5346d3a) | 60.00 (3/2/2/3/2) |
| NanoChat | 固定随机权重的微型 FP32 模型覆盖 GQA 和分块缓存边界。原版退出 1，应用远端 Codex 生成的补丁后由独立 SSH 复跑退出 0，三个用例通过。 | 有明确代码增量。补真实检查点、代表性输入、参考 CUDA 和性能；本轮可证明的范围是测试中的推理与缓存路径。[发布](https://www.gitlink.org.cn/MXPilot/maca-nanochat-f0a12fb0) | 61.25 (2/3/3/2/2) |
| sentence-transformers | 固定小检索集的三条 Top-1 与 CPU 一致，向量最大绝对误差约 1.62e-7。报告还覆盖批量顺序与归一化。 | 补真实检索语料、Recall@k/nDCG、长文本和批量吞吐，核对显式设备适配的差异。[发布](https://www.gitlink.org.cn/MXPilot/maca-sentence-transformers-28f400cd) | 50.00 (2/2/2/2/2) |
| whisper.cpp | 56 次 C500 SGEMM。一段 11 秒英文录音的规范化文本和时间戳与 CPU 一致。 | 补多语和长音频、固定 WER/CER 样本、实时因子、上游 CUDA 和准确率对照。[发布](https://www.gitlink.org.cn/MXPilot/maca-whisper-cpp-b3f9f8da) | 58.75 (2/2/3/3/2) |

## 5 个结构化解码工程

共用三类简单 JSON Schema（枚举、嵌套对象、计数）和 C500 上的模型推理。后续用同一批真实 schema 和语义标签做横向对照，每项核对自身约束或执行增量。

| 项目 | 已验证的范围 | 优先补测 | 初评分 |
| --- | --- | --- | ---: |
| XGrammar | 在主机执行 logits 掩码，与 C500 推理衔接。 | 关注 D2H/H2D 成本，测长输出、大词表和设备掩码替代。[发布](https://www.gitlink.org.cn/MXPilot/maca-xgrammar-6e37fb36) | 61.25 (2/3/3/2/2) |
| LLGuidance | 主机计算语法掩码，布尔掩码在 C500 logits 上应用。 | 数据搬运与掩码计时，对照同模型无约束和 CUDA。[发布](https://www.gitlink.org.cn/MXPilot/maca-llguidance-a8facc25) | 55.00 (2/2/3/2/2) |
| Guidance | Transformers Harness 执行固定 JSON 文法。 | 多字段、长输出、语义准确性及约束服务性能。[发布](https://www.gitlink.org.cn/MXPilot/maca-guidance-11f2950f) | 50.00 (2/2/2/2/2) |
| LM Format Enforcer | Transformers 的前缀过滤回调生成三种合法结构。 | tokenizer 边界、严格 schema、无解约束以及 CPU 回调成本。[发布](https://www.gitlink.org.cn/MXPilot/maca-lm-format-enforcer-0e075ecf) | 43.75 (2/1/2/2/2) |
| Outlines | 用 outlines_core 和固定 Transformers 模型验证三种输出结构。 | 大批量 schema 编译与缓存、多并发和异常结构。[发布](https://www.gitlink.org.cn/MXPilot/maca-outlines-9bd220e9) | 43.75 (2/1/2/2/2) |

## 5 个 SDK / Harness 集成

共同后端为单张 C500 的 Qwen2.5-0.5B 本地服务。可用来证明 SDK 访问真实设备推理服务，工程价值需由独立的用户任务证明。

| 项目 | 已验证的范围 | 优先补测 | 初评分 |
| --- | --- | --- | ---: |
| OpenAI Python | 模型列表、基本聊天、流式、用量、无效模型错误。 | 作为五项的协议参考与直接服务对照，补取消、并发和超时恢复。[发布](https://www.gitlink.org.cn/MXPilot/maca-openai-python-478b5bc7) | 37.50 (1/1/2/2/2) |
| LangChain | 固定调用的回复、流式与用量。 | 多轮 tool chain，错误分支和最终状态的一致性。[发布](https://www.gitlink.org.cn/MXPilot/maca-langchain-b2e91015) | 37.50 (1/1/2/2/2) |
| Instructor | 类型化输出与拒绝字符串类型。 | 嵌套对象、重复校验失败、重试预算与最终语义正确率。[发布](https://www.gitlink.org.cn/MXPilot/maca-instructor-4febaa47) | 37.50 (1/1/2/2/2) |
| Pydantic AI | 类型约束、用量和消息 trace；SSH 批次有一次失败及修正后重试。 | 工具调用、返回类型、trace 与重试整链验收；锁定 OpenTelemetry 兼容版本。[发布](https://www.gitlink.org.cn/MXPilot/maca-pydantic-ai-d7df01fd) | 43.75 (1/2/2/2/2) |
| OpenAI Agents Python | 单轮模型调用、用量、一个 trace item。 | 多轮工具执行、状态、失败恢复和 trace 完整性。[发布](https://www.gitlink.org.cn/MXPilot/maca-openai-agents-python-788131d4) | 37.50 (1/1/2/2/2) |

单独记录的部署是 Qwen2.5-1.5B-Instruct、Qwen3-1.7B、SmolLM2-1.7B-Instruct、TinyLlama-1.1B-Chat-v1.0。四项用固定单卡服务套件验收，需补任务质量和负载对照。

## 新测量：固定 Transformers 后端

2026-12-01 通过已核实 SSH 连接在一张 C500 上两次启动评测。C500 使用 Linux、MACA 3.3.0.15 和 mcPyTorch 2.8.0+metax3.3.0.2。本地 WSL2 的 RTX 5070 Ti Laptop GPU 使用 NVIDIA 驱动 616.56、PyTorch 2.7.1+cu128。对照数据使用同一版本的评测脚本、Transformers 4.57.3、Qwen2.5-0.5B-Instruct revision `7ae557604adf67be50417f59c2c2f167def9a775`。逐文件核验模型快照。

两端设置均为 FP16、eager attention、贪心、开启 KV cache、单请求、生成 24 token。四条输入含中英文，按固定长度各重复 3 次，每长度先预热 1 次。计时范围是模型生成及 Python/streamer 调度，从模型输入已上传开始，排除 HTTP、模型加载和外部排队。下表比较同版脚本的 C500 第二次运行和 RTX 运行。它描述两套实际配置，环境和 PyTorch 版本差异对性能各自贡献待测。

| 输入 token | 每边样本数 | TTFT p50，C500 / RTX (ms) | TPOT p50，C500 / RTX (ms) | 端到端 p50，C500 / RTX (ms) | C500 端到端差距 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 128 | 12 | 23.21 / 21.18 | 21.70 / 19.81 | 523.42 / 480.85 | +8.9% |
| 512 | 12 | 23.18 / 28.59 | 21.72 / 22.30 | 523.97 / 543.06 | −3.5% |
| 1,024 | 12 | 35.15 / 63.79 | 21.82 / 19.51 | 538.27 / 517.52 | +4.0% |

36 个配对样本全部输出相同序列，864／864 个 token 位置匹配。C500 两轮同样本的 token 也全部一致。按 `C500 p50 / RTX p50 − 1` 计算延迟差。C500 在 1,024 输入 token 时首 token 中位数低约 44.9%，后续间隔高约 11.8%，端到端高约 4.0%。PyTorch 峰值分配在 C500 端为 1,081–1,151 MiB，按长度约比此 RTX 配置多 5.1%–11.9%。用 nearest-rank 计算时，12 个样本的 p95 等于最大值。本轮只作描述统计。

RTX 是探索性 CUDA 参考。严格 B1 同版本对照尚缺，Windows 原生 PyTorch 2.8 wheel 下载遇到超时。B2、B3、B4 本轮未执行。这里的匹配限于固定生成样本，真实任务质量、上游引擎性能、吞吐和生产 SLO 仍待测。

重放时在与原次相符的 Python 环境中运行下方命令。把 `MODEL_DIR` 指向按清单核对的快照。每次使用新结果路径。

```bash
python adapters/transformers-maca/download_model.py "$MODEL_DIR" --mirror https://huggingface.co
python adapters/transformers-maca/benchmark_backend.py --model-dir "$MODEL_DIR" --out c500-replay.json
python adapters/transformers-maca/benchmark_backend.py --torch-series 2.7.1 --model-dir "$MODEL_DIR" --out rtx-replay.json
```

- [评测脚本](../../../adapters/transformers-maca/benchmark_backend.py)
- [模型快照清单](../../../adapters/transformers-maca/model-manifest.json)
- [C500 首轮原始记录](c500.json)，远端与本机的 SHA-256 均为 `81277893fa42c8b064be8f748526e8507048af345dec1472057cc62a8bdc57a6`。后续脚本增加了 CUDA 探索参考的版本选择。
- [C500 同版脚本重跑](c500-repeat.json)，远端与本机的 SHA-256 均为 `bbf1622c50ae8c6d70b3d5249dcf63a76742adbbad9acb6d7f090388774b8ba3`。
- [RTX 原始记录](rtx5070ti-laptop.json)，SHA-256 为 `4f94105f12f13eb8f5214cf938394fd24942305fe7c72acff74d220528dfae59`。

## 自动化已有证据

本机 SSH 批次记录上有 22 个含真实远端事件的终态尝试，21 完成及 1 失败。记录包含重复任务和模型部署，项目审计用前面的 19 个独立上游口径。发布与回读、已知失败的恢复以及 MacaWiki 经验回收有实物。缺少受控人工组和主动耗时记录，暂时没有自动化节省比例与 Wiki 的独立增益。后续把定时的连接中断、重启、延迟同步和重复提交检查加到系统对照中。
