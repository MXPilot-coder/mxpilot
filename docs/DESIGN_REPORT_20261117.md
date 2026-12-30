# MXPilot 设计报告：通信、经验沉淀与配置搜索

日期：2026-11-17。范围：本地控制台经 SSH 连接远程 MXPilot 的通信，以及把运行记录整理成可复核经验的机制。强化学习按你的决定暂不做。

本文只写实际做过并验证过的内容。没做的在第 7 节单列。

## 1. 先看这三点

1. 服务现在只监听 `127.0.0.1`，写操作需要令牌。你的本地控制台要用 `ssh -L 8000:127.0.0.1:8000 root@<算力机>` 访问。
2. `gpt-6.1` 被系统标记为"已暂停"，连续被网关拒绝 5 次、从未成功。这是否因为网关没有这个模型 id，需要你用自己的 key 查网关模型列表，我没有读 `auth.json`，也没有调用网关。是否换 id 由你决定，系统不会自动换。
3. 16 个 RMSNorm 配置已经全部测完：直接用实测表即可，不需要学习器（第 5 节）。

## 2. 依据：调研方式与已核实的事实

先用 8 个只读子任务做调研：3 个核查（模型 id、传输、奖励信号）、3 个独立设计（确定性校准、经验记忆、强化学习）、2 个评审。调研期间没有改动任何文件，没有调用模型网关。设计取舍以核查到的事实为准，评审意见与设计冲突时从严。

| 事实 | 来源 | 影响了什么 |
|---|---|---|
| `gpt-6.1` 的 7 次请求全部 503，跨度约 4 天 19 小时；同期开发会话用 `gpt-6-astra`、`gpt-6.1-sol` 在 7 个失败窗口中的 6 个成功 | 运行日志、Codex rollout | 否定"瞬时故障"，设计了模型 id 健康门，而不是重试退避 |
| 分类器用正则 `503`，会把 `max_abs_error=0.05031` 判成网关故障 | 我在代码上复现 | 重写分类器 |
| 7 条 RSI 提案中 4 条是环境故障，不是迁移结论；2 条经验全是网关故障 | `/api/state`、SQLite | 环境故障与迁移结论分流 |
| 服务绑定 `0.0.0.0:8000`，无认证；写请求只在带 `Origin` 头时才校验同源 | 进程参数、`server.py` | 加令牌、Host 白名单、绑回环 |
| `/api/state` 265KB，每 2.2 秒轮询；单个 `gpu_llm` 记录就占 86KB | 实测 | 列表瘦身、gzip、ETag |
| 同一份代码、同一评测器两次 Triton 评测相差 12.8%，差异主要来自基线 | 运行记录 | 按候选绝对耗时比较，不用比值 |
| `rmsnorm-dsl-v1` 只有 16 个配置，agent 带标签轨迹为 0 条 | `kernel_template.py`、数据库 | 先做穷举，不做学习 |

## 3. 设计一览

### 3.1 传输与安全

