# MXPilot 评测回执

复制 [assessment.example.json](assessment.example.json) 到评测目录的 `assessment.json`，与该项目的 `test-suite.json` 放在一起。替换模板的项目身份、固定提交、评测及基线命令、环境、价值证据和用例条件。填写 `plan.fixture.sha256`，把该清单绑定到计划。两份文件使用相同的上游 URL、提交和用例 ID。模型等大文件的版本和各文件摘要记录在测试清单中。计划只列经复核认可的代表性场景和阈值。

```powershell
Get-FileHash .\test-suite.json -Algorithm SHA256
node scripts/validate-migration-assessment.mjs <assessment.json>
```

开工前校验并保存 `plan_sha256`。它是 UTF-8 编码的 `JSON.stringify(plan)` 的 SHA-256，受字段排列影响。保持原计划对象的字段顺序。独立验收后填 `result`，至少包含以下字段。

| 字段 | 内容 |
| --- | --- |
| `plan_sha256` | 冻结时保存的计划摘要 |
| `execution`、`identity` | `direct_ssh`，以及真实任务 ID 或独立运行回执标识 |
| `value` | 复核后的五维评分与证据，结构与计划一致 |
| `raw` | MACA 原始结果，引用为 `{ "path": "...", "sha256": "..." }` |
| `cases` | 对每个计划内用例提供 `id`、`status`（`passed`、`failed`、`not_run`）和 `record`（原始记录定位或未测原因） |
| `baselines` | `B1` 到 `B4`。每个对象含 `status`。实测用 `{ "status": "measured", "evidence": { "path": "...", "sha256": "..." } }`。缺测或不适用时用 `reason` 记录原因 |
| `independent_receipt` | 独立复跑回执引用，绑定执行 ID、补丁摘要、环境及结果 |
| `delivery` | 交付清单引用，包含源码/补丁、评测脚本、双语说明、结果和各文件摘要 |
| `comparison` | 对照报告引用，包含适用范围、质量、性能与稳定性，记录重复测量和未覆盖场景 |

所有文件引用都相对于 `assessment.json` 所在目录，摘要用小写十六进制。没有独立复跑、交付或完整对照时，相关字段可留空。结构校验输出计划摘要、必测用例统计、价值门槛、`candidate_evidence_level` 和 `migration_count_candidate`。其中 `verification_status` 为 `independent_review_required`。更新后的候选字段替换旧版 `evidence_level` 和 `migration_count_eligible`。评审应对照原始记录和使用场景核实断言、文件清单、独立性及基线公平性。计数还须核实上游去重和发布回读。

本机对全部已实测发布项目的首次复核和真机计时见 [现有成果审计](../trials/unified-evaluation-20261201/README.md)。
