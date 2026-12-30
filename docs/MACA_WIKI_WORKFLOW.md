# 本地 MacaWiki 与 SSH 迁移

MacaWiki 随工作台保存在本机，可以离线查看。每条经验保留观察结果、建议、适用范围和已核对摘要的证据。2026-12-02 新增 LitServe 设备枚举、Optimum Quanto 扩展加载、LightLLM 依赖复用，以及 CTranslate2、Dynamo、TEI、LMCache 和 XGrammar 的实测经验。构建或设备路径未通过的卡片保留诊断和实测边界。 [本轮试验](trials/infra-expansion-20261202/README.md) · [上轮十项回执](trials/serial-ten-20261201/README.md)

后续复评补充两条跨项目检查。Windows 上从公开 Git 提交生成归档时，先检查文件字节是否与发布清单一致。推理服务比较调度一致性时，同时保存带真值的模型质量结果和同模型功能关闭对照。 [LitServe 公开提交复跑](trials/goal-litserve-replay-20261202/README.md) · [SGLang 双模型对照](trials/goal-sglang-squad-20261202/README.md)

UCX 设备传输对照新增两项观察。端点登记的 `maca_ipc` 与实际 WRITE 路径分别核对，双进程的正常和破坏数据用例保存原始日志。NIXL 使用新协议时两方向数据一致，但日志确认负载走 TCP 回环。 [NIXL 实卡回执](trials/goal-nixl-registration-20261203/README.md)

## 准备下一次任务

1. 在「预估与计划」保存并固定源提交与验收标准。
2. 点击「准备 SSH 任务」，填入实测设备、MACA 版本、框架版本和项目类型。已知有 KV 缓存续解码时可加 `kv-cache` 标签。
3. 工作台按版本、设备、项目类型、标签和仓库范围挑选最多三条经验，并把经验 ID、验收标准和回收格式写入下载的提示文件。上传到任务目录后，现有 SSH 启动命令可把它交给远端 Codex 的标准输入。

在已有 CLI 流程中也可以用以下命令生成相同的提示。JSON 使用 UTF-8。将预先导出的冻结计划和经实际探测的环境交给脚本。调用方可以加 `--json` 保留结构化匹配记录。

```powershell
node scripts/prepare-maca-task.mjs frozen-plan.json target-environment.json
```

环境示例

```json
{
  "family": "inference-engine",
  "device": "MetaX C500",
  "maca_version": "3.3.0.15",
  "framework_version": "2.8.0+metax3.3.0.2",
  "signals": ["kv-cache"]
}
```

项目类型支持 `inference-engine`、`inference-service`、`agent` 和 `harness`。跨项目复用时，经验只提供诊断线索，项目自己的独立评测和原始容差继续用于验收。经人工整理为可跨框架使用的验收方法仍要求匹配设备、MACA 版本、任务类型和标签。llama.cpp 接续采用了 NanoChat 的缓存边界对照方法，用相同请求核对冷跑和复用前缀缓存的生成结果。

## 任务完成后的沉淀

SSH 批次逐项生成 RSI 复盘。验收通过后，Bridge 把本次使用的经验 ID、评测摘要和经验条目写入 `maca-rsi.json`，随 `maca-experience.json` 一并进入内容审核。配方已有与实测环境一致的经验时予以保留。缺少新踩坑记录时，复盘从实测提取原项目回归基线，供版本升级时复跑。验收失败时，工作台保留任务 ID、失败阶段和错误码，供排查。通过内容审核且证据一致的条目会在下一项派发前参与匹配。

生成的任务提示要求远端 Agent 在验收通过后把可复用的踩坑经验写成 `maca-experience.json`。将它以 `report` 类型与 `evaluation.json`（`correctness_report`）一同交给现有产物导入及审核流程。发布清单的 `evidence` 需声明真实 SSH 执行与验收结果，例如 `{"execution":"direct_ssh","status":"measured","outcome":"passed"}`。两种评测写法均支持。

- 根字段 `device`、`visible_vram_bytes`、`maca_version`、`framework`，加 `cases_passed` 和等量的 `cases`，或者 `passed:true` 与全部通过的 `checks`。若旧评测缺少根级 MACA 版本，可在已审核清单的 `evidence.maca_version` 提供。
- HTTP 服务评测可以在 `checks.health.gpu` 下记录 `name`、`visible_memory_bytes`、`maca`、`torch_version`，并使用 `passed:true` 和逐项通过的 `checks`。

经验报告包含 `schema_version:1`、`maca_version`、`device`、可选 `framework_version` 和 1–6 个 `cards`。每张卡包含 `key`、`title`、`observation`、`suggestion`、`limit`、`families`、`signals`、`scope`。卡片正文用简短纯文本。标签用小写字母、数字、下划线、点或连字符。空标签适合项目前置检查，其余标签仅在命中时匹配。仓库特定问题选 `project`，可在相同环境下复用的检查方法选 `matching_environment`。

已有内容审核通过后，本地 MacaWiki 在下次读取时自动收录。它会重新校验清单和文件摘要、GPU 评测通过状态和环境一致性。入库使用已保存的审核结果，Gitlink 推送可以独立进行。审核尚未完成、评测失败、环境不匹配或摘要有变化的条目不会参与任务准备。

工作台入口在「策略与资产 → 本地 MacaWiki」。CLI 和工作台读取同一份本地索引。[SSH 批次](SSH_BATCH_WORKFLOW.md)验收后会自动取回经验报告和评测结果。符合收录条件的经验会参与下一次派发前的匹配。
