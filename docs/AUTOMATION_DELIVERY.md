# Codex / Claude Code 自动化开发：部署与接口

更新：2026-11-18。主入口：`http://127.0.0.1:8000/#automation`。本地电脑也可直接打开 [离线工作台](mxpilot-preview.html)，进入「Agent 自动化」查看真实记录；离线文件不能发起远程任务。

已融合 Claude Code 的通信和经验设计，见 [融合记录](DESIGN_INTEGRATION.md)。Agent 的历史经验默认为已审阅且同环境的至多 6 条、6 KB 摘要；任务可设 `memory_mode:"off"`。RMSNorm 同时获得经过环境及评测契约核对的只读配置表，历史表不替代本次评测。

默认推荐 **Codex CLI**，保留 **Claude Code** 为同契约适配器。两个执行器都明确请求 `gpt-6.1`，不自动切换模型。Claude Code 调用 GPT 模型需要一个支持 Anthropic Messages 协议并能路由该模型 ID 的兼容网关；安装 Claude Code 并不意味着 Anthropic 官方 API 提供这个模型。

## 本次已实现与实测边界

| 能力 | 实现 | 验收情况 |
| --- | --- | --- |
| CLI 自动安装 | 缺失时安装固定版本；Linux x86_64/aarch64；无需 Node；官方原生发行包、SHA512 校验、版本运行、安装回执 | x86_64 两种 CLI 均真实安装成功；aarch64 路径尚未实机验收 |
| 自动配置 | 导入本机已有认证及网关地址，为每次调用生成独立私有目录；模型固定 | 配置隔离、权限、全局文件不变均经回归检查 |
| Macawiki | 复用完整仓库快照，支持更新；相关资料、路径、commit、SHA256 和许可证随任务保存 | 当前完整快照 160 文件、150 文本索引 |
| Agent 调用 | 非交互 stdin 输入，JSON schema 输出，日志脱敏，进程组超时/取消 | 两种 CLI 都真实启动并到达网关；均收到 503 |
| RMSNorm 闭环 | 模型选有限参数 → 控制器生成模板 → 独立 C500 正确性/计时 → 下一轮反馈 | 控制流经隔离测试，模板此前有 C500 实测；模型驱动闭环尚未成功验收 |
| Python 补丁 | 固定 GitHub commit 的 1–4 个 Python 文件；检查路径、基文件 SHA256、AST，导出 diff/manifest | 校验与修复反馈经隔离测试；任意补丁尚不执行 |
| 经验沉淀 | 记录目标、环境指纹、来源与知识版本、每轮结果；相关经验注入下次任务；显式审阅留历史 | 环境故障单独进入 incident，不混入迁移经验；不自动授予 verified |

真实安装证据：[agent-install-validation.json](agent-install-validation.json)。安装验证发生在 `runtime/installer-validation/`，现有系统 CLI 没有升级。默认固定 Codex **0.167.2**、Claude Code **2.1.322**；后续换版应先核对命令行参数再更新 `DEFAULT_VERSIONS`。

真实连接探针 `auto-7cefa292`（Codex）和 `auto-a9865ba1`（Claude Code）都在 90 秒预算内停止，记录 `model_gateway`。它们没有返回有效提案，没有产生 GPU 加速结论。CLI 返回的 requested/observed model 只作为客户端和网关报告记录，不能独立证明网关内部模型身份。

## 一次性部署

在远程机器的项目根目录执行：

```bash
python -m pip install -r requirements-agent.txt
python scripts/agent_bootstrap.py --install-missing --sync-macawiki
python server.py --host 127.0.0.1 --port 8000
```

Python 3.10 需要 `tomli` 解析 Codex provider 配置，Python 3.11+ 使用标准库。Bootstrap 不修改 MACA、PyTorch、显卡驱动或全局 Claude 主题。已有 CLI 会直接复用；缺失的 CLI 写入 `runtime/toolchain/bin/`，只提取指定可执行文件，不执行下载包中的安装脚本。

通过已核实主机身份的 SSH 连接转发端口后，在本地浏览器打开映射地址。例如本地映射为 18000 时访问 `http://127.0.0.1:18000/#automation`。浏览器页面与 API 使用同源地址，不需要为前端开放远程任意跨域访问。

