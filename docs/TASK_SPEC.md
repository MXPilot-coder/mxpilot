# 任务输入模板

版本：`0.1-draft`。以下为工作台建议使用的内部任务契约，**不是模力方舟现有接口**。控制面创建并校验 `task.json`；Runner 在启动前解析限制。模板中的占位值必须替换，不能直接提交执行。

## 1. 建议目录

```text
/work/tasks/{task_id}/{attempt_id}/
  task.json
  REMOTE_AGENT.md
  checkpoint.json
  workspace/
  outbox/events.jsonl
  artifacts/
    patch.diff
    environment.json
    correctness.json
    benchmark.json
    result.json
    report.md
```

每个任务有隔离 workspace 和资源归属标签；跨任务共享只读镜像/缓存需要单独定义。每次重试用新 `attempt_id`，可复用已验证的 checkpoint，但不能复用已经过期的 writer 租约。

## 2. task.json 示例

JSON 中的版本与硬件值是示例占位，均须替换为环境探测或接口返回的实际值。金额表示预算约束，不表示平台当前报价。

```json
{
  "schema_version": "0.1",
  "task_id": "task-demo-001",
  "attempt_id": "attempt-demo-01",
  "created_at": "2026-11-16T12:00:00Z",
  "repository": {
    "url": "https://github.com/OWNER/REPO.git",
    "commit": "REPLACE_WITH_FULL_COMMIT_HASH",
    "subdirectory": ".",
    "license_review": "required_before_redistribution"
  },
  "objective": "将指定 CUDA 算子迁移到目标 MACA 环境，并通过既定正确性测试",
  "scope": {
    "include_paths": ["src/operators", "tests"],
    "exclude_paths": ["third_party"],
    "preserve_cuda_backend": true,
    "allow_test_threshold_changes": false
  },
  "agent": {
    "primary": "codex",
    "reviewer": "claude_code",
    "writer_policy": "single_writer",
    "credential_ref": "secret-reference-only"
  },
  "target": {
    "provider": "moli-ark-adapter-pending",
    "resource_profile_ref": "REPLACE_WITH_APPROVED_PROFILE",
    "gpu_count": 1,
    "image_digest": "REPLACE_WITH_IMMUTABLE_IMAGE_DIGEST",
    "maca_sdk_version": "REPLACE_WITH_ACTUAL_VERSION",
    "required_capabilities": ["target_gpu_execution"]
  },
  "baseline": {
    "mode": "provided_artifacts",
    "artifact_ids": [],
    "status": "unavailable"
  },
  "validation": {
    "build_command": ["bash", "scripts/build_maca.sh"],
    "test_command": ["bash", "scripts/test_maca.sh"],
    "benchmark_command": ["bash", "scripts/benchmark_maca.sh"],
    "command_timeout_seconds": 1800,
    "required": ["build", "target_correctness"],
    "correctness": {"reference": "repository_tests", "absolute_tolerance": 0.00001, "relative_tolerance": 0.0001},
    "performance": {"required": false, "warmup": 10, "repetitions": 50, "statistic": "median", "synchronize_device": true}
  },
  "limits": {
    "currency": "CNY",
    "max_total_cost": 100,
    "max_wall_time_seconds": 7200,
    "max_gpu_seconds": 3600,
    "max_attempts": 3,
    "max_repair_iterations": 5,
    "max_concurrent_resources": 1,
    "cost_unknown_policy": "do_not_provision"
  },
  "permissions": {
    "workspace_write": true,
    "dependency_policy_ref": "approved-image-and-pinned-sources-v1",
    "resource_provisioning": "within_limits_and_approved_profile",
    "external_publish": false,
    "persistent_data_delete": false,
    "approval_required_for": ["budget_increase", "scope_change", "acceptance_change", "external_publish", "unapproved_dependency_source"]
  },
  "runner": {
    "heartbeat_scope": "remote_task",
    "inspection_interval_seconds": 900,
    "heartbeat_interval_seconds": 15,
    "heartbeat_stale_after_seconds": 60,
    "lease_ttl_seconds": 90,
    "approval_idle_release_seconds": 120,
    "approval_timeout_seconds": 3600,
    "artifacts_prefix": "tasks/task-demo-001/attempt-demo-01/",
    "resume_checkpoint_artifact_id": null
  },
  "deliverables": ["patch.diff", "environment.json", "correctness.json", "benchmark.json", "result.json", "report.md"]
}
```

