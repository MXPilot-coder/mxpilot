# 事件、状态与审批协议

版本：`0.1-draft`。这是控制面、远程 Runner 与前端之间建议采用的内部协议；传输地址、认证与平台适配尚未接入，**不代表模力方舟已有对应端点**。

## 1. 角色与持久化

Agent 负责提议动作、产出代码与证据；Runner 负责启动 CLI、独占写入、事件 envelope、命令执行、权限闸门与资源记账；控制面负责持久化、调度、状态流转、审批、预算和回收。前端展示状态与提交决策，不持有平台密钥，也不是调度真相源。

Agent/CLI 的 stdout 原样存为日志。CLI 原生 JSON 输出经过对应版本的适配器归一化，不能假设 Codex 和 Claude Code 的原生事件格式相同。只有通过校验并入库的规范事件才改变任务状态。状态变更与事件写入应使用同一事务或可靠 outbox。

## 2. 公共 envelope

以下是控制面接受并入库后的规范事件；每个 JSONL 行是一条完整事件。控制面在同一事务中分配 attempt 内从 1 开始递增的最终 `seq`，作为所有 producer 的统一顺序。Runner 的持久 outbox 先写 `event_id` 和本地递增 `producer_seq`，发送前不分配最终 `seq`；进程重启不能重置本地顺序。`run_id` 标识单次 Codex / Claude / Runner 进程执行；控制面生成的事件可为 `null`。

```json
{
  "schema_version": "0.1",
  "event_id": "evt-demo-0042",
  "task_id": "task-demo-001",
  "attempt_id": "attempt-demo-01",
  "run_id": "run-codex-demo-01",
  "seq": 42,
  "producer_seq": 35,
  "timestamp": "2026-11-16T12:04:00Z",
  "producer": "runner",
  "type": "progress.updated",
  "payload": {
    "stage": "migrating",
    "completed_steps": 3,
    "total_steps": 7,
    "message": "已迁移运行时调用，正在构建"
  }
}
```

控制面验证 `schema_version`、认证身份、task/attempt 归属与活动租约；不允许事件 payload 改写自身归属或提高授权。使用 UTC ISO 8601，前端按用户时区显示。

## 3. 关键事件

| type | payload 必需信息 | 语义 |
| --- | --- | --- |
| `task.state_changed` | `from`, `to`, `reason`, `resume_state`（等待时） | 仅控制面/Runner 授权组件生成；不能由模型直接宣布成功 |
| `runner.heartbeat` | `lease_id`, `fencing_token`, `process_alive`, `resource_ids`, `last_progress_at` | 存活与工作进度分开；连续心跳不代表没有卡死 |
| `progress.updated` | `stage`, `message`, 可选完成步数 | 只描述进度，不代替状态或验收 |
| `log.chunk` | `stream`, `artifact_id`, `offset`, `length` | 大日志通过产物分块引用，敏感信息脱敏 |
| `resource.updated` | `resource_id`, `provider_state`, `billable_state`, `operation_id` | 分配/释放与计费停止分别确认 |
| `cost.updated` | `currency`, `actual_to_date`, `estimate_remaining`, `source`, `as_of` | 估算和账单实数不能混为一谈 |
| `checkpoint.created` | `artifact_id`, `commit`, `stage`, `next_step`, `completed_operation_ids` | 断点须已持久化且可取回 |
| `artifact.created` | `artifact_id`, `kind`, `uri`, `sha256`, `size_bytes`, `provenance` | 使用受控存储路径，不接受任意内网抓取 URL |
| `error.reported` | `code`, `category`, `message`, `retryable`, `evidence_artifact_ids`, `recovery_attempts` | 可恢复错误不直接变成人工确认 |
| `approval.requested` | 见审批请求 | 暂停受限动作 |
| `approval.resolved` | 见审批决定 | 控制面验证后的结果 |
| `result.submitted` | `result_artifact_id`, `summary`, `outcome`, `acceptance` | Runner 独立复核必选验收后决定任务终态 |

`provenance` 至少记录代码 commit、目标硬件/SDK、产生时间、执行命令、对应 run、是否目标实测。artifact uri 是内部引用或鉴权下载地址，不把本地临时路径当作交付。

## 4. 状态机

```text
queued → provisioning → analyzing → migrating → validating → packaging → succeeded
              │             │           │           │            │
              └─────────────┴───────────┴───────────┴────────────┤
                                                                  ↓
                                                      waiting_approval
                                                        │ approved
                                                        └→ resume_state

非终态 → failed / cancelled
可重试失败的 attempt → 新 attempt: queued（任务显示 retrying）
```

- `succeeded`、`failed`、`cancelled` 是 attempt 终态，禁止迟到事件将其恢复。
- task 的 `retrying` 是控制面聚合状态；旧 attempt 保持 `failed`，新 attempt 有新 ID。前端保存历史，不把旧 attempt 事件混进当前状态。
- `waiting_approval` 保存 `resume_state` 与 `decision_id`；批准后仅恢复被批准的动作。拒绝/超时后，默认转 `failed` 并使用明确原因；若有替代路线，由控制面验证新计划后创建新 attempt，不能自动执行被拒绝动作。
- 用户取消应先标记 `cancel_requested`，Runner 停止进程并回收资源后进 `cancelled`；若 Runner 失联，保持回收中并由控制面 watchdog 处理，不把“点击取消”等价于停止计费。
- 成功要求任务指定的必选验收全通过、产物存在且校验可取回。非必选性能缺失可以完成，但 UI 必须显示“性能未测”。
- `packaging` 中持久化结果后，释放计算资源。任务终态与资源清理状态分开跟踪；产物成功但释放失败应显示清理告警并继续回收重试。

