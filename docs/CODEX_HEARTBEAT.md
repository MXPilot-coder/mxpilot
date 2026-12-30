# 远程开发任务心跳与失联恢复

版本：`agent-watchdog-1`，2026-11-18 更新运行范围。

按用户最新要求，心跳仅用于远程算力上的开发任务。本地 `MXPilot Codex 心跳巡检`（自动化 ID `mxpilot-codex`）已停用，状态为 `PAUSED`；不在本机安排聊天巡检、计划任务或心跳服务。本地控制台按用户打开时读取远端状态，不承担定时保活。

目标设计是在远端任务执行期间，每 15 分钟由远端监督器检查任务是否仍可推进、何处卡住、是否存在可验证的检查点。它不能保证模型请求一定返回，也不能单靠“进程存在”认定任务正常。目前仅有纯判定/检查点内核，真实远端监督器、可信观测和自动恢复尚未部署，不能据此宣称远端已受到心跳保护。

| 层次 | 周期/条件 | 作用 | 当前边界 |
| --- | --- | --- | --- |
| 本地聊天 heartbeat | 已停用 | 不参与远端任务保活或恢复 | `mxpilot-codex` 为 `PAUSED`，不得自动重新启用 |
| 远端任务监督 | 活动任务期间每 15 分钟 | 检查宿主观测、实际进度和检查点，必要时生成恢复提议 | 目标设计，真实远端监督器尚未部署 |
| 远端 Runner/Worker 心跳 | 活动任务期间按既有契约，内部示例为 15 秒，60 秒过期 | 报告 Runner 存活、boot ID、当前租约和可见资源 | 当前 Legacy 服务没有实现目标 Worker 租约协议 |
| Writer 续租 | 示例 TTL 90 秒，须到期前续租 | 保证一个任务只有一个有权写入的执行器 | 不能用 15 分钟巡检替代续租；过期必须停止写入 |
| 远端独立 OS supervisor | 任务执行器退出即检测，定期核对 lease/检查点 | Codex/Runner 退出后仍有独立进程可检测和提议恢复 | 远端 systemd 或同等 supervisor 尚未部署；本地不安装 |

远端任务监督应独立于本地 Codex app、浏览器和 SSH 会话，关闭本地窗口不应终止远端开发监督。后续远端独立服务读取受限状态并调用固定 Runner 接口，不能把日志文本当 shell 执行；单纯向模型发送“继续”也不构成可靠监督。

## 按任务启停

1. 远端 Runner 接受已授权任务、核实冻结输入与有效 writer lease 后，先保存初始检查点，再为该 `task_id/attempt_id` 启用心跳和 900 秒监督检查；没有活动任务时不进行开发心跳或模型轮询。
2. 构建、测试和模型工具调用期间，由宿主收集进程、工具超时和已完成步骤证据。短心跳与租约续期独立运行，不能等待下一次 15 分钟检查。
3. 等待用户决定或暂停时，保存检查点，停止受限动作与模型调用，并按任务策略释放 GPU。暂停开发监督；若保留等待接收器，只上报低成本 `blocked` 状态，不把等待当卡死，也不通过重启绕过决定。仍持有 writer 权限时必须正常续租，否则停止写入。
4. 任务完成、最终失败或取消时，先停止子进程、持久化最终检查点和结果、交付事件与产物，再归还租约并停止该任务的心跳/检查。无新授权任务不再唤起 Codex 或 Claude Code。
5. 失联或停滞时先核实旧 writer、检查点、预算和环境，满足下文门禁才可提议新 attempt 恢复。监督器自身重启后必须协调现存任务和租约，不能盲目重复启动开发进程。

上述生命周期是待接入远端 Runner 的要求，不表示现有 SSH 试跑已具备自动启停或故障恢复能力。

## 本轮已实现的内核

`backend/agent-watchdog.mjs` 提供纯健康判定、恢复条件判定和原子检查点存储。不包含定时器、模型调用、SSH、进程启动/结束或云资源操作，不伪造已有远端监控数据。Local Bridge 接入读取状态后才能报告具体执行器的真实健康。

### 健康判定

```js
assessAgentHealth(snapshot, { now, policy })
```

`snapshot` 由可信宿主/控制面提供，字段为 `execution_state`、`process_alive`、`last_heartbeat_at`、`last_progress_at` 和可选 `progress_deadline_at`。时间使用 UTC RFC3339，`now` 也可传 epoch 毫秒以做确定性测试。不能直接采信模型自述的“我还活着”。

执行状态采用明确白名单：运行态为 `running/provisioning/preparing/building/smoke_testing/validating/benchmarking`；等待态为 `waiting_decision/waiting_approval/paused/queued/retry_wait/cancelling`；结束态为 `completed/failed/cancelled/idle`。旧版 `waiting_approval` 显式视为等待确认。缺失或其他未知值一律返回 `unknown/EXECUTION_STATE_UNRECOGNIZED`，即使 PID、心跳和进度均新鲜也不能判为健康或产生自动恢复提议。

返回 `status`、`process_alive`、心跳/进度年龄、`checked_at`、`next_inspection_at`、`reason_codes` 和 `recommended_action`：

