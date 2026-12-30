# SSH 批量迁移与发布

工作台的「批量任务 → 创建 SSH 批次」接受 1–10 个已冻结的本地计划或内置配方。先在「算力管理」建立已核实主机指纹的 SSH 密码连接，再配置本机 Gitlink 发布策略。内置 llama.cpp 和 whisper.cpp 会通过 SSH 安装固定摘要的配方、补丁与独立评测。也可以通过 [对话入口](CHAT_HARNESS.md) 创建批次。

## 执行和恢复

1. 本机先保存任务 ID、源版本和任务参数。每项实际派发时重新匹配 MacaWiki，冻结发往远端的提示内容。
2. 远端核对配方摘要，在自己的任务目录中独立运行「迁移 → 自审 → 独立验收」。验收和自审必须引用同一补丁摘要。阶段和转换时间落盘，长阶段约每 30 秒更新采样时间。配方可在 `<stage>.progress.json` 中原子写入 `{"step":"compiling"}` 等约定步骤。控制台通过 SSH 拉取并保留时间线、最近收到的步骤和失败码。
3. 本机通过 SSH 拉取阶段和通过验收的文本产物，检查固定源提交、配方、补丁、验收范围、GPU 环境和文件摘要。产物进入现有 Gitlink Publisher。批次页的「远端回执」同时显示节点采样时间和本机接收时间。配方的标准输出和原始日志保留在节点任务目录。
4. 逐项内容审核模式下，用户可在「研究发布」批准同一产物。勾选批次的「授权本批次验收后自动发布」时，以授权的命名空间、可见性和策略版本执行。自动审核同时要求上游许可证文件、自审、独立验收和 Publisher 的凭据扫描。记录会显示自动审核来源。策略改变或许可证文件缺失时转入逐项内容审核。
5. 发布器把已审核分支设为 Gitlink 默认分支，回读默认提交并按文件核对实际内容。批次保存仓库、分支和 commit 后再启动下一项。批次页可打开本地验收产物和 Gitlink 固定提交。验收失败时保留原因并暂停该批次。发布失败可在「研究发布」重试同一个仓库与分支。确认跳过失败任务后才继续该批次。内置 GGML 配方随评测产物提供本次改动后的源码文件。

浏览器刷新后可重新读到本机的批次文件。电脑掉线期间，已启动的任务在远端继续，并把阶段和产物留在节点磁盘。本机重新建立 SSH 连接后续查同一个 ID。密码只用于当次连接，Bridge 重启后需要重新连接。若首个 SSH 应答丢失，远端按同一任务 ID 和任务内容返回已有回执。已见过的任务突然找不到时会标为失败。发布和下一项派发在本机 Bridge 恢复后继续。远端状态长期未更新会在工作台标记，供人工检查节点和任务日志。

不同 SSH 节点可同时执行批次。单节点上，标记为可并行准备的内置配方最多有三项同时准备，等待中的验收在远端通过锁依次使用 GPU。每个批次仍按顺序取回、复盘并发布，再派发该批次下一项。

## 单卡推理部署批次

使用「批量任务 → 创建 SSH 批次 → 填入 4 个单卡模型」，或运行 `node scripts/mxpilot.mjs start inference-models --auto-publish`。当前配方适用于单张 MetaX C500、MACA 3.3.0.15 和 mcPyTorch 2.8.0+metax3.3.0.2。远端安装或复用独立的 vLLM-MetaX 0.12.0 环境，按固定 revision 下载和校验权重，随后启动回环 HTTP 服务进行独立验收。结果包括模型列表、两条固定请求、流式一致性、双请求并发一致性、错误响应、引擎指标和 GPU 进程证据。模型权重保存在算力节点；安装、启动、评测源码和中英文文档进入各模型的 Gitlink 仓库。配方自审锁定本次部署清单和实际交付的源码摘要。

## 配方契约

在目标节点的 SSH 用户目录下放置 `~/.local/share/mxpilot/batch-recipes/<recipe_id>.py`。工作台只接受已提供摘要的配方 ID。新项目的配方由操作者安装，包括已核准的构建环境、Codex 执行方式及独立评测入口。同一个任务的各阶段从固定副本调用：

```text
python3 -I recipe.py <migrating|self_review|acceptance> <task.json> <artifacts目录>
```

任务 JSON 提供 `id`、`source_url`、`source_commit`、`license`、`recipe`、`timeout_seconds` 与 `prompt`。配方按源提交取源码。Codex 生成的变更与独立验收脚本应使用各自的写入范围。配方可以把 `prompt` 通过标准输入传给远端 Codex。验收脚本、通过标准和环境依赖由配方预先固定。配方应将工作目录中的模型凭据与面向发布的文件隔离。

工作台安装或重新配置 Codex 时，托管配置 `~/.local/share/mxpilot/codex/profile/config.toml` 默认写入 `model_reasoning_effort = "high"`。从配方启动 Codex 时，令 `CODEX_HOME` 指向该托管配置目录，供新的 `codex exec` 进程读取。

50 项迁移目标下的 Codex 或 Claude Code 调用用 [token 记录入口](../scripts/record-agent-usage.py) 启动。为开发、修复和独立评审分别登记调用 ID。节点保留原始事件流，本机台账回收 `agent-usage.json`，失败和重试也回收。实卡推理请求的 token 使用评测报告记录。 [50 项工作流程和统计口径](migration-goal/README.md)

| 阶段 | 产物 |
| --- | --- |
| `migrating` | `migration.patch`。 |
| `self_review` | `self-review.json`，包含 `decision:"pass"` 和 `patch_sha256`。 |
| `acceptance` | `evaluation.json`，包含 `passed:true`、`patch_sha256`、`device`、`visible_vram_bytes`、`maca_version`、`framework` 和 `checks`。每个必需检查有单独的 `passed`。同时提供 `REPORT.md`，可附 `evaluate.py`、`LICENSE` 与 `maca-experience.json`。 |

迁移发布要求 `README.md`、`README.zh-CN.md`、`EVALUATION.md`、`EVALUATION.zh-CN.md` 和 `test-suite.json`。中英文共享同一源码和同一份原始结果。测试清单记录固定源提交、测试输入、评测脚本、复跑命令和结果文件。清单用例 ID 必须与结果中的 `checks` 或 `cases` 对齐。现有内置项目从 `docs/migration-evaluation/` 本机目录按仓库与提交生成说明，其他项目由配方提供同格式文件。外部音频或模型应写明固定版本、校验摘要和获取位置，按许可处理素材。

首个可用配方是已经验收的 [NanoChat 固定版本回放](../adapters/nanochat-maca/ssh-batch-recipe.py)。在节点上保存为 `batch-recipes/nanochat-replay.py`，将已验收的 [补丁](trials/nanochat-maca-20261123/migration.patch) 和 [评测脚本](trials/nanochat-maca-20261123/evaluate.py) 保存到同目录的 `nanochat-assets/`。它测试已审核补丁的重复性，新项目需要安装各自的迁移配方。
