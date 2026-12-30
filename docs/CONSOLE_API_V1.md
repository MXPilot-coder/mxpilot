# MXPilot Console 接口契约

版本 `console-api-v1-draft`，依据用户提供的产品及接口协议生成，不声明远程后端全部实现。目标接口见 `openapi.json`，核心类型见 `src/api-types.d.ts`。

## 命名空间与事实来源

| 前缀 | 调用者 | 职责 |
| --- | --- | --- |
| `/api/v1/*` | UI 经本机 Bridge | 常驻控制面的任务、预算、授权、事件、资源、产物和发布。 |
| `/local/v1/*` | 本机 UI 会话 | 连接配置、主机身份、探测、隧道、模式；不透传远程。 |
| `/worker/v1/*` | 独立短期节点身份 | 心跳、租约、事件、产物、完成；浏览器无权限。 |

本机扩展 `/local/v1/session` 建立会话并返回 CSRF token；`/local/v1/settings` 选择 adapter；`/local/v1/demo/actions` 仅显式推进 Mock 情景，不是供应商 API。`session` 响应包括 `csrf_token`、脱敏 `settings` 和本机 `capabilities`。

Control Plane 是任务事实来源。断网只改变连接状态，远程运行不归零。要自动关闭 GPU，控制面须处于持续在线的独立节点，不能依靠已关闭的自宿主实例唤醒自己。

## 通用约束

- snake_case；UTC RFC3339；显存/内存 GiB；时间字段显式 ms/sec。
- 价格使用 `currency + amount_minor`，遵守对应币种最小单位。
- ID 不透明，commit、模型 revision、镜像/evaluator digest、策略版本显式保留。
- 列表 `{items,next_cursor}`，limit 默认 50、最大 200，不携带完整日志/token 数组。
- 写请求携带 `Idempotency-Key`；同 key 同内容重放同结果，内容变化 409。
- 修改携带 `expected_version`；Decision 同时绑定 `action_digest`，旧版本 409。
- 异步工作 202 `{operation_id,resource_id,status:"queued"}`，另查询 operation；配置可 201。
- 错误使用真实 HTTP 状态与 `{error:{code,message,retryable,details,request_id}}`。

能力 `supported / unavailable / unconfigured` 决定操作可用性。HTTP 可达不等于支持购买、租约或发布。

## 预估、计划与评测

发现/导入 → 锁定 commit → 预估 → 选资源 → 冻结计划 → 批次 → 运行 → 独立评测 → 交付。项目 `execution_support` 为 `adapter_available / plan_only / unsupported`，发现仓库不等于能自动迁移任意项目。

主状态 `queued → provisioning → preparing → building → smoke_testing → validating → benchmarking → completed`，分支 `waiting_decision / retry_wait / failed / cancelling / cancelled`。重试创建新 attempt，保留旧证据；pause 仅停止新派发，cancel 等待执行侧确认停止。

16 / 32 / 64 GiB 是档位。实际调度比较 Worker 可见配额、空闲和预留；两张 16 GiB 不等价一张 32 GiB。未知保持 null/unknown，先 probe。不能擅自缩短序列、改 dtype 或模型绕过显存限制。

正确性、性能和收益分开。“正确但无收益”是正常结果。MACA 实测、CUDA baseline、来源报告数字分别标识。记录硬件、输入、seed、预热、同步、重复与计时协议；候选不得修改受保护 evaluator、镜像或私自放宽误差。

模型执行器保留 `gpt-6.1`，以实时能力/测试判断可用性，不静默更换。

## 消息、Decision 与事件

自由文本仅用于讨论。正式授权为 `option_id + expected_version + action_digest + client_message_id`；`approve_once` 只放行绑定动作；`defer` 保持 pending；超时不批准。价格、commit、plan、目标仓库或可见性变化使旧 digest 失效。

Action digest 为 canonical JSON 的 SHA256。原子验证 pending、期限、版本、digest、权限后写审计与 durable outbox，重复不再次消费授权。等待时保存检查点，优先释放空闲 GPU。

SSE 信封为 `event_id,schema_version,occurred_at,entity_type,entity_id,entity_version,correlation_id,payload`，支持 Last-Event-ID；按 event_id 去重，忽略旧 entity_version；stream.reset 后重新读取快照。Legacy 轮询不伪装服务端 SSE cursor。

## 本机与凭据

Bridge 只监听 loopback，校验 Host/Origin，使用 HttpOnly / SameSite cookie 与 CSRF。UI 不持 SSH 密码、私钥、云/Gitlink token。未支持原生密钥库时显示 unavailable，不改用明文假装安全。

`local_os_keychain` 引用供本机 SSH；`control_plane_vault` 引用供远程无人值守服务，不能互读。首次指纹用户核实，变化后阻断，不使用 `StrictHostKeyChecking=no`。

## 发布

Gitlink 上游建仓/PR REST 尚未核实，不假定与 GitHub/Gitea 相同。配置目标不自动发布；固定 artifact manifest digest，复用 `(namespace,canonical_upstream_id)` 仓库映射，每轮运行独立研究分支。建仓后 push 失败的 retry 复用仓库。

默认不自动合并主分支、不 force push、不删除仓库、不上传权重。发布前检查许可证、secret 和产物 hash。短期下载 URL 不提交 Git。Worker 不持发布凭据，独立 Publisher 取得已校验产物。

## 旧原型

旧 `/data/mxpilot` 无 v1 前缀，包含 health/state/discovery、知识、资产与有限 runs/candidates/proposals/loops。Legacy adapter 显式翻译源字段，缺失信息保留未知。

旧端没有统一幂等/认证/SSE，也没有云开关机、Worker 租约、任意仓库执行、批量调度、消息授权或 Gitlink 发布。未支持操作 unavailable，不能路径重写冒充 v1。远程连接资料不记录在本契约；联通与实机执行结论须以本次独立诊断证据为准，不能从契约存在推断。

本契约优先于旧四份 Agent 草案冲突内容。

