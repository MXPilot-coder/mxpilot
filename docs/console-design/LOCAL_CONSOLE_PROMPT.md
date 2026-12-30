# 可直接交给本地开发 Agent 的提示词

2026-11-18 增量：远程原型已融合 Claude Code 的通信与经验设计，实际接口见 [DESIGN_INTEGRATION.md](../DESIGN_INTEGRATION.md) 和 [AUTOMATION_DELIVERY.md](../AUTOMATION_DELIVERY.md)。请先接入 SSH 回环隧道、`/api/session` 写令牌、幂等键、`/api/models/health`、`/api/config-reference`，以及 Agent 任务的 `memory_mode: reviewed/off`。这些是已实现原型接口，本文后面的 `/api/v1/*` 仍是目标设计。不要因为存在设计稿就把 Worker、SSE 或云算力启停标成已实现。

你要在我的 Windows 本地电脑开发 **MXPilot Console（沐曦迁移控制台）**。它是一个本地打开的紫色研究工作台：自动发现优秀 CUDA 项目，评估少卡迁移价值，选择远程沐曦算力，批量迁移和独立评测，收集结果，在策略允许时发布到我的专用 Gitlink 账号。默认只在必要决策时通过控制台消息请求人工确认。

本文件是目标产品及接口设计，版本 `console-api-v1-draft`。它不是“远程后端全部已经实现”的声明。本文件中的接口表和数据示例是新接口的目标契约；当前尚未附带机器可读 OpenAPI 文件，请开发时先据此生成并校验 `openapi.json`。当前远程原型仅有文末列出的旧接口。请先完成可操作的本地前端、Mock 状态机与本地连接服务适配层，不要假装未实现的远程功能已经成功。不要代替我购买云资源、创建 Gitlink 仓库或上传内容；真实执行须在用户配置并启用对应策略之后。

## 1. 交付与架构

优先交付 Windows 可运行的 **本地 Web UI + Local Bridge**，一个启动命令同时启动两者并打开浏览器。可选择你熟悉的受维护前端栈，保持 API client、状态、页面和 connector 解耦。桌面壳可后续添加。

四个组件：

1. **Console UI**：项目、资源、任务、证据、消息中心、发布和配置。UI 不保存 SSH 私钥、云密钥或 Gitlink token。
2. **Local Bridge**：只监听 loopback，向 UI 提供同源服务；调用本机 SSH 客户端、保存连接配置、建立隧道；凭据存 Windows Credential Manager/系统密钥库。负责代理统一 API；不能通过关闭浏览器就误停远程任务。
3. **Control Plane**：常驻 CPU 服务，拥有任务、策略、预算、确认请求、事件日志和调度状态；为断线恢复的事实来源。可以先安装在当前远程机器；若要自动关掉 GPU 机器，必须把此服务移到另一台持续在线的机器，否则关机后不能靠自己启动自己。
4. **Worker**：安装在 GPU 节点，运行受限任务、环境探测、候选 checkout、适配器和独立 evaluator。通过短期任务租约上报状态、心跳、产物。

UI → Bridge：同源 HTTP/SSE；Bridge → Control Plane：HTTPS 或 SSH 本地端口转发；Control Plane → Worker：优先 Worker 主动 HTTPS 拉取任务和上传事件，减少入站端口要求。SSH 用于首次接入、部署/启动 Worker 与诊断，不作为全部任务协议。

浏览器不能原生执行 SSH。不要把 SSH 密码写入 JavaScript、URL、日志、数据库明文或 localStorage。不要使用 `StrictHostKeyChecking=no`。首次主机指纹由用户核实并固定；发生变化时生成一条安全确认，不自动接受新指纹。

凭据引用必须标明归属：`{store:"local_os_keychain",id:"..."}` 仅供本机 SSH 使用；`{store:"control_plane_vault",id:"..."}` 供远程无人值守云管理和 Publisher 使用。远程服务不能读取本机密钥库。首次远程凭据配置通过已认证加密连接单独导入，任何查询只返回引用与权限范围。

控制面自动搜索应不依赖 GPU 启动。所谓“本地自己联网搜索”是指用户从本地发起并查看自动搜索；默认由 Control Plane 的 provider adapter 联网，避免浏览器跨域/限流/密钥问题。预留 `execution_site=bridge` 的本地联网 adapter：仅在能力已实现且 Bridge 在线时可用，离线时排队，不偷偷换来源。周期后台检索默认在 Control Plane 执行。