| 设计 | 做法 | 为什么这样做 |
|---|---|---|
| 写令牌 | 首次启动生成 `runtime/access-token`（0600），写操作要 `Authorization: Bearer` 或 HttpOnly Cookie；读操作不要令牌 | 读接口被前端 2.2 秒轮询，加令牌收益小；写接口有费用和 GPU 占用。令牌从不打印、不写日志 |
| Host 白名单 | 只接受 `127.0.0.1`、`localhost`、`[::1]` 和 `--allow-host` 额外指定的名称，GET 和 POST 都检查 | 挡 DNS rebinding，原来只比较 `Origin` 和 `Host`，两者都可由攻击者控制 |
| 启动保护 | 绑定非回环地址时禁止 `--no-token` | 防止误开无认证的公网服务 |
| 浏览器会话 | `POST /api/session` 验证令牌后下发 HttpOnly、SameSite=Strict 的 Cookie | 页面脚本读不到令牌 |
| HTTP/1.1 keep-alive | 设置 `protocol_version` 和 65 秒超时，监听队列 64 | 走 `ssh -L` 时每个新连接是一个新通道。实测 5 个请求只建 1 个连接 |
| 先读请求体再做判断 | 所有 POST 先读完 `Content-Length` 的字节，再校验 | keep-alive 下提前返回会留下未读字节，污染下一个请求。超大请求（413）和分块请求（411）会主动关连接 |
| 幂等键 | `Idempotency-Key` 请求头；同键同内容返回原结果并带 `Idempotent-Replay: true`；同键不同内容返回 409；失败请求不缓存，可用同键重试 | 断线重试不再重复建 run。缓存最多 500 条，服务崩溃留下的"处理中"记录在启动时清掉 |
| 结构化错误 | 响应体保留原有字符串 `error`，新增 `detail:{code,message,retryable,request_id}` | 旧前端不受影响，新控制台不用解析文案 |
| 兜底 | POST 和 GET 路由里意外异常统一返回 500 加 request id，响应中不含异常内容 | 原来 `GET /api/automation/`（尾部斜杠）会返回空响应并断连 |
| 状态瘦身 | `/api/state` 默认不含 `candidate`、`asset`、`prompt_suite`、`llm_profile` 和计时样本数组；`?full=1` 返回原样；`/api/runs/{id}` 详情始终完整 | 前端对这些字段没有读取（我用 grep 核对过） |
| gzip 与 ETag | 超过 1KB 的 JSON 压缩；ETag 匹配返回 304 | 见下表 |
| 全局事件游标 | `GET /api/events?after=<seq>&limit=` 返回所有 run 和会话的事件，游标超出范围时 `reset:true` | 为将来的增量推送做准备。events 表补了 `(run_id, seq)` 索引 |
| `/api/health` | 增加队列状态、认证模式和事件游标 | 原来只返回 32 字节，无法当心跳用 |

实测体积：

| 请求 | 原来 | 现在 |
|---|---|---|
| `/api/state` | 264,751 B | 84,954 B（gzip 17,481 B） |
| `/api/state?full=1` | — | 265,941 B（gzip 62,553 B） |
| 带 `If-None-Match` 重新请求 | 完整重传 | 304，响应体 0 B |

### 3.2 失败分类与环境故障隔离（`harness/failures.py`）

- **锚定的分类器**。只认 `status 503`、`error_status 503`、`HTTP/1.1 503`、`503 Service Unavailable` 或网关原话"全部渠道"。判断顺序是评测器完整性、正确性，然后才是网关，所以日志里同时有 503 和 `CORRECTNESS_FAILED` 时按正确性算。`runner.py` 和 `automation.py` 共用这一份。
- **两个域**。`infrastructure`（网关、沙箱、硬件、中断、评测器文件变动）和 `finding`（正确性、性能、依赖等迁移结论）。
- **incident 合并计数**。环境故障不再写 RSI 提案，而是按"类别加归一化后的证据"合并成 incident，只增计数。归一化时去掉数字、十六进制串和 `cf-ray`。同一个 run 重复登记不重复计数。
- **经验不再混入故障**。Agent 会话因环境原因停止时只记 incident，不写 experience；经验检索默认排除环境类，不进入 Agent 提示。原来的检索把整条 JSON 做子串匹配，单字符词也能命中，现在只对结构化字段打分并忽略 1 到 2 个字符的词。
- **网关处置建议改写**。原文是"恢复网关可用渠道后重试"，预设了瞬时故障。现在写的是先核对该 id 是否可路由，不要静默替换。
- **重复配置改为硬约束**。原来 Agent 提了重复配置整个会话就停。现在把已测配置作为 `excluded_configs` 传给下一轮，用完预算才停。`Laboratory` 循环同样处理。
- **迁移**。`migrate()` 是加法且幂等：给现有提案补 `domain` 字段，把环境类提案折进 incident，为已完成的 run 补遥测。没有删除任何记录，原始证据文本不变。对线上库实际执行结果：7 条提案中 4 条标为环境类，3 条保留为迁移结论；生成 2 个 incident、15 条补录遥测。

### 3.3 模型 id 健康门（`ModelHealth`）

- 记录 `gpt-6.1` 连续被网关拒绝的次数。达到 3 次后，多轮模型任务（`agent_rmsnorm`、Agent 会话、自动实验循环）返回 409 `model_id_unverified`。
- 最小连接探针和 `codex` 规划任务不受限，因为它们是恢复手段。任何一次成功响应，包括"模型答了但格式不合法"，都会清零计数并解除暂停。
- 启动时用历史记录回放初始化：线上库当前是连续被拒 5 次、成功 0 次，所以一上线就是暂停状态。
- 这样做的原因：核查显示 7 次请求跨 4 天全部失败，继续自动重试只会重复占用预算。