| 状态 | 判定 | 后续处理 |
| --- | --- | --- |
| `healthy` | 心跳和真实进度均新鲜；或处于宿主核实的有期限长操作 | 继续观察，保留检查点 |
| `blocked` | 控制面明确为等待 Decision 或已暂停 | 保留检查点，等待已有确认流程，不重启绕过 |
| `stalled` | 进程存活，但超过进度阈值且没有有效长操作期限 | 核查工具超时、阻塞 I/O 与最后完成步骤，再提议恢复 |
| `lost` | 宿主观测进程已退出，或短心跳过期 | 停止新派发；核对旧 writer 是否已停写和 lease 是否撤销 |
| `unknown` | 无心跳、无进度、无进程观测或时钟异常 | 补充观测，不判健康、不自动重启 |
| `terminal` | 完成、失败、取消或无执行任务 | 无需重启；失败重试由正常任务流程决定 |

默认巡检间隔 `900` 秒、短心跳过期 `60` 秒、进度停滞 `1800` 秒、允许时钟偏差 `30` 秒。外部巡检若每 15 分钟运行，发现短心跳过期的最坏延迟仍可接近 15 分钟；需要秒级故障处理时必须有独立持续运行的 Worker supervisor。

`progress_deadline_at` 只能来自冻结任务中的具体工具/构建超时，不允许 Agent 为掩盖停滞自行顺延。stdout 噪声、重复心跳和自述不属于真实进度；宿主应在已完成步骤、已核实产物或受控阶段切换时更新 `last_progress_at`。长操作超过期限仍必须判定停滞。

### 原子检查点

```js
const store = new CheckpointStore({
  directory: '/absolute/runner-state', taskId: 'task-1', attemptId: 'attempt-1'
});
await store.write(checkpoint);
const verified = await store.read(); // null 或 { checkpoint, sha256, verified: true }
```

远端 `directory` 使用受信任宿主的绝对路径，例如 `/data/mxpilot/runner-state`；本地测试目录不参与运行保活。每个 task/attempt 独立目录，只接受安全路径 ID。检查点固定任务摘要、源 commit、镜像 digest、环境指纹、策略版本、阶段、进度 ID、完成步骤 ID 和已持久化 artifact ID；不保存完整日志、任意命令、凭据或对话。

修订必须连续递增，同一修订与相同内容可幂等重放。不同内容不能覆盖旧修订。存储先创建不可变 `checkpoint-N.json` 并 flush，再将带 SHA256 的小指针临时文件原子 rename 到 `latest.json`；读取时校验实际 bytes 和身份。进程若在发布指针前退出，遗留文件只有在字节完全一致时才可继续发布。

`.writer.lock` 使用独占创建，竞争写入失败。崩溃后遗留锁必须由宿主确认没有旧 writer 后处理，不能依据锁文件年龄自动删除。此锁仅保护检查点写入，不代替跨机器 workspace lease。文件校验和证明内容完整性，不证明来源身份；调用方负责目录访问控制和保存到受信任宿主路径。该实现保障普通进程中断时的原子可见性，不声明突然断电、存储设备故障或恶意管理员下的持久性保证。

检查点应在任务接收后、每个已核实阶段完成、进入等待状态前、可恢复工具退出后和正常结束前保存。不能只等到 15 分钟巡检才保存，否则会扩大崩溃时丢失的工作量。

### 恢复门禁

```js
assessRecovery({ health, checkpoint, task, authorization, lease, writer, retry }, { now, policy })
```

返回 `not_required`、`needs_decision` 或 `resume_eligible`，以及 `reason_codes`、稳定 `recovery_key` 和恒为 `false` 的 `execute`。`resume_eligible` 是可提交给可信协调器的恢复提议，不会启动 Codex，也不是发布或费用授权。

只有下列事实全部明确时才允许生成恢复提议：

1. 最近 15 分钟内的宿主观测为 `lost/stalled`，控制面标记新任务 `recovery_pending:true`。
2. 检查点通过实际字节 SHA256/字段校验，且不是等待 Decision/暂停状态。
3. 任务、源 commit、镜像 digest、环境指纹、policy/strategy 版本与检查点一致。
4. 控制面创建新 attempt，`previous_attempt_id` 指向检查点所属旧 attempt，保留旧 attempt 历史。
5. `authorization` 明确允许执行和恢复，绑定相同 task digest/policy，未过期，剩余预算为已知正值。
6. 宿主确认旧 writer 已停写，而非只读不到它的 PID；新 active lease 绑定新 attempt，fencing token 严格增加，未请求取消，有足够有效期。
7. 跨 attempt 的 `attempts_used < task.max_attempts`，`restarts_used < max_restarts`；默认最多两次恢复提议，最多可配置五次，不能重置累计预算或重试计数。`retry.not_before` 未到时继续等待。

未知权限、无法隔离的旧 writer、镜像漂移、检查点损坏、预算未知、取消中或重试耗尽均返回 `needs_decision`。同一恢复输入得到相同 `recovery_key`；协调器必须持久去重并原子获取新 writer lease，再由固定 Runner 启动。仅靠本纯函数不能阻止调用方重复启动进程。

## 必要测试与落地顺序

`tests/agent-watchdog.test.js` 覆盖短心跳与 15 分钟巡检区分、活进程无进度、等待确认、有界长操作、时钟异常、恢复授权/预算/fencing/新 attempt、幂等键、检查点覆盖冲突、损坏、锁竞争和中断后遗留文件。

后续在真实 Runner 上依次接入真实观测、原子检查点、lease/fencing 和独立系统监督；分别注入 Agent 退出、网络失联、工具不返回、主机重启和检查点损坏，确认不会产生两个 writer。完成这些真实故障测试前，不应宣称已实现自动恢复闭环。