## 2. 用户旅程

第一次配置：连接控制面 → 添加 SSH/云 connector → 核实主机身份 → 探测 GPU/MACA → 设置预算/自动化策略 → 可选绑定 Gitlink → 开始自动发现或导入项目链接。

日常：发现候选 → 锁定 commit → 获取资源预估 → 选择或自动分配资源 → 冻结执行计划 → 批量排队 → checkout/build/smoke/correctness/benchmark → 有限 RSI → 汇总 → 按策略发布证据及迁移代码。用户主要查看仪表盘、运行详情、少量待办。

暂缓、失败、无收益、取消都要成为正常结果。断网、刷新、重复点击不会重复租卡、执行或发布。

## 3. 通用接口规范

三个命名空间，不能混用：

- **目标控制面**：UI 使用同源 `/api/v1/*`，Bridge 代理到 Control Plane。
- **本机连接服务**：`/local/v1/*`，仅 Bridge 实现，不透传远程。
- **Worker 私有协议**：`/worker/v1/*`，仅 Worker 凭独立身份调用，浏览器没有这个权限。

约定：

- JSON 使用 snake_case；UTC RFC3339；显存/内存单位统一 GiB，时间 ms/sec 明确到字段；价格 `amount_minor` 为指定币种最小单位，不假定全部币种小数位相同。
- ID 为不透明字符串；revision、镜像 digest、配置版本必须显式保留。
- 列表返回 `{items:[], next_cursor:null}`，支持 `limit`（默认 50，最大 200）、`cursor`。列表不能携带整份日志或模型 token 数组。
- 查询/单对象成功直接返回 JSON 对象；创建异步工作返回 HTTP 202 `{operation_id, resource_id, status:"queued"}`；纯配置创建可返回 201。
- 所有有副作用请求带 `Idempotency-Key`。重复同 key 同 payload 返回同 operation；同 key 不同 payload 返回 409。幂等记录至少保留任务生命周期及发布/账单审计期。
- 资源修改和确认决策带 `expected_version`，旧版本返回 409；避免多人/多窗口重复操作。
- 错误格式 `{error:{code,message,retryable,details,request_id}}`；使用 HTTP 400/401/403/404/409/422/429/503 等真实错误状态。UI 不解析字符串猜错误类别。
- `GET /capabilities` 返回 `contract_version` 与每项能力的 `supported / unavailable / unconfigured`，包括 discovery、ssh、cloud_power、lease_worker、artifact_upload、gitlink_create、gitlink_push、gitlink_pr。缺失能力不能显示成功按钮。
- 统一异步操作由 `GET /operations/{id}` 查询，状态 `queued/running/succeeded/failed/cancelled`；与具体业务 run/decision/publication 状态分开。
- Token 通过安全会话传递；不放 URL。Bridge 同源会话使用 HttpOnly、SameSite cookie、CSRF token，并校验 Host/Origin，防止恶意网页控制本机 Bridge。远程控制面不直接暴露当前无认证的原型端口。

## 4. 联网发现、候选和知识 API

| 方法 | 路径（相对 /api/v1） | 作用 |
|---|---|---|
| GET | /capabilities | 能力与版本 |
| POST | /discovery/scans | `{queries,providers,execution_site,limit}`，立即扫描 |
| GET | /discovery/scans | 扫描历史，包括部分成功和来源故障 |
| GET | /discovery/scans/{id} | 源观察时间、查询、去重数、错误、缓存年龄 |
| POST | /projects/import | `{repository_url,requested_ref}`，导入 GitHub/Gitlink 链接并异步锁定 commit |
| GET | /projects | `query/category/min_score/status` 过滤、分页 |
| GET | /projects/{id} | 项目事实、锁定版本、评分理由、资源线索、许可证、关联知识 |
| GET | /knowledge/search?q=... | Macawiki 文档检索与来源范围 |
| POST | /knowledge/sync | 同步固定公开来源，保留版本清单 |
| GET | /models | 已登记模型资产 |
| POST | /models/import | 从受支持公开来源或 **指定 Worker 上的路径**登记；local_path 必须附 worker_id，不能误认为浏览器文件路径 |

Project 最少包含：`id, repository_url, resolved_commit, provider, category, license, score, score_reasons, source_observed_at, source_status, provenance, resource_hints, knowledge_refs, execution_support`。`execution_support` 取 `adapter_available / plan_only / unsupported`；检索到并不等于已有任意仓库的执行能力。

