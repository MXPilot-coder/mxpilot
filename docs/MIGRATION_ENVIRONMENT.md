# 迁移项目与镜像匹配

2026-11-17。已实现本机元数据预检；镜像 registry 身份核验、镜像自动构建和可信 Runner 派发尚未接入。

## 先确认执行环境

本轮真实节点探测发现，普通 SSH 命令默认运行系统 Python 3.12.3，查询不到 Torch；登录 shell 激活的 `/opt/conda/bin/python` 则是 Python 3.10.10，包含 `torch 2.8.0+metax3.3.0.2` 与 `triton 3.0.0+metax3.3.0.2`。这两个结果属于不同解释器，不能将前者当作整个镜像缺少框架。

当前 SDK 的编译器是 `/opt/maca/mxgpu_llvm/bin/mxcc`，并非 PATH 中一定可见的 `nvcc`、`mc++` 或 `mcc`。受限试跑显式固定该编译器、`--maca-path=/opt/maca` 与 SDK 库路径，不依赖交互式 shell 激活。

以下为运行后采集的真实快照，不能当作未来派发时的实时容量：

| 项目 | 观察值 |
| --- | --- |
| 系统 / CPU 架构 | Ubuntu 24.04.1 / x86_64 |
| Python | `/opt/conda/bin/python`，3.10.10 |
| MACA / 驱动 | 3.3.0.15 / 3.8.30 |
| 设备 | MetaX C500，1 个框架可见设备 |
| 框架可见显存 | 15.25 GiB |
| 当时框架可用显存 | 15.083984375 GiB |
| 镜像完整 digest | 未取得，需要平台或宿主运行时提供 |

物理卡 64 GiB、mx-smi 切片配额 16000 MiB、框架可见 15.25 GiB 是不同来源和口径。实际计划须使用新鲜的每卡可见与空闲容量，不能使用整卡容量或多卡相加替代单卡约束。

## 本机预检

入口：“更多工具 → 算力管理 → 镜像预检”。也可以运行：

```powershell
node scripts/check-image-compatibility.mjs docs/image-compatibility.example.json
```

输入结构见 [合成清单](image-compatibility.example.json)。示例仅用于说明格式，默认拒绝真实执行，不含真实镜像身份或供应方兼容矩阵。

模块检查固定源 commit、不可变镜像引用和 digest、来源证据与镜像绑定、操作系统/架构、SDK/驱动证据矩阵、Python/框架完整构建版本、所需依赖、项目 adapter 范围，以及近期节点证据和每卡实际可用容量。SDK 与驱动使用已核验的精确兼容规则，不根据两个版本号的大小猜测兼容。

返回 `compatible`、`incompatible` 或 `unknown`，并逐项给出原因和补齐步骤。缺少关键证据、可变 tag、过期节点快照或合成数据均不能放行。MACA 目标的兼容性检查不要求存在 NVIDIA GPU；CUDA baseline 是另一个评测需求。

本机接口 `POST /local/v1/images/check` 接受受限大小的 JSON，沿用会话、同源、CSRF 与幂等键检查。它仅计算预检，不保存输入、不联网、不拉取镜像，始终返回 `dispatch_authorized:false`。调用者写入 `verified:true` 不证明证据来源可信；真实 Runner 必须独立验证来源、读取镜像实际清单，并执行预算、租约和运行时探针门禁。该接口是 Local Bridge 扩展，不是已部署的远端 v1 接口。

## 对不匹配的处理

1. 先区分“解释器/PATH 选错”和“镜像内确实缺少组件”，使用绝对路径重新采集证据。
2. 匹配可信镜像清单中满足当前项目精确要求的候选；没有匹配项时返回具体缺口。
3. 必须安装依赖或构建镜像时，生成独立构建任务，在隔离镜像内处理；不要原地升级共享节点。
4. 新镜像需重新扫描、取得 digest、探针验收并冻结新计划，不能改写已冻结任务的环境。
5. 正确性通过与性能收益分别评测；简单算子成功不能自动扩大到复杂框架。

步骤 2–4 是后续可信镜像目录/构建服务的接入要求，当前本机没有自动选择或构建真实镜像。已完成的真实结果见 [vectorAdd 受限迁移报告](trials/vectoradd-20261117/REPORT.md)。