`credential_ref` 由服务端解析，不发送密钥给浏览器。CLI 登录方式、版本、可用模型和计费方式需在目标环境实测；这里不假设 Codex 与 Claude Code 支持相同参数或相同结构化输出模式。

`runner` 的心跳字段属于内部草案，需由远端 Runner 显式实现；它们不创建本地 Codex automation，也不表示服务已部署。`heartbeat_scope: remote_task` 表示接受任务并核实有效租约后启用，任务最终完成、失败或取消并交付最终状态后停止。等待决定/暂停时保存检查点、停止模型调用，最多保留低成本等待状态报告，不以超时重启绕过确认。`inspection_interval_seconds: 900` 是远端监督检查周期，不能替代短心跳与 writer 续租；详细生命周期见 `CODEX_HEARTBEAT.md`。

## 3. 提交前必须校验

- 仓库 URL 与固定 commit 可访问；不执行浮动 `HEAD`。许可证允许本次使用，重新分发补丁/二进制前进行必要审核。
- 构建与测试命令可重现，禁止直接执行搜索结果附带的任意 shell 文本；命令在隔离环境执行，由任务模板和 Runner 授权约束。
- `validation.required` 明确“完成”的定义；性能是否必选、误差阈值和基线缺失处理不得由 Agent 临时降低。
- 目标硬件、镜像、SDK 和库版本在白名单内。目标型号未知时只能分析，不能宣称兼容。
- 预算计算包含资源启动、空闲、GPU、CPU、存储、流量以及 Agent 模型调用费用中可计量的部分；不能把 GPU 预算当作总预算。若供应商报价或计费停止条件未知，先做只读探测，不申请计费资源。
- `max_attempts`、资源并发、总费用、总时长是跨 attempt 的上限，重试不能清零。批次另有全局并发、费用配额与项目去重键。
- 构建用 CPU、目标测试再申请 GPU；是否能创建无卡实例/独立 CPU Runner 取决于平台实际能力，不在协议中假设。

## 4. 可读的任务说明模板

```markdown
# 迁移任务：{task_id}

- 输入：{repo_url}@{fixed_commit}
- 范围：{include_paths}；保留 CUDA 后端：{yes/no}
- 目标：{GPU 型号} / {MACA SDK 版本} / {镜像 digest}
- 验收：{构建、目标正确性、性能门槛，以及必选/可选}
- 预算：{币种/总费用}，{总时长}，{最大 attempts}，{最大并发资源}
- 自动授权：{具体动作}
- 需确认：{具体动作与阈值}
- 输出：patch、环境、正确性证据、性能证据、限制、下一步

遵循 REMOTE_AGENT.md。按 EVENT_PROTOCOL.md 返回事件。
优先自行恢复已授权范围内的问题，不能满足验收时如实报告。
```

## 5. 批量发现与派发边界

热门项目检索结果只是候选项。保存 GitHub 查询、抓取时间、stars/增量来源、活跃时间、CUDA 证据、许可证、构建难度、目标 SDK 支持风险与排序理由。Stars 只能作为热度信号，不表示容易迁移。

默认先做只读兼容性扫描，再按策略入队；批量自动入队需要预先配置仓库白名单、许可证策略、每项目预算和批次预算。任务去重键建议由 repo URL、固定 commit、目标环境 digest、迁移范围及验收配置哈希组成。新 commit、新目标版本或新验收规则应生成新任务，不能复用旧成功结论。