热门程度使用近期活动、stars 增长、实现和评测证据等解释性特征；缺失为 null。区分 `source_reported / rule_inferred / measured`，不把论文加速数字当成本机结果。

## 5. 资源预估 API 与 16/32/64 GiB 选择

| 方法 | 路径 | 作用 |
|---|---|---|
| POST | /estimates | `{project_id,resolved_commit,model_asset_id,workload,target_backend}`，异步预估 |
| GET | /estimates/{id} | 获取不可变预估结果 |
| POST | /estimates/{id}/probe | 在预算允许的已有 Worker 上运行受限探测，生成新 revision，不覆盖旧估计 |
| GET | /resource-offers | 资源供给、实时价格/可用性、已有关联节点 |
| POST | /plans | `{project_id,estimate_id,policy_version,resource_constraints,adapter,benchmark_profile,publish_target_id}`，冻结计划 |
| GET | /plans/{id} | 完整执行计划、预算、适配器、基线和能力门禁 |

输入示例：

```json
{"project_id":"project_01","resolved_commit":"0123456789abcdef0123456789abcdef01234567","model_asset_id":"model_01","target_backend":"maca","workload":{"mode":"inference","dtype":"float16","quantization":"none","batch_size":1,"max_input_tokens":1024,"max_output_tokens":128,"tensor_parallel_size":1}}
```

Estimate 示例（仅接口演示数据，不是某真实项目测量）：

```json
{"id":"estimate_demo","status":"ready","project_id":"project_01","source_commit":"0123456789abcdef0123456789abcdef01234567","method":"static_plus_rules","confidence":"medium","memory_gib":{"weights":7.5,"kv_cache":2.0,"activations":1.0,"workspace":2.5,"estimated_peak":13.0,"required_with_headroom":15.3,"range_low":11.0,"range_high":19.0},"recommended_tier_gib":32,"gpu_count":1,"requires_probe":true,"unknowns":["目标后端 workspace 尚未实测"],"candidates":[{"tier_gib":16,"decision":"probe_only","reason":"已有 16G 档设备实际配额可能只有 15.25 GiB，低于 15.3 GiB 要求"},{"tier_gib":32,"decision":"preferred"},{"tier_gib":64,"decision":"unnecessary_for_current_estimate"}],"policy_version":3}
```

估算拆解：权重（含量化元数据）、KV cache、激活/临时空间、编译/算子 workspace、框架常驻开销和预留空间。KV cache 要考虑层数、KV heads、head dim、并发序列和 token 上限；算子项目按张量形状/临时缓冲估算，不能套模型参数量公式。返回 CPU RAM、磁盘、卡数和互联约束。

16/32/64 GiB 是资源档位，不是保证的实际可用显存。调度以 Worker 实测总量、可见配额、已租任务预留和当前空闲为准。两张 16 GiB 不自动等价一张 32 GiB。多卡仅在适配器验证支持相应并行方式时可用。

未知要保持未知。低成本 probe → 必要时 16→32→64 自动升级；只在预授权卡数/显存/预算范围内升级。升级不得偷偷缩短序列、改变 dtype 或模型；若要改变实验契约，创建 decision 和新 plan。OOM 分类、实际峰值、重试次数写回估计校准数据。

## 6. 远程连接、云资源与 Worker API

本机接口 `/local/v1`：

| 方法 | 路径 | 输入/输出 |
|---|---|---|
| GET | /capabilities | SSH 客户端、密钥库、连接服务版本 |
| GET | /connections | 本机已配置连接，仅返回脱敏信息 |
| POST | /connections | `{label,transport,host,port,username,credential_ref,control_plane_target}` |
| POST | /connections/{id}/probe | TCP/SSH/指纹探测；不自动写信任 |
| POST | /connections/{id}/trust | `{observed_fingerprint,verification_note,expected_version}`，首次由本机用户核实 |
| POST | /connections/{id}/connect | 建立 SSH 隧道/HTTPS 会话，返回脱敏状态 |
| POST | /connections/{id}/disconnect | 只断本机连接，不取消远程任务 |
| GET | /operations/{id} | 本机探测/连接的异步结果 |
| POST | /credential-imports | 启动原生密钥库导入流程，只返回 credential_ref；纯 Web fallback 只做一次性 loopback 提交，不记录内容 |

