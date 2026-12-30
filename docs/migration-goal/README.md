# MXPilot 50 项公开迁移目标

累计 50 个规范化上游项目，按统一评测 v1 核验 MACA 缺口、实质迁移增量、总分至少 60（含 60）且每维至少 2 分、E2 或 E3 独立实卡验收、许可证和可复跑交付。通过后设置公开 Gitlink 默认分支并回读源码、双语 README、双语评测、脚本和原始结果。一个项目更新、重复试验、换模型或在厂商 fork 重发均沿用原上游计数。 [统一评测 v1](../MIGRATION_EVALUATION_STANDARD.md)

## 项目筛选

百项目池按规范化上游去重，使用最近一次登记的价值分，**60 分及以上入池**，缺评分的项目待复评。目前为 **10/100**，其中 **2 项通过统一 v1**。新选题也以 60 分启动低成本预检，初估与复评分别登记。通过 v1 的公开迁移计入本阶段 50 项验收目标。 [选题初筛](selection-20261203.md) · [Issue #95 历史汇报](issue-95-update-20261203.md)

筛选在开发前和验收后各做一次。立项写明使用者、最小可用场景、版本与许可证、已存在的厂商方案、可复现缺口和预计代码改动。验收后用实际证据重算五维价值，并由未参与该轮修改的评审者核证计划、负例、对照、原始回执和交付。允许小项目用一条真实工作负载验收，性能声明需要对应的性能对照。每轮把可复用经验、失败条件和实测范围写回 MacaWiki。

当前正式资格 **2/50**，已有 23 个独立上游的公开实卡成果。其余范围含优先复评 6 项、技术跟进、暂缓与现范围排除。排除项保留其公开、可复跑的历史记录，范围发生实质变化后可按 v1 再立项。 [当前筛选决定](project-review.json)

FAISS 以 **71.25 分、E2** 通过独立评审和干净重建复验。513 条 Pendigits 查询覆盖 18 个设备配置，验证 203,148 个排名位置。原生选择与扫描内核可由 trace 核对，数值正确的 CPU 对照仍被设备执行门槛拒绝。公开默认分支提交 `9fc19fb3954b75489b11eb382f2c235c283f7f4b` 已匿名回读 110 个文件。4 次 Codex 评审及设计调用合计 140,828 输入（含 88,064 缓存输入）和 9,854 输出 token，包括首次沙箱访问受阻的评审。本地开发用量仍为未知。 [FAISS 公开交付](https://www.gitlink.org.cn/MXPilot/maca-faiss-fcf34f80) · [评测仓库](https://www.gitlink.org.cn/MXPilot/mxpilot-migration-evaluation) · [发布回执](../trials/goal-faiss-preflight-20261203/release/publication.json)

新选题 NIXL、NVBench 和 GGNN 达到 60 分初筛线。NIXL 双进程设备内存传输通过字节校验，UCX 实际使用本机 TCP，直传门槛待解决。NVBench 固定依赖后进入 CUDA filesystem 链接探针，GGNN 仍卡在 CUDA 12 门槛。 [选题与预检](../trials/goal-selection-wave-20261203/README.md) · [NIXL 实卡回执](../trials/goal-nixl-registration-20261203/README.md)

LitServe 经干净复跑、独立样本验收和 Codex 独立评审，通过统一 v1 并评定 **E2、71.25 分**，独立样本 24/24 答对。匿名核对源码仓库默认提交 0a75b512cbc53e2a6149988ab45f255abe088437，评测仓库公开默认提交 7863f7df6ed63b00d326721913179d3a24367564 回读 25 个新建或更新文件。 [LitServe 源码](https://www.gitlink.org.cn/MXPilot/maca-litserve-32d71703) · [公开评测仓库](https://www.gitlink.org.cn/MXPilot/mxpilot-migration-evaluation) · [本地原始回执](../trials/goal-litserve-replay-20261202/README.md)

三项已有仓库的合格复跑产物已更新并回读。SGLang 提交 `2b7c3b1c0631c5d98a7c21a4493cb3c0d2b8cd94`，llama.cpp 提交 `f1ac4fbec758d484d48378c3ef3ed1e057caf90a`，whisper.cpp 提交 `18debe4c376151178fa37ca6500bc860890e54cb`。NanoChat 的待审旧包缺少双语和评测文件，现有完整公开提交继续提供复跑。 [SGLang](https://www.gitlink.org.cn/MXPilot/maca-sglang-5c52ca40) · [llama.cpp](https://www.gitlink.org.cn/MXPilot/maca-llama-cpp-1850b235) · [whisper.cpp](https://www.gitlink.org.cn/MXPilot/maca-whisper-cpp-b3f9f8da)

LightLLM 的公开回归答对 8/8，额外独立样本在 C500 和 FP32 CPU 上均答对 5/8。独立评审 67.5 分，两处源码改动已有相关上游 PR 先例，当前范围排除。SGLang 的双模型计划要求每个模型不少于 6/8，Qwen2.5 达到 8/8，Qwen3 的确定性和普通模式均为 3/8。 [LightLLM 实测与归属](../trials/goal-lightllm-holdout-20261203/README.md) · [SGLang 实测](../trials/goal-sglang-squad-20261202/README.md)

## 每项目模型用量

台账的 `benchmark_usage` 单列推理评测的输入、输出、运行状态和证据摘要。缓存后的实际计算输入单列；重复结果须绑定独立执行回执。 [推理用量索引](benchmark-usage.json)

每次启动模型 CLI 建立独立 `run-id`，用规范上游 ID、阶段、指定模型和退出码绑定实际执行。Codex 读取 `exec --json` 的 `turn.completed`，Claude Code 读取打印模式的 JSON `result.usage`。输入总量含缓存输入，缓存命中和缓存创建保留子字段。输出为提供商报告的输出计数。部分到账时标注 `partial`，只有退出码、缺用量或历史日志缺失时标注 `unknown`。失败、取消和重试的原始回执均保留，重收同一回执不会进入累计。GPU 模型跑评测的输入与输出 token 存在评测 JSON 中。

远端启动示例，需使用该节点已验证的模型配置和独立工作目录。

```sh
python3 record-agent-usage.py --project github.com/owner/repo \
  --run-id task-v1-review-01 --phase review --provider codex --model gpt-6.1-sol \
  --cwd "$TASK_WORKDIR" --out "$USAGE_DIR/task-v1-review-01" -- \
  "$CODEX" exec --json --ephemeral --sandbox read-only --skip-git-repo-check -m gpt-6.1-sol - < "$REVIEW_PROMPT"
```

Claude Code 使用同一记录器的 `--provider claude`，子命令用 `claude -p --output-format json --model "$MODEL"`。原始输出与 stderr 留在节点私有目录，回收 `agent-usage.json` 到工作台 `.data/migration-goal-usage`，其中文件名对应调用 ID。记录器也支持从历史 JSON 或 JSONL 导入，须提供可信退出码才可把运行状态标记为成功或失败。

```powershell
node scripts/migration-goal-status.mjs
```

全新克隆读取随版本发布的 [公开快照](public-status.json)。使用 `--snapshot` 可显式查看该快照。换版时在有核验回执的工作区运行 `node scripts/migration-goal-status.mjs --export-public` 导出公开数据，再更新快照。快照只记录项目、评分、资格和公开提交。

此命令读取工作台的 Publisher 回执、价值评分、独立评审和本地用量文件，输出百项目池名单与池内通过 v1 的数量，并逐项目列出发布提交、计数资格、输入／缓存／输出小计及调用明细。未覆盖的历史用量显示未知。LitServe 的 3 条实录合计 114,061 输入（含 76,288 缓存输入）和 10,605 输出 token，包含连通探针、评审暂缓与重试。LightLLM 的独立评审实录 44,810 输入（含 4,096 缓存输入）和 6,689 输出 token，CLI 正常结束，评审结果为暂缓。NanoChat 历史导入 5 个有 Codex 退出码的调用，其中 2 个失败，5 个均无可恢复的 token 明细。Claude Code 事件解析通过固定用例检查。 [用量记录器](../../scripts/record-agent-usage.py) · [台账查询](../../scripts/migration-goal-status.mjs)
