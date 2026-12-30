# 五个基础设施项目的 60 分选题初筛

五项依次为用户场景、MACA 缺口、预计源码贡献、复用范围、可维护性。权重为 25/25/20/15/15。分数是固定源码下的立项估计。公开上游和工作台台账按仓库核对，现有记录中未找到这五个项目的 MACA 迁移发布凭据。

| 项目 | 初评 | 决定与最小验证 |
| --- | ---: | --- |
| NIXL 0.8.0 | **66.25**（4/2/2/3/2） | Dynamo 的 vLLM 和 SGLang 路径都有 NIXL 依赖。固定在 Dynamo v0.8.0 允许的版本，避免最新版的 CUDA 13 门槛。0.8.0 的 CUDA 构建接受 CUDA 12/13，C500 镜像桥接器报告 11.6.55。节点自带 UCX 检出了 `maca_copy` 和 `maca_ipc`。优先验证 `VRAM_SEG` 注册、两进程双向字节完整性和断连负例，确认走设备传输后再接 Dynamo 实际 worker。 [Apache-2.0 上游](https://github.com/ai-dynamo/nixl/tree/08d6094ab1e49240bcc6476be42ea1b04925ba06) · [Dynamo 固定依赖](https://github.com/ai-dynamo/dynamo/blob/115531a0c0bf58ff12df7ef7e69082d50fd4d707/pyproject.toml) · [设备端 UCX 记录](nixl-ucx.log) |
| NVBench | **63.75**（3/2/2/3/3） | 跨 CUDA 迁移共用的 GPU 事件计时、参数扫掠和吞吐报告。固定上游提供 event timer 和多种负载示例，NVML、CUPTI 可独立关闭。候选贡献是可复用的 MACA 构建和设备计时接入。先编译库，取得可链接产物后才对同一设备重复测量两个已知尺寸和独立计时对照。 [固定源码与许可](https://github.com/NVIDIA/nvbench/tree/ee1dbedefbf892a63244b9fa17b5c06d61188d96) · [事件计时源码](https://github.com/NVIDIA/nvbench/blob/ee1dbedefbf892a63244b9fa17b5c06d61188d96/nvbench/cuda_timer.cuh) |
| GGNN | **60.00**（3/2/2/3/2） | 图索引构建和向量检索是 FAISS IVF 之外的独立路径。上游含论文、C++/Python 入口和单卡设备张量接入。候选贡献是 CUDA 设备后端和数据传递适配。现有 cu-bridge 报 CUDA 11.6.55，固定源码要求 CUDA 12 和 CUDA C++20，配置停在版本检查。本轮暂缓该提交。 [固定源码与许可](https://github.com/cgtuebingen/ggnn/tree/2d03b36362bc824e37099092eabb95172ec18b64) · [CMake 版本检查](https://github.com/cgtuebingen/ggnn/blob/2d03b36362bc824e37099092eabb95172ec18b64/CMakeLists.txt) |
| NVIDIA MatX | **56.25**（3/2/2/3/1） | 官方频谱管线可作为真负载。GPU 执行依赖 CCCL 和 CUDA 库，上游还有 NVRTC、cuFFT 和 MathDx 路径。尚未找到可独立交付并能维护的切片，暂缓。 [固定源码与 BSD-3-Clause 许可](https://github.com/NVIDIA/MatX/tree/5a6a42bdc28f35fe19033c8ead46d963c1310735) |
| ExLlamaV3 | **56.25**（3/2/2/3/1） | 有单卡量化推理用途。当前 README 要求 CUDA ≥12.4，扩展随 Torch 编译或 JIT。尚无独立于编译环境升级的可行迁移切片，暂缓。 [固定源码与 MIT 许可](https://github.com/turboderp-org/exllamav3/tree/b92508bcaaecab0a680acc1161488446446c1d7a) |

NVBench 与 GGNN 的远端阶段是配置、按条件尝试链接。源码来自固定提交归档，上传前后核对 SHA-256。此轮候选预检没有执行 GPU 工作负载。 [远端入口](run.sh)

- NVBench 顶层配置两次均停在开发者构建的主机编译器检查。第二轮两路径已经相同，但 cu-bridge 下 CUDA 宿主编译器的 ID/版本为空。第三轮使用上游支持的 CMake 子项目方式，走过 CUDA 编译器探测后触及 75 秒配置预算，未生成构建目标。下一轮要先固定 RAPIDS 等依赖输入和 CMake 入口，才值得运行实卡计时。 [原始配置](nvbench-run-01/configure.log) · [宿主路径对照](nvbench-run-02/configure.log) · [子项目回执](nvbench-run-03/status.json)
- GGNN 配置在查找 CUDA Toolkit 12 时退出 1。保留当前镜像和源码版本的对应关系。 [配置日志](ggnn-run-01/configure.log) · [原始回执](ggnn-run-01/status.json)
- NIXL 当前确认的是 SDK 的 UCX 插件枚举。尚未构建 NIXL，也没有执行 `VRAM_SEG` 传输。 [探测摘要](nixl-ucx.sha256)

后续 SSH 预检中，C500 的 UCX 能分别注册 64 KiB 主机内存和 MACA 设备内存，并生成两种注册键。NVBench 已固定 RAPIDS 25.12、CPM 0.42.0、fmt 12.2.0 和 JSON 3.12.0，带本地依赖复跑。第 04 轮缺少 unzip，换用 Python 解压后，第 05 轮进入配置，CUDA filesystem 探针在链接时缺少设备编译对象。GGNN 的 0.9 固定版本同样声明 CUDA 12 和 CUDA C++20。 [NIXL 实卡回执](../goal-nixl-registration-20261203/README.md) · [NVBench 第 04 轮](nvbench-run-04/status.json) · [第 05 轮](nvbench-run-05/status.json) · [链接日志](nvbench-run-05/filesystem-link-probe.log) · [GGNN 0.9](https://github.com/cgtuebingen/ggnn/blob/6546fa23cb8d4fe390067d755c1c48585fabf8fc/CMakeLists.txt)
