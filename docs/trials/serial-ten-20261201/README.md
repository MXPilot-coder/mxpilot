# C500 十项串行迁移验证批次

批次 `maca-serial-10-20261201-a` 通过已核实 SSH 启动，在单张 C500 的节点上执行。四项延续新项目的迁移尝试，其余六项补已有候选的实机证据。每项独立保存开始时间、结束时间、退出码、日志与可生成的结果。失败或超时后自动进入下一项。单节点上实际使用 GPU 的步骤共享 MXPilot 的 GPU 验收锁。

| 顺序 | 项目 | 本轮任务 |
| --- | --- | --- |
| 1 | Dynamo | v0.8.0 的 vLLM worker 启动检查，保留 NIXL 和发现后端的实际结果 |
| 2 | CTranslate2 | 在隔离源码树上补 Thrust functor 编译兼容，检查 GPU 库和固定音译 |
| 3 | LightLLM | 隔离安装固定音频依赖，复查 Qwen3 单卡服务 |
| 4 | Text Embeddings Inference | 检查 Rust 1.92.0 工具链和 Candle GPU feature 构建 |
| 5 | SGLang | 用已重建版本在新进程复跑确定性 BF16 HTTP |
| 6 | llama.cpp | 固定 GGUF 的 CPU、C500 预填充和 KV 续跑 |
| 7 | NanoChat | 同一补丁、两组随机种子的 CPU/GPU KV 对照 |
| 8 | vLLM | 1,025 和 1,537 token 的关闭、冷、热缓存同卡对照 |
| 9 | Mooncake | 复跑真实 vLLM KV 的完整性、损坏拒绝与 Decode 导入 |
| 10 | XGrammar | 长工具参数及非法 schema，分别保留原生路径和主机回退结果 |

[计划与任务时限](plan.json) · [串行执行器](serial_runner.py) · [任务命令](jobs.sh) · [首次远端状态快照](status.snapshot.json) · [Dynamo 日志](dynamo-first.log)

节点上的进度文件为 `/data/mxpilot/maca-serial-10-20261201-a/run/status.json`。每项可在该目录的 `<项目>/task.log` 查到日志。此批采用远端串行执行，与工作台原有的自动发布批次分开记账。任务的 `finished` 表示命令返回 0。GPU 输出、功能覆盖、E2、价值与公开产物须另根据统一标准核对后计数。

## 最终回执

批次于 2026-12-01 20:12:21（新加坡时间）结束，耗时约 12 分 12 秒。十项均有终态，六项退出 0，三项失败，一项超时。远端状态及 13 个相关文件已取回并逐一核对 SHA-256。 [最终回执](status.latest.json)

| 项目 | 回读结果 |
| --- | --- |
| Dynamo | worker 入口导入时缺少 NIXL Python 绑定，退出 1。 [日志](dynamo-first.log) |
| CTranslate2 | 追加 functor 兼容修改后，MACA Thrust 在 `std::invoke_result` 处仍无法推导部分设备 functor 类型。GPU 库未产出。 [补丁](ctranslate2-port.patch) · [编译日志](ctranslate2.log) |
| LightLLM | 隔离安装 `librosa` 依赖时，在下载 SciPy wheel 的阶段超时，未进入服务测试。 [日志](lightllm.log) |
| TEI | Rust 1.92.0 安装成功，Candle CUDA 的 Cargo 检查运行到 `cudarc` 构建脚本，因缺少加载或链接 feature 失败。下一步核对上游完整服务的 feature 组合。 [日志](tei.log) |
| SGLang | 确定性 BF16 固定回归通过 9/9，包括并发一致性和设备证据。 [结果](sglang-evaluation.json) |
| llama.cpp | 固定 GGUF 回归通过 4/4，包括设备预填充和 CPU、缓存对照。 [结果](llama-evaluation.json) |
| NanoChat | 两组固定种子分别通过 3/3。仍使用小型随机权重。 [种子 212](nanochat-seed-212.json) · [种子 389](nanochat-seed-389.json) |
| vLLM / LMCache | 48 条关闭、冷缓存及热缓存请求全部完成且逐 token 配对一致，热组四档均有真实读取，停缓存服务后的单次回退通过。1,537 输入 token、并发 4 时，热缓存相对关闭缓存的 TTFT p50 从 96.03 升到 389.63 ms，达标吞吐从 12.12 降到 6.73 请求/s。每档每模式 4 条，结果用于定位开销。 [计划](vllm-cache-plan.json) · [原始结果](vllm-cache-results.json) · [复算汇总](vllm-cache-summary.json) |
| Mooncake | 再次验证 28 层真实 KV 的字节一致性、损坏拒绝和 Decode 导入 128 token。范围为单卡回环与文件适配器。 [结果](mooncake-evaluation.json) |
| XGrammar | 长工具参数通过主机掩码回退和 LLGuidance 对照，通用 schema 校验拒绝非法用例。原生设备路径仍报 `num_warps` 断言。 [回退结果](xgrammar-fallback.json) · [设备路径结果](xgrammar-native.json) |

本轮新增计入 100 项为 0。六项返回 0 的任务提供有界的实机证据，新结果留存本机与节点。核对时 SSH 直连可用、C500 无 GPU 进程，工作台 Bridge 没有活跃 SSH 连接。工作台里已有的三项待审核记录来自此前复评。