## 5. 传输、重放与幂等

建议 Runner 通过鉴权 HTTPS 上报 JSON 事件或批次，控制面通过 SSE 向前端推送。具体方法和路径由接口文档确定，不在此假定供应商提供 SSE。

1. 采用 **at-least-once** 投递。控制面按 `event_id` 去重，并校验 `(attempt_id, seq)` 唯一；同一 producer 的 `(attempt_id, producer, producer_seq)` 也应唯一。完全相同输入事件重放返回原始 ACK 与已分配的 `seq`，冲突内容拒绝并告警。最终 `seq` 只在控制面分配，避免控制面审批事件与 Runner 事件抢号。
2. 事件必须先写 Runner 本地持久 outbox，再发送；收到 ACK 后可清理。失联期间不可无限占用磁盘，设置容量上限并在达到上限时安全停止可恢复工作。
3. Runner 入站批次按 `producer_seq` 顺序接收，缺口先缓冲/要求补传；控制面最终状态应用按 `seq` 顺序。前端发现缺口时先缓冲并拉取重放，不能因为 `timestamp` 接近就跳过事件。已经封存的旧 attempt 可以补收日志，但不能更新当前任务状态。迟到事件不能绕过状态机或已生效的取消/审批决定。
4. SSE 的 `id` 使用控制面全局 stream cursor，和 attempt `seq` 区分。前端重连用 `Last-Event-ID`；过期 cursor 返回需重新读取快照的信号。快照携带一致性 cursor，避免快照与订阅之间漏消息。
5. 创建任务/资源、取消、批准、上传完成都带稳定 idempotency key。同一 key 携带不同请求体必须冲突；不能把 HTTP 重试当作授权执行第二次。
6. 外部资源创建超时后按 operation id / 标签查询是否已创建，确认结果再重试。无法确认时阻止继续扩容，交由恢复流程处理。

## 6. 审批请求和决定

审批请求 payload 示例：

```json
{
  "decision_id": "decision-demo-01",
  "reason_code": "budget_increase",
  "action": {
    "kind": "increase_budget",
    "parameters": {"currency": "CNY", "current_limit": 100, "requested_limit": 130},
    "digest": "sha256:REPLACE_WITH_CANONICAL_ACTION_HASH"
  },
  "reason": "目标依赖构建超出原预计时长，需增加预算完成正确性测试",
  "alternatives": ["保持预算，交付当前补丁与未完成测试清单"],
  "estimated_additional_cost": 30,
  "expires_at": "2026-11-16T13:00:00Z",
  "resume_state": "validating"
}
```

控制面必须生成并验证 action digest，不能只相信 Agent 提供的哈希。摘要绑定 task、attempt、精确动作参数、授权范围与有效期。前端显示具体差异、费用和影响，再提交决定。

审批决定 payload 示例：

```json
{
  "decision_id": "decision-demo-01",
  "status": "approved",
  "action_digest": "sha256:REPLACE_WITH_CANONICAL_ACTION_HASH",
  "actor_id": "authenticated-user-id",
  "decided_at": "2026-11-16T12:20:00Z",
  "expires_at": "2026-11-16T13:00:00Z",
  "comment": "允许本任务总预算增加至 130 元"
}
```

`status` 是 `approved | rejected | expired`。控制面验证用户权限、CSRF/认证、请求仍 pending、task/attempt 未过期、digest 未变化；并发决定采用 compare-and-set，只接受一次。撤销/取消后旧批准不可再使用。Runner 在执行受限动作的最后边界重新校验授权、租约、当前预算，并记录消费记录，不能靠 Prompt 自我约束。

## 7. 租约、预算与回收

- Runner 每 15 秒续租，90 秒 TTL；60 秒心跳缺失标记 suspect 并停止新派发。阈值为初始建议，须按网络情况配置。
- TTL 到期后控制面撤销旧 writer 权限，确认旧进程停止或资源隔离后才启动新 writer；fencing token 防止旧 Runner 恢复后继续提交外部操作。
- 预算由服务端在资源申请前、长命令期间和阶段切换时检查，预留关停/存储/计费延迟余量。达到硬上限先停止新增支出并保存可恢复结果；不得依靠模型主动遵守。
- GPU 仅在目标构建/测试需要时申请，实际是否可按阶段分配依平台能力决定。审批等待/闲置达到策略阈值后释放可释放资源，恢复时重建环境并验证 checkpoint。
- 控制面定期按任务标签对账：发现无活动租约的资源，先核实归属，再清理；只有平台确认释放与计费停止后标记清理完成。实例停止可能仍计存储费，需要单独记录。
- 任何终态、失联、租约过期或进程崩溃，都有独立于 Agent 的回收路径。