当前服务启动时生成 `runtime/access-token`（0600），首次写操作需要输入该访问令牌。它与模型 API 密钥不同。控制台通过 `/api/session` 换取 HttpOnly Cookie；Local Bridge 也可使用 `Authorization: Bearer <访问令牌>`，不要把模型密钥放到网页中。仅回环地址的受信任开发环境可选择 `--no-token`；跨机器连接仍应通过 SSH/HTTPS。

## 认证与配置来源

安装程序无法生成你的模型账号或 API 额度。需要预先在远程服务的运行账号下配置一次已有认证，此后会话自动导入：

| 执行器 | 读取来源 | 会话配置 |
| --- | --- | --- |
| Codex | `$CODEX_HOME/auth.json`，缺省 `~/.codex/auth.json`；或 `OPENAI_API_KEY`；自定义 provider 的 `env_key` / bearer token | 只复制认证和 provider 的必要字段；模型固定，审批 never、read-only；不复制全局 hooks/plugins/MCP |
| Claude Code | 进程环境或 `~/.claude/settings.json` 的 `ANTHROPIC_API_KEY`、`ANTHROPIC_AUTH_TOKEN`、`ANTHROPIC_BASE_URL` | 独立 `CLAUDE_CONFIG_DIR`，空设置，显式模型、关闭工具/MCP 与会话持久化；不继承默认 Opus/Sonnet/Haiku 映射 |

Claude 适配器当前导入 API 认证，不自动复制 OAuth 登录会话。模型不存在、认证失败或网关拒绝时，任务明确失败。`auth=configured` 只说明发现认证配置，不代表密钥有效或模型可用。

私有配置位于 `runtime/toolchain/sessions/<provider-and-path-hash>/`，目录 0700、认证文件 0600。任务产物位于另一个目录 `runtime/automation/<id>/`，下载包不包含 toolchain 配置。服务输出不打印密钥；认证目录及全部 runtime 不打入源码演示包。

## 运行与收束

控制台依次使用「检查工具链」「安装缺失工具」（按需）和「同步 Macawiki」（按需）。已配置机器可直接创建会话，无需每次重新准备。

```mermaid
flowchart LR
  A[冻结目标、版本与预算] --> B[检索 Macawiki 与适用经验]
  B --> C[Codex 或 Claude Code]
  C --> D{输出校验}
  D -->|不合格| C
  D -->|有限 RMSNorm 参数| E[独立 C500 评测]
  E -->|未达目标且有预算| C
  E -->|达标或预算结束| F[证据归档与经验]
  D -->|Python 补丁| G[导出候选，等待隔离 Worker]
  C -->|认证、网关或超时| H[环境故障记录]
```

重试共享同一个有限预算：最多 3 轮、每轮 Agent 20–180 秒，另有整会话墙钟预算。重复 RMSNorm 配置不会再评测，反馈排除配置后消耗本轮继续；预算耗尽则停止。没有无限重试。模型渠道连续拒绝达到健康门限后，新多轮任务会被拦截，最小探针仍可用于检查恢复。

RMSNorm 只调整 `num_warps` 与 `rows_per_program`，各取 `{1,2,4,8}`。它不是整个上游项目的自动移植。正确性契约、独立评测器、基线和计时输入由控制器管理；会话前后检查控制器哈希，GPU 结果必须匹配环境指纹。达到目标 speedup 只得到 recorded 的探索结果，还需要独立复测和审阅。

Python 补丁的停止状态 `needs_worker` 是正常边界：AST 正确不等于导入成功、数值正确或性能提升。当前机器没有已验收的通用隔离 Worker，因此不会直接在服务进程权限下运行模型生成的任意 Python。后续 Worker 应消费 `candidate.patch` 与 `patch-manifest.json`，在固定镜像中执行独立测试，返回原始样本与环境/源码哈希，再允许发布。

## 当前可调用接口

以下为已经实现的原型接口，区别于 [本地控制台提示词](console-design/LOCAL_CONSOLE_PROMPT.md) 中规划的 `/api/v1/*`。服务返回 JSON；失败含 `error`，新版控制面另有 `detail.code/retryable`。有副作用的请求需访问令牌，可加 `Idempotency-Key` 防止同一次操作因网络重发而重复执行。

