# 检索与 Agent 验收

自动化执行器、私有 CLI 配置、模型健康门限、环境故障归类、经验审阅和穷举学习视图的最新说明见 [AUTOMATION_DELIVERY.md](AUTOMATION_DELIVERY.md)。

后续已实现真实模型资产、Prompt Lookup 对照、RoPE 和 patch manifest，见 [2026-11-16 更新](MODEL_DELIVERY.md)。本页保留检索层首版验收。

更新时间：2026-11-14。服务地址：<http://127.0.0.1:8000>。离线查看：[mxpilot-preview.html](mxpilot-preview.html)。

## 已落地

- `harness/research_http.py` 只允许 GitHub API、arXiv API、Hugging Face 公开 API；响应有字节、超时、TTL、ETag、速率和缓存回退记录，不接收任意 URL 或凭据。
- `harness/discovery.py` 运行六类 GitHub 搜索、九个重点仓库刷新、arXiv 论文和 Hugging Face 日榜；去重后固定仓库 commit，按 README 与根目录检查许可证、测试、评测入口和资源声明。每轮生成 `runtime/discovery/<scan-id>/report.json`，来源失败不被吞掉。
- 筛选分为主题相关、时间新鲜度、累计关注、代码证据、少卡可行性五项；真实设备会收紧卡数和显存预算。缺少资源声明仍标记未知，不能自动当作单卡可行。shortlist 只表示优先探测，不能表示已经兼容或加速。
- Macawiki 用固定公开 Git commit 完整导入：当前快照 160 个跟踪文件、150 份文本索引，带每文件 SHA256。检索支持中英文别名、文档原文、来源 URL、版本和硬件元数据；上游脚本不自动执行，pickle 不读取。
- UI「热门检索」支持手动/定时扫描、预算重筛选、关键词、四种决策过滤、候选来源与未知项、历史报告下载、Macawiki 查询和原文弹窗。离线页面可查看真实扫描记录。
- Agent 层保留两个边界：任意项目只做只读 GPT-6.1 迁移分析；算子方向额外提供 `rmsnorm-dsl-v1`，模型只能从 `num_warps∈{1,2,4,8}` 与 `rows_per_program∈{1,2,4,8}` 选择参数。控制器生成固定模板、校验源码哈希和评测器完整性，再执行 C500 评测。
- 受限自动循环最多三轮，流程是提案 → 候选 → 正确性/计时 → 反馈。失败、重复配置、取消和父子任务均落 SQLite；失败会进入 RSI，不会登记 speedup 或 `verified`。

## 本机证据

最新公开扫描 `scan-d9c35592`：54 个去重线索（42 仓库、12 论文），29 个规则优先探测，25 个暂缓，7 个来源异常。该轮为 `partial`；异常和观察时间可在页面展开。

C500 受限模板候选完成 16 组不规则 shape、多 seed、零输入正确性回归，随后完成三个固定 shape 的交错计时。最新开发者选定配置记录在 `runtime/adapter-validation/result.json`，它只验收控制器模板和独立评测器，不是 GPT-6.1 自主搜索结果。

真实 GPT-6.1 自动循环 `loop-15254d08` 在第一轮停止：指定渠道连续返回 503。没有生成提案，也没有运行候选 GPU 评测；原始错误与任务上下文在任务产物和 RSI 中保留。

## 测试

`python -m unittest discover -s tests -v`：当前 97 项通过。浏览器验收 `docs/research-browser-validation.json`：桌面候选 48 个、搜索过滤、Macawiki 查询 8 个结果、原文弹窗、手机横向溢出 0、JavaScript 错误 0；学习与经验页另有 token、模型健康和手机布局检查。此前初版测试和 C500 手工 Triton 记录仍在 `docs/DELIVERY.md`。

## 仍需真实算力/渠道

端到端 vLLM-MetaX、SGLang 或推测解码模型需要匹配的模型权重、服务依赖和小卡可运行配置；当前机器没有 vLLM/sglang 权重缓存，筛选结果不会伪装成端到端验证。任意上游代码自动 patch 需要独立容器/资源受限 Worker；当前实现只允许结构化算子适配器。GPT-6.1 渠道恢复后，从候选页面启动自动循环即可继续。
