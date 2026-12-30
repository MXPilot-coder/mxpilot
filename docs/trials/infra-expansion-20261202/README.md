# C500 推理基础设施扩展 · 2026-12-02

批次 `maca-infra-expansion-20261202-a` 通过 SSH 在单张 C500 执行，MACA 3.3.0.15，mcPyTorch 2.8.0+metax3.3.0.2。远端回执保存在 `/data/mxpilot/maca-infra-expansion-20261202-a`，本机逐文件核对 SHA-256。

## LitServe

上游固定提交 `68c4943be1eeabd18561ac6704b6043459d6fa40`，Apache-2.0。自定义推理服务使用 `accelerator=auto, devices=auto` 部署时，原版调用 `nvidia-smi` 得到零卡，尽管 mcPyTorch 能访问 C500。补丁在 NVIDIA 设备枚举返回零时向张量运行时查询设备数，恢复自动和显式 CUDA 选择。 [上游源码](https://github.com/Lightning-AI/LitServe/tree/68c4943be1eeabd18561ac6704b6043459d6fa40) · [源码补丁](litserve-maca.patch)

冻结 Qwen3-0.6B 权重、分词器和八条请求。两次独立启动均通过核心、负载与负例检查。每轮 8/8 next-token 匹配 CPU，CPU 所选的 top-5 logits 最大绝对误差分别为 0.00003243 和 0.00002862。两轮均处理 5–436 个 token 的异长输入，观测到批大小为 4 的实际 C500 请求。回包中张量与模型均在 `cuda:0`，worker PID 与 `mx-smi` 一致。隐藏设备后自动模式回到 CPU，空字段和空文本返回 422，随后有效请求继续成功。 [固定测试](test-suite.json) · [评测代码](evaluate.py) · [首轮](evaluation.json) · [复跑](evaluation-repeat.json) · [SSH 回执](attempt-04-status.json)

首次准备因上游 CRLF 与补丁行尾不同失败。第二次探测已验证设备选择，服务 harness 的自定义设备属性与上游 worker 同名，导致 CPU 参考报错。修正 harness 后以原输入、容差及上游提交执行两轮。 [准备失败](attempt-01.log) · [参考服务失败](attempt-02-cpu.log) · [证据摘要](remote-evidence.sha256)

实测范围为单卡 FP32 next-token HTTP 批处理。E1，有可复跑的明确能力增量。按现有价值锚点暂评 65 分（场景 2 / 缺口 3 / 交付 3 / 复用 2 / 维护 3，加权 65.00）。尚缺可核对的外部下游负载和另一环境的复跑。本轮未测 CUDA、性能或多卡，计入 100 项为 0。已发布，Gitlink 的公开默认分支以匿名克隆回读确认，提交 `42670629f86b55f6bda814ac889eef2cf88a17c2` 共核对 18 个已审核文件。 [Gitlink](https://www.gitlink.org.cn/MXPilot/maca-litserve-32d71703)

## Optimum Quanto

固定提交 `d0b252b64a93df68594cf8674818df509737c77b`，Apache-2.0。mcPyTorch 报告 `sm_80`，原版进入 NVIDIA 扩展加载路径，找不到产物 `quanto_cuda.so`。显式关掉 NVIDIA 扩展后，原项目通用 PyTorch 实现处理了 C500 张量，INT2 和 INT4 两组各覆盖 256 个可能打包值，按字节与 CPU 参考一致。 [评测脚本](quanto-preflight.py) · [原版失败日志](quanto-preflight.log) · [设备结果](quanto-portable.json)

进一步在真实 Qwen3-0.6B 上核对 196 个 INT4 权重参数。第一次由于非交互 PATH 缺少 Ninja 入口未过 CPU JIT。显式补 PATH 后，INT4 的 CPU 与 C500 在 8/8 个 next-token 上一致，最大 logits 误差约 5.07e-5。与 FP32 对照时，FP32 的首选 token 仅有 5/8 落在 INT4 top-5，低于预先设定的 6/8，完整试验退出 1。该试验阶段保留 E1 证据。 [模型评测器](quanto-model.py) · [模型结果](quanto-model-result.json) · [上游源码](https://github.com/huggingface/optimum-quanto/tree/d0b252b64a93df68594cf8674818df509737c77b)

## 其他队列

- **LightLLM v1.1.0** 复用节点 SciPy，分离安装新增轮子，通过 `librosa` 导入，服务推进到 `orjson` 缺失并退出。本轮未取到推理输出。 [SSH 回执](lightllm-status.json) · [启动日志](lightllm-service.log)
- **Infinity 0.0.77** 固定 MIT 上游提交 `4355feffbcbb037cab5c68f510855043d57e6bd7`。HEAD 要求 Python ≥3.11，所选标签的声明支持 Python 3.10。已登记待查依赖和向量检索用例，实卡尚未开始。 [上游源码](https://github.com/michaelfeil/infinity/tree/4355feffbcbb037cab5c68f510855043d57e6bd7)
- 三项新冻结计划均已保存到本地工作台。来源库的在线元数据仍显示待核实，固定提交通过 Git 直接核对。 [工作台计划与来源 ID](bridge-plans.json)

## 远端 Codex

已确认该节点安装 Codex CLI 0.167.2。远端托管配置写入 `model_reasoning_effort = "high"`，使用 `gpt-6.1-sol` 的 CLI 测试正常返回。LitServe 运行采用固定 SSH 评测脚本。 [配置与模型回执](codex-high-receipt.jsonl)