云/控制面接口 `/api/v1`：

| 方法 | 路径 | 作用 |
|---|---|---|
| GET/POST | /connectors | 列出/配置 `ssh_existing / cloud_provider / gitlink` adapter |
| POST | /connectors/{id}/test | 检查当前权限和能力；只读测试不创建资源 |
| GET | /workers | 节点在线状态、MACA/驱动、实际 GPU/显存、槽位、环境指纹 |
| POST | /workers/{id}/bootstrap | 用固定签名版本部署/启动 Worker，禁止任意 shell 作为 API 参数 |
| POST | /workers/{id}/drain | 停止领取新任务，完成现有任务后空闲 |
| GET | /instances | 云实例及计费状态；已有 SSH 主机可无 instance_id |
| POST | /instances | `{connector_id,offer_id,quote_id,policy_version}`，按策略购买/创建 |
| POST | /instances/{id}/power | `{action:"start|stop",expected_version}`，云 provider API 执行 |
| GET | /operations/{id} | 查询异步 bootstrap、开机、关机等结果 |

注意：SSH 只能连接已开机且可达的主机；云实例开机/关机/删除必须由支持的 provider adapter 提供。购买、开关机、删除是不同能力；首版不提供自动删除磁盘。供应商未指定，**不要写死某家 URL 或 CLI**，先提供 `CloudProvider` 接口：`list_offers/get_quote/create/start/stop/get_status/get_usage`。报价带 `quote_id,currency,amount_minor_per_hour,expires_at,billing_granularity`；过期重查，未知价格默认不能自动购买。停止实例不保证磁盘/IP 费用停止，UI 显示残余计费项。控制面自宿主实例禁止被自动 idle-stop。

Worker 私有协议：

- `POST /worker/v1/enroll`：一次性 enrollment token 换节点短期身份；部署时预先绑定 Worker ID，不让任意节点冒充。
- `POST /worker/v1/heartbeat`：`{worker_id,boot_id,environment_fingerprint,gpus,available_slots,active_leases}`。
- `POST /worker/v1/leases/claim`：长轮询领取 `{lease_id,run_id,attempt_id,fencing_token,expires_at,task_digest,task_spec}`；无任务返回 204。
- `POST /worker/v1/leases/{id}/renew`：更新租约，同时返回 `cancel_requested`；失联超过租期停止/隔离任务，不继续无限执行。
- `POST /worker/v1/leases/{id}/events`：`{fencing_token,events:[{worker_event_id,sequence,type,payload}]}`，批量幂等上报。
- `POST /worker/v1/leases/{id}/artifacts`：申请限定路径/大小/哈希的上传凭证；大文件走对象存储或分块上传，不能塞进事件 JSON。凭证只在 Worker 与控制面间出现。
- `POST /worker/v1/leases/{id}/complete`：附 fencing_token、result manifest、artifact IDs；只接受当前有效租约和已经校验完整的产物。

任务至少包含：源 commit、模型 revision/hash、容器 digest、adapter/version、环境要求、允许修改路径、受保护 evaluator 哈希、输入/seed、计时协议、时间/内存/磁盘预算、产物清单。状态来源只认控制面，断线节点标记 lost/reconciling。旧 fencing token 的完成回报不能覆盖新任务结果。重试是新 attempt，不覆盖旧证据。

## 7. 批量迁移、策略与恢复

| 方法 | 路径（/api/v1） | 作用 |
|---|---|---|
| GET | /policies/active | 当前自动化策略和版本 |
| PUT | /policies/active | 带 expected_version 更新策略 |
| GET/POST | /batches | 创建/列出批次，创建用 `{plan_ids,policy_version,label}` |
| GET | /batches/{id} | 聚合队列、成本、成功/失败/待确认数量 |
| POST | /batches/{id}/actions | `{action:"pause|resume|cancel",expected_version}` |
| GET | /runs | 按 batch/project/status 分页 |
| GET | /runs/{id} | 当前阶段、attempt、执行节点、模型、契约与结果摘要 |
| POST | /runs/{id}/actions | `{action:"retry|cancel",expected_version}`；retry 产生新 attempt |
| GET | /runs/{id}/artifacts | 日志/源码/patch/结果清单 |
| POST | /artifacts/{id}/download-ticket | 生成短期受限下载地址 |
| GET | /operations/{id} | 异步动作结果 |