### 3.4 运行遥测（`harness/telemetry.py`）

每个终态 run 由控制器写一条遥测，候选没有写权限，写入失败只记事件，不让 run 失败。

- 评测器哈希、环境指纹、耗时、失败类别和域。
- 请求的模型和观察到的模型。Codex 路径不报告观察到的模型，所以写 `unknown`，不复制请求值。
- GPU 状态：运行前后的 XCORE 时钟、板卡功耗、热点温度、sGPU 利用率和配额、降频原因。环境指纹不包含这些，但它们会影响计时。读取 `mx-smi` 约 0.05 秒。
- 加速比的 95% 区间：对每个 case 的配对计时做 bootstrap，种子取 run id，结果可复现。判定规则：区间下限大于 1.03 才是 `gain_candidate`，上限小于 1.0 是 `regression`，其余是 `no_gain`，没有区间是 `no_interval`。
- 局限：区间只反映单次运行内的波动。线上两次 Triton 评测点估计相差 12.8%，各自区间是 [2.32, 2.62] 和 [2.09, 2.35]，只有很窄的重叠。所以 `gain_candidate` 的含义只是"值得在新进程里复测"，不是已确认的收益。

### 3.5 穷举扫描（`harness/sweep.py`）

- 对 `rmsnorm-dsl-v1` 的 16 个配置，按固定种子的随机顺序，分多轮、多次重复评测。预算限制：每轮重复 1 到 5 次，共 1 到 3 轮，总数不超过 240。
- 每个点都是一次普通的 `gpu_candidate` 运行，走原来的独立评测器和 16 组边界检查。没有新增评测路径，评测器文件没有改。运行记录里 `model` 为空，补丁清单里注明"控制器穷举，无模型参与"。
- 需要独占 GPU 槽：槽在用或队列非空时拒绝启动（409 `gpu_busy`）。扫描期间如果 harness 文件被改，立即停止（`CONTROLLER_CHANGED`），避免混用评测器版本。重启时未完成的扫描标为 `interrupted`。
- 按候选的绝对耗时（各 case 的几何平均）比较配置，不用相对 PyTorch 基线的比值，因为基线在不同运行间漂移。
- 分析规则：
  - `insufficient_data`：有效配置少于 4 个，或每个配置只有一次测量（无法估计噪声）。
  - `noise_dominated`：两轮排名的 Spearman 相关系数低于 0.5。
  - `no_separation`：最优与中位配置的差距小于 2σ。
  - `large_tie_set`：与最优并列的配置有 8 个或更多。
  - `table_lookup`：以上都不是，说明少数配置明显更好且可复现，用实测表即可。
- 这些阈值（2σ、8 个、0.5）是我定的经验值，在跑完整扫描之前就写进了代码，没有校准过。
- 每个配置的失败原因保留在表里，扫描中的失败不再每次生成一条 RSI 提案。

### 3.6 运行队列

`codex` 和 `agent_rmsnorm` 现在用独立的队列和 worker，不再占 GPU 槽。核查时记录到 4 次失败的模型调用共占用 GPU 槽 495 秒。GPU 评测仍然串行，计时语义不变。

### 3.7 前端

- 新增"学习与经验"页：模型 id 状态、统计卡片、扫描入口和结果表（按耗时排序，并列和最优有标记）、运行遥测表（判定、区间、失败类别、GPU 状态）、环境故障列表。
- "自我改进"页的待办数和角标只统计迁移结论；环境类提案折叠显示并说明原因。
- 所有写请求自动带 `Idempotency-Key`；遇到 401 弹出令牌输入框，验证后重试一次。
- 桌面和手机尺寸都验证过：无脚本错误、无控制台错误、无横向溢出，令牌 Cookie 为 HttpOnly 且页面脚本读不到。

## 4. 接口清单

