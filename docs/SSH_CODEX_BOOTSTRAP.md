# 通过 SSH 准备远端 Codex

在「算力管理」连接已核实的 SSH 节点，再从节点的工具链设置安装并验证 Codex 或 Claude Code。填写自己的模型端点与凭据。也可用下方独立 CLI 安装和验证固定版本的 Codex。[远端 Agent 约定](REMOTE_AGENT_GUIDE.md) · [事件协议](EVENT_PROTOCOL.md)

```powershell
py -3 scripts/ssh-codex-bootstrap.py gpu.example.com 'ssh-user' --port 32222 --known-hosts .data/remote-known-hosts --base-url https://gateway.example.com/v1
```

脚本要求本地 Python 和 Paramiko，以及已经独立核验的 SSH 主机密钥。运行时输入 SSH 密码和网关密钥。远端直接下载较慢时，可以先在本机从 npm 获取固定版本的 Linux x64 原生包，再通过 `--archive <文件路径>` 上传。两条路径均在远端校验固定 SHA-512。脚本输出 SSH、安装、配置和冒烟状态 JSON。

## 2026-11-19 真机验收

沐曦节点直接下载超时，随后通过 SFTP 上传本机已校验的官方原生包，远端再次校验后安装。13:22:32 UTC 验证 Codex CLI 0.167.2 和专用配置，13:23:00 UTC 完成 YOLO 冒烟。调用使用用户指定的网关和请求模型 `gpt-6.2-sol`，并通过文件内容和回复文本两项校验。冒烟文件 SHA-256 为 `44101ab0de7ae46309968ba80187bae7ad82b82bdef726042b91ab93db3574a8`。

远端交互式启动命令，使用现有的专用认证配置：

```bash
CODEX_HOME="$HOME/.local/share/mxpilot/codex/profile" "$HOME/.local/share/mxpilot/codex/codex" --yolo
```

此次仅验收 SSH 工具准备和一次模型任务。控制台的节点观察可识别该安装路径。A2A 事件回传、Worker 注册和远程开发任务监督仍处于接入设计阶段。

## 控制台操作与验收

控制台复用已验证节点的主机信任记录和 SSH 连接，由 Bridge 触发工具链配置与模型探针。安装回执与模型验证结果分别展示。断线后先查看已有操作的状态。

| 阶段 | 验收证据 |
| --- | --- |
| SSH 已连接 | 严格主机密钥校验和远端 shell 探测成功 |
| CLI 已安装 | 校验官方原生包 SHA-512 后安装到 `~/.local/share/mxpilot/codex/`，`codex --version` 返回 `0.167.2` |
| 配置已应用 | 专用 `CODEX_HOME` 的配置可解析，记录脱敏摘要和 SHA-256 |
| 认证已配置 | CLI 能读取当前专用配置对应的凭据 |
| 模型已验证 | 远端 `codex exec` 退出码为 0，独立校验器确认返回的结构化结果符合预期 |

安装收据和模型探针分别记录状态。界面可同时显示「CLI 已安装」和「模型网关超时」。只在真实探针通过后显示「Codex 就绪」，并附上对应节点、CLI 版本、请求模型与采样时间。迁移任务仍按各自的 GPU 构建、正确性和性能契约验收。

本次使用独立 `CODEX_HOME`、用户指定的自定义 Responses 网关和 `gpt-6.2-sol`。密钥通过受保护的标准输入或凭据引用注入，交由专用目录内的 CLI 认证存储处理。配置文件、命令行参数、任务目录和可下载产物只保留必要的非敏感字段。

## 首次冒烟任务

脚本在空工作目录中启动独立的 `codex exec`，设置 65 秒超时。传入 `--yolo` 时，要求模型创建内容固定的 `mxpilot-smoke.txt` 并返回固定文本。脚本核对退出码、文件内容和回复。接入 Runner 后，每次请求分配独立 `task_id`、`attempt_id`，冻结 CLI 版本、请求模型、网关、超时和返回值校验规则。网关若报告模型字段，和请求模型分别记录。

YOLO 关闭 CLI 内的沙箱和交互审批。后续开发任务若需要同样的执行模式，应由 Runner 用目标容器、工作区、凭据、网络和资源边界落实任务授权。首轮任务使用空目录和最小输入，仅验证远端 CLI 至模型的调用链。一次调用到期后停止子进程，保存结果。

## 复用 Runner / Agent 交互

| 信息 | 对应字段和处理 |
| --- | --- |
| 进度 | `progress.updated` 记录 `stage`、`message` 和可选步数。阶段可用 `preflight`、`installing`、`configuring`、`probing`。 |
| 错误 | `error.reported` 记录稳定 `code`、`category`、`retryable`、`evidence_artifact_ids`、`recovery_attempts`。区分主机指纹异常、SSH 认证失败、下载或校验失败、配置错误、模型认证拒绝、网关超时和响应校验失败。 |
| 待确认 | 超出已授权范围的具体动作走 `approval.requested`，附 `reason_code`、精确动作参数、证据、失效时间和 `resume_state`。由控制面计算动作摘要和决定版本。等待时先保存检查点，再暂停受限动作和模型调用。 |
| 产物 | `artifact.created` 记录 `artifact_id`、`kind`、`uri`、`size_bytes`、`sha256`、`provenance`。保存安装收据、配置摘要和脱敏结果，`result.submitted` 用产物 ID 引用 `result.json` 与 `report.md`。 |
| 回传 | Runner 写持久 outbox，重试沿用同一事件 ID。控制面分配最终序号。CLI 输出由 Runner 解析校验。直接 SSH 验证以 `direct_ssh` 留存本地报告，待 Worker 接口部署后再回传正式事件。 |

当前使用仓库的 Runner/Agent 内部交互契约。部署时根据 [V1 Worker 适配约定](REMOTE_AGENT_GUIDE.md#target-v1-worker-adapter) 转换事件和结果，控制面的 `waiting_decision` 对应内部 `waiting_approval`。安装和冒烟使用工具准备状态，避免混入迁移结果枚举。

## 远端心跳

15 分钟监督检查只用于持有有效 writer lease 的远端开发任务，由远端 Runner 在写入初始检查点后启动。短心跳和续租按 Worker 契约独立运行。等待决定时保存检查点并暂停模型调用，完成、失败或取消时交付最终记录、停止进程并清理租约和心跳。一次性 SSH 安装和短探针使用命令超时；监督器待接入远端 Runner 后单独验收。[心跳与恢复约定](CODEX_HEARTBEAT.md)