状态机：`queued → provisioning → preparing → building → smoke_testing → validating → benchmarking → completed`。分支状态 `waiting_decision / retry_wait / failed / cancelling / cancelled`。所有转换由控制面验证；UI 不靠定时器假装完成。RSI 每轮分别保存 hypothesis、patch、失败输入、独立评测与保留/回退理由。镜像和 evaluator 不允许由候选任务修改。

批次 pause 只停止新任务派发，已运行任务按策略完成；cancel 会撤销队列并向在跑租约发取消请求，节点确认后才进入 cancelled。单项目失败不阻塞其它项目。相同依赖/镜像可缓存；工作区、资源限制和结果命名空间独立。

策略示例（用户明确保存后才生效，数字是示例）：

```json
{"version":3,"mode":"bounded_autonomy","resources":{"gpu_tiers_gib":[16,32,64],"max_gpus_per_run":1,"max_concurrent_runs":2,"allow_tier_escalation":true,"max_attempts_per_run":3,"max_run_seconds":1800},"budget":{"currency":"CNY","per_run_minor":5000,"daily_minor":20000,"unknown_price":"require_decision"},"power":{"auto_start":true,"auto_stop_idle_minutes":15,"protect_control_plane":true},"publishing":{"enabled":false,"target_id":null,"auto_create_repo":false,"auto_push_branch":false,"auto_open_pr":false,"auto_merge":false,"public_visibility_requires_decision":true},"required_decisions":["host_key_changed","budget_exceeded","new_secret_scope","license_uncertain","contract_change","public_visibility_change"]}
```

策略启用后，在范围内自动选已有最小足够节点、创建/启动资源、有限重试、提升档位和回收空闲节点，不逐项弹窗。达到上限后等待确认，不能通过拆分任务绕过预算。预算由控制面原子预留，避免并发任务各自以为还有余额；结算和释放也幂等。账单延迟与实例最小计费粒度要预留余量，“预算上限”不承诺供应商绝对实时停止计费。日预算时区在策略中显式固定，默认 UTC。

## 8. 控制台消息与人工确认——必须按此契约实现

聊天消息和授权是两种对象。聊天可用于询问状态、提出新目标、讨论方案；**自由文本“好的”不能被模型解析成扣费/发布授权**。授权必须点击 Decision 卡片选项或提交结构化决策。

| 方法 | 路径（/api/v1） | 作用 |
|---|---|---|
| GET/POST | /threads | 列出/创建项目或批次会话 |
| GET/POST | /threads/{id}/messages | 分页消息/发送文本；写接口 `{client_message_id,text,attachments}` |
| GET | /decisions | `status=pending` 等过滤 |
| GET | /decisions/{id} | 精确阻塞动作、理由、影响、可选项 |
| POST | /decisions/{id}/resolve | `{option_id,expected_version,action_digest,client_message_id,comment}` |
| GET | /events?cursor=... | SSE 事件流，支持 Last-Event-ID 重连 |

Decision 示例：

```json
{"id":"decision_01","version":1,"status":"pending","run_id":"run_01","thread_id":"thread_01","reason_code":"budget_exceeded","title":"是否提升至 32 GiB 档位？","summary":"当前节点显存不足；新资源的费用超过本轮已授权上限。","action":{"kind":"resource_resize","from_tier_gib":16,"to_tier_gib":32,"quote_id":"quote_01","additional_reserved_cost":{"currency":"CNY","amount_minor":1200},"target_plan_id":"plan_v2"},"action_digest":"sha256-of-canonical-action-and-plan","options":[{"id":"approve_once","label":"仅批准本次"},{"id":"reject","label":"不升级，结束本轮"},{"id":"defer","label":"稍后处理"}],"expires_at":"2026-12-01T10:00:00Z","on_expire":"keep_blocked_no_new_charge"}
```

实际 action_digest 是 canonical JSON 的 SHA256；示例字符串不能当成有效授权。任何价格、commit、目标仓库、发布可见性或 plan 变化都必须生成新 digest，并使旧 decision 失效。批准一次只放行绑定的动作；永久放宽范围走独立策略版本更新，不把“仅批准本次”解释成以后都允许。

resolve 先原子验证 pending、未过期、版本、digest、当前用户权限，再写入审计事件和 durable outbox；执行失败不重复消费授权、不重复购买。返回 operation。重复 resolve 同幂等键返回同结果；不同旧版本返回 409。`defer` 保持 pending，不能自动到期批准。