新增（均为拟议之外的实际接口，已部署）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/events?after=&limit=` | 全局事件游标，最大 500 条 |
| GET | `/api/learning` | 学习页的聚合视图，只读 |
| GET | `/api/telemetry?limit=` | 运行遥测 |
| GET | `/api/incidents` | 环境故障合并统计 |
| GET | `/api/models/health` | 模型 id 健康状态 |
| GET | `/api/sweeps`、`/api/sweeps/{id}` | 扫描记录与分析 |
| GET/POST | `/api/session` | 查看或建立浏览器会话 |
| POST | `/api/sweeps` | 启动扫描 `{repeats, rounds}` |
| POST | `/api/sweeps/{id}/cancel` | 停止扫描 |

变更：`/api/state` 默认瘦身（`?full=1` 恢复）；`/api/health` 内容增加；`/api/experience` 默认不含环境类（`?include=infrastructure` 可查看）。

稳定错误码：`unauthorized`(401)、`host_not_allowed`(403)、`cross_origin`(403)、`length_required`(411)、`payload_too_large`(413)、`idempotency_key_reuse`(409)、`request_in_progress`(409)、`model_id_unverified`(409)、`sweep_active`(409)、`gpu_busy`(409)、`bad_request`(400)、`bad_cursor`(400)、`bad_idempotency_key`(400)、`internal_error`(500)。

这些接口是现有原型服务的扩展。`LOCAL_CONSOLE_PROMPT.md` 里的 `/api/v1/*`、Worker 租约、Control Plane、SSE 等目标契约仍然没有实现。

## 5. 扫描结果（数据）

扫描 `sweep-0962b966`：96 次评测，用时 20.2 分钟，90 次成功。每个配置 6 次测量，分在两轮，每次都是独立进程。

- 决策：`table_lookup`。两轮排名的 Spearman = 0.90。
- 最优：`w4r1`（num_warps=4，rows_per_program=1），0.0934 ms。比中位配置（0.1009 ms）快 8.0%。单配置典型离散度（σ）2.8%。
- 并列前五（在 2σ 之内）：`w4r1`、`w4r2`、`w2r1`、`w8r1`、`w1r1`。`w4r1` 和 `w4r2` 只差约 4%，所以"选 `w4r1`"没有强证据，这五个都可以用。
- 最差的有效配置是 `w2r8`（0.1801 ms），比最优慢 93%；`w1r4` 慢 78%。配置选错的代价是真实存在的，值得查表。
- `w1r8` 6 次全部失败：`Triton Error [MACA]: memory size or pointer value too large to fit in 32 bit`，是硬件私有内存上限，应当从可选集合里剔除。
- 评测期间 GPU 时钟 428 MHz，功耗约 50 到 59 W，没有降频。
- 之前的小规模试跑 `sweep-80169c84`（每配置 1 次）得出 `no_separation`，原因是每个配置只有一次测量，无法估计噪声。这个结论不成立，我随后把"每配置只有一次测量"改判为 `insufficient_data`。

这个结论只对 RMSNorm、`rmsnorm-dsl-v1` 这个适配器、这个 25% 的 sGPU 切片成立。

## 6. 验证

| 项目 | 结果 |
|---|---|
| 单元与集成测试 | 97 项通过（改动前 59 项，新增 38 项） |
| 新增测试覆盖 | 分类器边界、模型健康门、incident 合并、迁移幂等、bootstrap 区间、扫描分析（用假数据）、扫描编排（假 runner：顺序、预算、独占、评测器变动、取消、重启）、传输层（令牌、Host、幂等、gzip、ETag、keep-alive、超大请求、500 兜底、事件游标） |
| 改动的 3 项旧测试 | 2 项因"重复配置不再结束会话"调整期望；1 项因"网关故障不再写经验"调整，并补了一个真正的迁移结论仍写经验的断言 |
| 浏览器检查 | 桌面和手机各一次通过，`tests/learning_browser_check.py` |
| 真实硬件 | 96 次评测全部经过独立评测器；其中 1 次完整扫描加 1 次试跑 |
| 线上与测试一致 | 逐文件比较，线上文件与跑过测试的文件完全相同 |

## 7. 没做的，以及原因

- **强化学习、Thompson 采样、LoRA**：按你的决定不做。扫描结果也支持这一点：16 个点测完只要 20 分钟，且最优配置只比中位配置快 8%。
- **经验检索的影子模式和记忆开关对比**：需要 `gpt-6.1` 成功产出提案，目前一次都没有。
- **显存校准与档位升级**：只有 1 个显存数据点，可见显存只有 15.25 GiB，32 和 64 档不存在。
- **前端改为事件驱动刷新**：后端已有游标接口，前端仍在轮询 `/api/state`。
- **sshd 加固**：`PermitRootLogin yes` 和 `PasswordAuthentication yes` 仍然开着。这是系统配置，我没有改。
- **Agent 提示里的冗余**：经验注入仍是 JSON 整体，没有做字节上限和未审阅过滤。目前经验库里没有迁移类记录，所以实际影响为 0，等有数据再做。
- **经验审阅按钮**：`/api/experience/{id}/review` 仍然只有接口，前端没有入口。

## 8. 需要你决定或注意的事

1. **模型 id**：查网关的模型列表（零 token 成本），确认有没有裸的 `gpt-6.1`。如果只有 `gpt-6.1-sol`，由你决定是否换。
2. **告诉开发会话**：Codex 会话（PID 29795）还在改同一个目录。它读到的 `server.py`、`runner.py`、`automation.py`、`laboratory.py`、`store.py` 都是旧版本。让它先重新读这些文件再动手，否则整文件写回会覆盖这些改动。
3. **SSH 访问**：见第 1 节。同时请决定是否收紧 sshd。
4. **旧的浏览器验收脚本**（`tests/browser_check.py`、`models_browser_check.py`、`theme_browser_check.py`）会向线上服务发写请求，现在没有令牌会被拒绝，需要时给它们补令牌。
5. **没有提交 git**：仓库里有开发会话未提交的改动，和我的改动混在一起，提交方式由你决定。
6. **README 过时**：README 里仍然说可以用 `--host 0.0.0.0` 访问，现在需要令牌，我没有改。
7. **环境类提案与 incident 双份保存**：原提案记录保留了，只是标了 `domain`；incident 是它们的合并视图。

## 9. 部署与回滚

- 改动前备份：`runtime/backups/20261117T131925Z/`，含被改文件的 `source-before.tar` 和数据库快照。升级后核对过：run、proposal、experience、automation、loop 的数量与备份一致。之后 `scan` 和 `candidate` 的数量增加，是服务重启后定时检索自己跑的，不是我的改动。
- 部署前我核对了线上文件仍等于我基于的快照，并确认服务空闲（没有运行中的任务）；开发会话在这期间改了 `agent_executor.py` 和 `toolchain.py`，我保留了它们的版本。
- 部署中有一次失败的重启：第二次重启时 PID 文件里存的是包装进程，没能停掉旧服务，新进程因端口被占用退出。旧服务一直在提供服务，没有中断，之后手动停掉旧进程重启成功，PID 文件已改为真实监听进程。
- 试跑扫描（1 轮 1 次）里 `w1r8` 的失败在修复前生成了 1 条迁移类提案，所以提案总数从 7 变成 8。这条没有删除。
- 回滚办法（未实际演练）：停止服务，把备份 tar 解包覆盖回 `/data/mxpilot`，删除新增的 6 个文件，用旧参数重启。数据库不需要回滚，新增的记录类型和字段旧代码会忽略。

## 10. 文件清单

新增：

| 文件 | 行数 | 内容 |
|---|---|---|
| `harness/failures.py` | 172 | 分类器、`ApiError`、模型健康门、incident、迁移 |
| `harness/telemetry.py` | 115 | 遥测、GPU 快照、bootstrap 区间、判定、补录 |
| `harness/sweep.py` | 225 | 穷举扫描编排与分析 |
| `static/learning.js` | 86 | 学习与经验页 |
| `tests/test_learning.py` | 527 | 38 项新测试 |
| `tests/learning_browser_check.py` | 53 | 浏览器检查 |

修改：`server.py`、`harness/runner.py`、`harness/automation.py`、`harness/laboratory.py`、`harness/store.py`、`harness/patches.py`、`static/app.js`、`static/index.html`、`tests/test_agent.py`、`tests/test_automation.py`。

调研过程的原始输出在 `/root/.claude/projects/-/d0414cde-9b6e-4dbb-9899-6dca48b8f3e4/subagents/workflows/wf_bfcc2201-392/journal.jsonl`。
