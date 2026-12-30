# 从 Codex 或 Claude Code 启动迁移

在本机能运行 Node.js、能访问 MXPilot 工作目录的新对话中，可以直接粘贴这句：

> 在 MXPilot 仓库根目录运行 `node scripts/mxpilot.mjs start llama.cpp`，用已有的 SSH 节点和内置 llama.cpp 配方开始迁移。把批次 ID 和控制台地址返回给我。验收后把产物留在控制台供审核。

工作区内的 Codex 和 Claude Code 可从 `AGENTS.md` 和 `CLAUDE.md` 找到本入口。使用该提示词时，Agent 运行 CLI，CLI 启动或复用本机 Bridge、打开批次页，然后把任务交给已连接的 SSH 节点。浏览器和发起任务的对话关闭后，Bridge 继续回收任务回执。

```powershell
node scripts/mxpilot.mjs open
node scripts/mxpilot.mjs start llama.cpp
node scripts/mxpilot.mjs start whisper.cpp
node scripts/mxpilot.mjs start inference-models --auto-publish
node scripts/mxpilot.mjs start sglang-c500 --auto-publish
node scripts/mxpilot.mjs start vllm-pd-c500 --auto-publish
node scripts/mxpilot.mjs infra
node scripts/mxpilot.mjs infra --dispatch --auto-publish
node scripts/mxpilot.mjs status
```

- 使用 `--node <连接 ID>` 从多个已连接的节点中指定一个。连接断开时在「算力管理」恢复原连接后重试。
- 添加 `--auto-publish` 表示按当前 Gitlink 策略授权此批次验收后自动发布。默认等待审核。使用 `--no-open` 可在终端提交并返回工作台链接。
- 同一提交请求会返回已有批次和任务 ID。需要新的批次时，可在界面创建，或使用 `start --batch <JSON 文件>` 提交另一份批次描述。JSON 顶层包含 `title` 和 `jobs`。已有冻结计划使用 [SSH 批次约定](SSH_BATCH_WORKFLOW.md) 的配方、环境和计划字段。

```json
{
  "title": "GGML 推理和转录验证",
  "jobs": [{ "preset": "llama.cpp" }, { "preset": "whisper.cpp" }]
}
```

同一份批次文件也可以用顶层 `batches` 数组提交多条任务线，每条保留自己的 `title` 和 `jobs`。使用 `--node` 指定节点。支持并行准备的内置配方在同一节点上最多同时准备三项，独立验收在节点上依次取得 GPU。各批次分别记录失败、复盘和发布结果。

结构化解码也可以使用 `xgrammar-c500`、`llguidance-c500` 和 `guidance-c500`。这三个配方使用固定版本的依赖，在 C500 上用同一组 Qwen3 JSON Schema 输入检验输出与 GPU 执行。XGrammar 使用主机掩码，LLGuidance 由主机计算掩码后用 mcPyTorch 筛选设备 logits，Guidance 通过其 Transformers Harness 运行。

SDK 和 Harness 可使用 `openai-python-c500`、`langchain-c500`、`instructor-c500`、`pydantic-ai-c500` 和 `openai-agents-c500`。客户端访问节点内部的 OpenAI 兼容回环服务，后端使用固定 Qwen2.5 模型在 C500 上执行推理。各项目分别验证流式或普通回复、类型校验、用量或运行记录。通过验收的报告将服务进程的显存记录绑定到本轮请求。

```json
{
  "batches": [
    {"title": "LM Format Enforcer", "jobs": [{"preset": "lm-format-enforcer-c500"}]},
    {"title": "Outlines", "jobs": [{"preset": "outlines-c500"}]},
    {"title": "Transformers", "jobs": [{"preset": "transformers-c500"}]}
  ]
}
```

## Agent 如何处理回执

1. 报告 `batch.id`、`jobs[].id`、当前阶段和控制台 URL。用 `status` 查看更新，并用 `remote_events`、`remote_at` 和 `remote_synced_at` 区分节点已记录和本机已收到的事件。
2. 遇到 SSH 断开时，恢复同一节点连接，再查同一任务 ID。遇到验收失败时报告稳定错误码和最后一个远端阶段。需要发布审核时，在批次页打开固定产物。状态为 `publishing` 时等待 Gitlink 提交回读。
3. 只有拿到 `publication.commit` 后才报告已发布。保留任务和发布链接，便于下次对话继续查询。后续任务由队列按发布回执派发。

内置项目使用固定补丁与不同的独立评测。新项目需要自己的构建、迁移与验收入口。配方可以调用远端 Codex 或 Claude Code，具体调用方式由配方决定。

新项目立项和历史成果复评采用 [统一评测 v1](MIGRATION_EVALUATION_STANDARD.md)。新选题先登记固定上游、许可、现有 MACA 方案、候选补丁和最小负载，按五维估分。总分至少 60 且每维至少 2 分才做限时预检。预检核实缺口和预计改动后，建好 `assessment.json`，冻结价值依据、对照版本、用例与通过线，再派发完整迁移。验收回收后按同一计划校验结果，复核源码和发布回执，分别报告工程分类、E0–E3、差距与缺测原因。历史的实测发布数量和按 v1 达标的项目数分别报告。 [选题台账](migration-goal/selection.json)

`inference-models` 按固定版本串行部署 Qwen2.5-1.5B-Instruct、Qwen3-1.7B、SmolLM2-1.7B-Instruct 和 TinyLlama-1.1B-Chat-v1.0。每项用 vLLM-MetaX 0.12.0 在单张 C500 上单独实测，发布到与模型上游对应的 Gitlink 仓库。批次页可用「填入 4 个单卡模型」生成同一组任务。

`vllm-pd-c500` 复跑 vLLM 的 HTTP 套件，再用 Qwen3-0.6B 执行三个独立 GPU 进程。Prefill 保存每层 KV，Decode 从同一节点的文件系统读取已保存的前缀，评测核对 GPU 导入日志与冷运行的 token 序列。批次页可用「填入 vLLM Prefill / Decode」提交。此任务的交付扩展现有 vLLM 仓库。跨卡传输和 RDMA 需独立验收。

`infra` 检索 GitHub 上的推理引擎、推理服务和 Agent / Harness，按仓库去重并合并到已保存候选。「项目发现 → Infra 搜索与迁移」显示实测发布项目数、100 项目标和单卡模型部署数。项目按上游计数，同一项目的厂商分支合并统计。添加 `--dispatch` 会把匹配固定配方、上游引用核验一致且节点环境匹配的项目交给 SSH 队列，每批最多 10 项。已发布或已有同一提交任务的项目不会再次派发。内置配方包括 vLLM、SGLang-MetaX、llama.cpp 和 whisper.cpp；可直接用 `start sglang-c500` 重建固定版本并独立验证。其他来源可以从结果导入，待配方与独立验收就绪后再提交。`--auto-publish` 使用当前审核和 Gitlink 发布策略。调度由当前工作台的 Bridge 承担。
