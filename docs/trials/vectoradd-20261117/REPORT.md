# vectorAdd CUDA → MACA 受限试跑

2026-11-17。结论：真实 C500 上的编译、设备执行，以及六组 FP32 功能比对通过。性能未测量，生产镜像身份尚未验证，通用批量迁移未验收。

## 来源与变更

- 源仓库：[NVIDIA/cuda-samples](https://github.com/NVIDIA/cuda-samples)。
- 固定提交：`0ec046d5e99d7214cc8e9fbac2cc1e66f3019878`。
- [原文件](https://github.com/NVIDIA/cuda-samples/blob/0ec046d5e99d7214cc8e9fbac2cc1e66f3019878/cpp/0_Introduction/vectorAdd/vectorAdd.cu)：`cpp/0_Introduction/vectorAdd/vectorAdd.cu`。
- Git blob：`b5392c3393955ccaf46beb3c95a11d475de838b8`。已通过 GitHub tree/blob API 取得并在本机重算 Git blob 校验。

[迁移文件](vectorAdd.maca.cpp) 保留原版权与许可，将 CUDA runtime 调用替换为 MACA runtime，改用 SDK 头文件，将 `cuda::ceil_div` 替换为整数向上取整，并固定示例初始化随机种子。未安装依赖、修改共享 SDK 或替换节点镜像。

本次由本地 Codex 编排受限 SSH 试跑，未经过远端 Codex CLI、Claude CLI 或生产 Worker 调度闭环。用户追加授权后，仅使用已有节点，在新目录 `/data/mxpilot/trials/vectoradd-20261117-hb1` 编译执行。每次构建超时上限 90 秒、运行上限 30 秒，超时将终止该步骤的进程组；本次均未触发。

## 编译与正确性

编译器固定为 `/opt/maca/mxgpu_llvm/bin/mxcc`，参数：

```text
-x maca -offload-arch native --maca-path=/opt/maca
```

原示例与 [独立评测入口](evaluator.cpp) 均编译成功、退出码 0。评测入口在运行前冻结 SHA256，直接调用迁移后的 `__global__ vecAdd`，检查设备数量、选择设备、device allocation、H2D、kernel launch、错误码、同步、D2H 和释放。未发现 CPU fallback。

| 检查 | 结果 |
| --- | --- |
| 原示例运行 | CPU/GPU answers match |
| 测试向量长度 | 1、255、256、257、1024、65537 |
| 通过用例 | 6 / 6 |
| 核对元素 | 67,330 |
| 最大绝对误差 | 0；冻结上限为 1e-6 |
| 框架可见设备 | MetaX C500；15.25 GiB |

评测输入包含正负有限浮点值及 block 边界、多 block。它不覆盖随机分布、极值、NaN/Inf、大规模压力或其他算子。原示例继承了部分 runtime 返回码未检查、比对失败仍返回 0 的弱检查；本次正确性结论依赖单独的 checked evaluator，不能只依据示例退出码。

没有 CUDA GPU baseline、预热/重复统计或规范设备计时。`result.json` 的 `elapsed_seconds` 是宿主进程墙钟，仅用于诊断，不能当作 kernel 性能、加速比或学习收益。

## 证据与限制

- [manifest.json](manifest.json)：固定源、候选/evaluator 摘要、资源和测试限制。
- [result.json](result.json)：四个真实步骤、退出码、原始输出与 artifact 摘要。
- [environment.json](environment.json)：运行后约 84 秒采集的解释器、SDK、框架与设备快照。
- [verification.json](verification.json)：本机回读校验；14 个 artifact 的大小和 SHA256 全部一致，三份冻结输入的摘要与初始 manifest 一致。
- [评测原始输出](run_evaluator.stdout.log)；二进制保留于远端试跑目录与本机 `.data` 回读目录，未公开发布。

环境快照在运行后采集，不能冒充运行前冻结的镜像证据。镜像完整 digest 仍为 null；本次是用户明确授权的现有环境受限验证，不意味着元数据预检已批准生产自动派发。下一次任务仍应取得真实镜像身份并重新探测环境与容量。

本轮没有创建云实例、公开发布新仓库或将结果写成远端控制面的正式 run。独立只读审查复核了 source blob、冻结文件、artifact 摘要和评测路径，未发现阻断上述受限结论的问题。