| 方法与路径 | 请求 | 响应/用途 |
| --- | --- | --- |
| `GET /api/automation` | 无 | 工具状态、活动操作、最近 50 会话、经验数量、支持模式 |
| `POST /api/automation/setup` | `{"install_missing":true,"sync_knowledge":false}` | 202；后台准备，轮询上一个接口的 `tools.status` |
| `POST /api/automation/sessions` | 下方任务 JSON | 202；返回会话及 `id` |
| `GET /api/automation/{id}` | 无 | 完整 `session` 与 `events` |
| `POST /api/automation/{id}/cancel` | `{}` | 请求取消；轮询至终态，必要时取消关联 GPU 任务 |
| `GET /api/automation/{id}/artifacts` | 无 | ZIP：任务、上下文、知识、调用参数、脱敏事件、结果、补丁和收束记录 |
| `GET /api/experience?q=RMSNorm` | 可选 `include=infrastructure` 查看旧环境记录 | 排除 rejected；默认只检索迁移经验 |
| `GET /api/config-reference` | 无 | 当前环境匹配的 RMSNorm 配置参考、重复失败记录及来源；不启动任务 |
| `POST /api/experience/{id}/review` | `{"status":"reviewed","note":"已核对原始样本及目标环境。"}` | 审阅结果与追加历史；status 也可为 rejected；不接受 verified |
| `GET /api/learning` | 无 | 环境故障、模型渠道健康、运行遥测视图 |
| `GET /api/session` / `POST /api/session` | POST：`{"token":"<访问令牌>"}` | 检查登录/建立浏览器会话；模型密钥不经过此接口 |

连接探针最小请求：

```json
{
  "provider": "codex",
  "mode": "probe",
  "objective": "确认 GPT-6.1 能返回所需结构化响应。",
  "max_iterations": 1,
  "agent_timeout_seconds": 90
}
```

闭环任务示例，`candidate_id` 必须替换为 `/api/discovery` 返回的实际候选：

```json
{
  "provider": "codex",
  "mode": "rmsnorm",
  "candidate_id": "<实际候选 ID>",
  "objective": "参考固定版本 Macawiki，在 C500 上保持 RMSNorm 正确性并验证候选收益。",
  "max_iterations": 3,
  "agent_timeout_seconds": 120,
  "target_speedup": 1.05
}
```

`provider` 可改为 `claude`。Python 补丁任务改用 `mode=python_patch` 并加 `source_files:["src/op.py"]`；候选须有固定 40 位 commit，文件必须真实存在且总上下文不超过 60 KB。每个补丁至多 4 个文件、总输出 80 KB，禁止修改 harness/tests/evals、指令文件和列表外路径。

任务另接受 `memory_mode:"reviewed"`（默认）或 `"off"`，选择会被冻结在任务契约中。关闭历史经验不会删除记录，也不关闭当前会话的逐轮反馈。`context.json` 保存实际注入的摘要、记录哈希及配置表来源，便于之后对照有/无经验的运行；当前没有模型成功轨迹，尚不宣称经验提升效果。

终态包括 `completed`、`blocked`、`budget_exhausted`、`cancelled`、`interrupted`、`needs_worker`、`stopped`。客户端应同时显示 `stop_reason` 和证据范围，不能把 HTTP 202、`patch_ready` 或语法校验通过解释为迁移成功。服务重启会把未完成会话标为 interrupted，并取消旧关联评测；恢复工作应创建新会话保留历史。

## 后续接入位置

当前可运行：工具准备、任务约束、知识上下文、双 CLI、有限算子闭环、候选补丁审核、经验记录和控制台。当前真实阻塞：模型网关仍未提供有效 GPT-6.1 响应；因此尚无模型自主完成迁移的成功记录。

仍需后续实现和验收：通用隔离 Worker、任意项目构建与运行、云算力启停、跨项目批量调度、Gitlink 建仓与发布。应沿用独立 evaluator、版本固定、幂等键、原始证据和预算约束；不要通过放宽执行权限来跳过这部分。