每条 Decision 卡显示：触发原因、关联项目/任务、动作前后差异、费用/数据影响、过期时间、拒绝后的处理。决策等待期间优先释放闲置 GPU，保留控制面和检查点，避免一直烧卡；模型/编译状态不可恢复时明确重新排队。其它已授权批次继续执行。

SSE 事件格式：

```text
id: 18420
event: decision.created
data: {"event_id":"18420","schema_version":1,"occurred_at":"2026-12-01T09:30:00Z","entity_type":"decision","entity_id":"decision_01","entity_version":1,"correlation_id":"batch_01","payload":{"decision_id":"decision_01","run_id":"run_01"}}
```

事件类型至少包含 `discovery.completed, estimate.ready, instance.updated, worker.updated, run.updated, log.chunk, metric.sample, decision.created, decision.resolved, publication.updated, budget.updated`。UI 按 event_id 去重、按 entity_version 忽略旧更新；游标超过保留期时接收 `stream.reset`，重新 GET 当前快照再订阅。日志脱敏、限流、分块；只追加，不每次重绘整个详情。SSE 断开不等于任务失败。

## 9. Gitlink 仓库与发布接口

用户未来可以绑定专用账号。目前没有提供账号凭据，不能创建真实仓库。**Gitlink 创建仓库/PR 的具体上游 REST 规范尚未核实，不要假定与 GitHub/Gitea 相同，更不能从网页 200 推断 API 成功。** 定义自己的 adapter，先用 Mock；获得文档、token 和测试命名空间后再联调。

| 方法 | 路径（/api/v1） | 作用 |
|---|---|---|
| GET/POST | /publish-targets | `{connector_id,namespace,repo_prefix,visibility,branch_pattern,allowed_content}`；创建目标不自动发布 |
| POST | /publish-targets/{id}/test | 核实账号/命名空间和读写能力；如测试写入会创建资源则应走明确测试动作 |
| GET/POST | /publications | 创建 `{run_id,target_id,artifact_manifest_digest,policy_version,mode:"research_branch"}`；若需确认则返回对应 decision |
| GET | /publications/{id} | 仓库 URL、分支、commit、PR、发布阶段和错误 |
| POST | /publications/{id}/retry | 幂等恢复建仓/推送/PR，不能重复建仓 |

Adapter 能力：`whoami, check_namespace, repository_exists, create_repository, get_repository, git_push, create_pull_request`。推送使用 Git 标准协议，token/key 由 credential helper/Worker publisher 私有注入，不出现在 remote URL、CLI 参数或日志中。Worker 执行任务不应拥有发布凭据，单独 Publisher 取经过校验的产物。

默认每个上游项目一个派生仓库，复用映射 `(namespace,canonical_upstream_id)`，每次实验一个分支 `mxpilot/<source-short-sha>/<run-id>`。上游 URL、commit、许可证和归属保留；把上游代码、迁移修改、评测器身份、可重复命令和结果写清楚。成功/失败/无收益均可保存研究分支，但失败不标记优化成功。首版不自动合并主分支、不 force push、不删除仓库。用户可在策略中预授权专用命名空间内自动建私有仓库、推研究分支和开 PR，之后无需逐次询问；公开发布/新增命名空间/权重再分发另走策略或 Decision。

发布内容默认：合法可再分发的源代码差异、依赖锁定文件、迁移说明、去敏日志、基准摘要、原始结果 manifest 和 SHA256。模型权重、大数据集、密钥、个人配置不随仓库上传；大型合法产物使用对象存储的稳定 artifact ID，**不把短期签名下载 URL 提交到 Git**。发布前扫描 secrets、核实许可证、核对 artifact digest；未完成条件时返回具体 blocker，不伪造 URL。

## 10. 本地前端页面

延续 MXPilot 紫色风格，桌面左导航，主区清晰呈现“项目 → 资源 → 运行 → 结果”，不要把页面做成原始 JSON 堆。

1. **概览**：运行、排队、等待决策、预算预留/已花费、GPU 在线/空闲、最近有效结果。
2. **发现**：搜索条件、来源新鲜度、项目卡片、commit、许可证、筛选理由、适配能力，支持粘贴链接和多选。
3. **预估与计划**：16/32/64 GiB 对比、实际可见显存、预估区间和未知项、成本、推荐理由、冻结计划。
4. **算力**：SSH 接入向导、连接/主机指纹状态、provider capabilities、节点环境指纹、启动/停止/drain。
5. **批量任务**：表格/泳道、并发槽位、阶段、耗时、费用、暂停新派发/取消/重试、单项目隔离。
6. **运行详情**：日志流、diff、原始输入、正确性、按任务分组的性能、环境、artifact、RSI 轨迹和对比。
7. **消息中心**：未读计数、项目/批次会话、Decision 卡片、精确动作批准/拒绝/稍后、审计历史。
8. **发布**：Gitlink 目标、权限测试、仓库/分支/PR、发布状态、可重试断点。
9. **策略与模型/知识资产**：自动化范围、费用/卡数/重试上限、模型版本、Macawiki 版本和引用。

网络状态独立于任务状态。连接失败显示重连，远程运行不归零。未配置云 provider 时显示“仅能管理已有 SSH 主机”；没有 adapter 时提供“只读迁移分析”。不要让用户每次都手填相同模型、预算和发布目标。

## 11. Mock、旧接口兼容与验收

服务层统一 `ConsoleApi` 接口，分别实现 `MockConsoleApi`、`V1ConsoleApi`、`LegacyMxPilotAdapter`。Mock 使用真实状态机、事件顺序、幂等键和持久化演示状态；显著标记“模拟数据/模拟执行”。不能把计时器动画显示为真实迁移成功。

必须演示这些完整路径：

1. 搜索/导入 → 资源预估 → 自动选已有 16G 节点 → 两个项目批量运行 → 一个正确且加速，一个正确但无收益 → 查看与发布结果。
2. 实际显存不足 → 策略内自动升 32G；超预算则消息中心出现 Decision；批准一次后恢复；拒绝则本轮结束。
3. SSH 指纹改变 → 暂停连接并显示用户核实；不允许程序自动接受。
4. Worker 失联/重复事件/旧租约完成 → 恢复、去重、保留旧 attempt，不重复执行/扣费。
5. Gitlink 建仓成功、push 失败 → retry 复用仓库；发布引用固定 artifact digest。
6. 关闭/重开本地浏览器后，从控制面同步远程任务与消息；无 GPU 时仍能发现和排队。
7. 过期确认/冲突版本/报价改变 → 409 或新 Decision，不执行旧动作。

当前远程原型 `/data/mxpilot` 的接口**无 v1 前缀**：

- `GET /api/state`、`GET /api/health`
- `GET /api/discovery`、`POST /api/discovery/scan`、`POST /api/discovery/settings`
- `GET /api/knowledge/search?q=...`、`GET /api/knowledge/page?path=...`、`POST /api/knowledge/sync`
- `GET /api/assets`、`POST /api/assets/download`、`POST /api/assets/register`
- `POST /api/runs`、`GET /api/runs/{id}`、`GET /api/runs/{id}/export`、`GET /api/runs/{id}/artifacts`、`POST /api/runs/{id}/cancel`
- `POST /api/candidates/{id}/plan`、`/propose`、`/evaluate`、`/autoresearch`
- `GET /api/loops`、`POST /api/loops/{id}/cancel`
- `POST /api/proposals/{id}/revise`、`POST /api/proposals/{id}/retry`

旧接口只支持当前单机原型：检索筛选、完整 Macawiki、模型资产、有限 RMSNorm/RoPE、真实 Transformers Prompt Lookup 和有限 RSI。没有云开关机、远程 Worker 租约、通用任意仓库适配、批量调度、消息授权中心或 Gitlink 发布。没有统一幂等/SSE/认证协议，不能简单用路径 rewrite 伪装成 v1。Legacy adapter 需显式翻译数据，并将不支持的功能标成 unavailable；原型轮询可转换为 UI 刷新，不伪造服务端事件游标。

模型执行器保留用户指定的 `gpt-6.1`，不静默换模型。不要硬编码“当前渠道一定不可用”，以实时 capability/test 为准；之前实测曾返回 503。

完成后交付：可运行本地 UI/Bridge、Mock 模式、旧原型只读/有限操作接入模式、API client 类型、各页面截图、关键状态机测试、Windows 启动说明。接口未实现的地方列成清单。不要只交设计图片，也不要在没有资源/凭据/能力时宣称已经完成真实调度或 Gitlink 发布。
