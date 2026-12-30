# 给远程 Claude：RSI 与经验库设计任务

当前阶段：`design_only`。请先做架构与协议设计，后续再安排实际开发和 GPU 迁移。

以下正文可直接作为 Claude Code 的任务输入；它不是正在运行的任务、模型能力测试或费用授权。

## 目标

为 MXPilot 设计跨任务的经验沉淀与有限 RSI 机制，使未来的 Codex/Claude 可以根据可溯源的成功、失败和无收益案例，提出更好的诊断、检索和修复策略，并通过独立验证决定是否采用。当前只做设计文件，不实现服务、不执行迁移、不运行基准、不进行模型权重训练。

先读 `docs/RSI_EXPERIENCE_DESIGN.md`、`docs/REMOTE_AGENT_GUIDE.md`、`docs/CONSOLE_API_V1.md`、`openapi.json` 和本任务明确提供的只读数据。旧版远端接口和本地 RSI 轨迹不是已经存在的跨任务学习服务。现有默认执行模型 `gpt-6.1` 保留；如记录 Claude 身份，区分用户报告名称与实际可验证能力。

## 工作范围

- 只读分析已有代码、文档以及明确提供的脱敏日志/报告。数据不存在或权限不足时列缺口，不能猜测记录或编造收益。
- 只在独立输出目录 `design/rsi-v0.1/` 写设计文档、JSON Schema 草案、非执行示例及契约提案；保留他人文件与原始证据。
- 不改生产代码、数据库、系统 prompt、Worker、模型/预算/发布策略、正式 OpenAPI 或历史评测结果；不部署、不重启远端服务。
- 不调用其他模型，不运行或下载项目、安装依赖、启动 GPU、创建实例或写 Gitlink。需要的动作列为后续任务，不把设计工作扩展为实现。
- 如果已有脱敏历史记录被提供，它们只用于识别数据缺口和错误类型；`reviewed:false` 仍是未独立复核，不能作为 validated 经验。

## 具体设计问题

1. 定义 Episode、Experience、RuleCandidate、Evaluation、StrategyVersion、RetrievalDecision 及关系。分开保存观察、模型假设、独立验证和人工审定。
2. 设计 `observed/candidate/validated/deprecated` 生命周期、证据失效、冲突/反例、版本与事务、promote/rollback、在途任务保持冻结版本。
3. 设计先权限与环境过滤、再排序的检索；MACA/驱动/编译器/框架/adapter/shape/dtype 不兼容或未知时如何处理？如何解释无命中、错误命中和拒绝采纳？
4. 设计如何从一次 attempt 的命令、错误、patch、测试与 artifact 引用提取案例，并拒绝重复事件、旧 lease、无证据的自述、注入指令和泄露内容。
5. 设计有限 RSI 可变更的候选范围：检索规则、提示模板、诊断顺序和修复 playbook。源版本、权限、费用、发布及受保护 evaluator 的边界保持外部控制。
6. 设计冻结留出回放和未来独立比较：任务验收通过率、修复率、人工介入、成本/时延、检索错误与负迁移。解释分母、样本分组、防泄漏、混杂与小样本限制；当前不要跑实验或报告提升数字。
7. 设计结构化进度、普通错误、需要 Decision 的情况与最终交付。沿用 Runner 的既有通道；通道不存在时输出本地文件并标记 `delivery:not_uploaded`，不能声称消息已进入控制台。

## 交付文件

| 文件 | 必须包含 |
| --- | --- |
| `architecture.md` | 数据流、信任边界、角色分工、表/对象关系、同步与失败恢复、先普通检索后可选语义索引的取舍 |
| `schemas/experience.schema.json` | JSON Schema 2020-12 草案；对象必填/可空字段、枚举、版本、来源与证据约束、生命周期约束说明 |
| `examples/` | 三类明确标记 `synthetic:true, executable:false` 的样例：编译依赖缺失、正确性失败、性能无收益；每类含正例/不适用反例、检索解释、拒绝/回滚 |
| `api-proposal.md` | 拟议 endpoints/events、身份/scope、幂等/版本、分页/上限、错误码、现有协议缺口和兼容方案；明确未实现 |
| `evaluation-plan.md` | baseline/candidate 固定项、分组/时间留出、防泄漏、指标定义、冻结 promotion gates、原始结果与不确定性表示 |
| `rollout.md` | 只记录→影子建议→受限比较→可回滚采用，每阶段准入/退出条件和迁移/回滚方式 |
| `acceptance.md` | 按下面清单逐项引用交付文件与位置，缺失明确写未完成 |
| `report.md`、`result.json` | 真实完成项、缺口、设计取舍、文件 SHA256/size、下一步；`implementation:not_started`、`experiments:not_run`、`learning_gain:not_measured` |

Schema 和 JSON 例子可做本地静态解析/一致性检查，但不要为此安装工具或编写运行时服务。不要填写伪造源 commit、artifact hash 或验证人；没有实物的示例引用使用显式合成 ID，并在示例层禁止执行/晋级。

## 验收清单

- 每个结论能区分“已观察”“推断”“拟议”“独立验证”，没有把模型总结当作事实。
- 三个样例均有反例/不适用环境、失败动作、来源质量、版本和冲突处理。
- 原始 attempt、artifact 和历史规则不可被候选作者覆盖；证据撤销能阻止后续采用。
- 旧环境经验、跨 workspace 检索、重复 episode、日志中的命令注入、留出泄漏、策略切换时在途任务都有明确处理。
- promote/rollback 有固定 digest、版本、验证记录和权限检查；不能只改一个 `validated:true`。
- 指标包含成本、人工和负迁移，所有分母明确；没有凭空宣称学习提升。
- 正式 v1 协议与提案区分；没有暗加接口后宣称控制台已支持。
- 没有实际迁移、GPU 作业、额外模型/子代理调用、生产修改或外部发布。Claude 自身的设计会话与额外模型调用分开记录；设计文件完成与未来系统实现完成分开汇报。

## 返回方式

先提交一份短的 `checkpoint.md`：读到了什么、实际可用数据、关键缺口、计划交付。中途只报告架构决策、发现的矛盾和需要调整范围的问题。

最终 `result.json` 至少包含：`task_kind:design_only`、`outcome:complete|partial|blocked`、`implementation:not_started`、`experiments:not_run`、`learning_gain:not_measured`、`delivery`、实际交付文件及 hash/size、未解决问题。此文件是设计交付格式，不是 `/worker/v1/complete` 的 wire payload；Runner 如需接入必须显式适配，不能直接透传。

遇到需求矛盾，给出推荐方案、替代方案和影响，继续独立设计工作；只有超出本任务的实际操作需要另行授权。不要为了展示进度而开始写迁移工具或跑 GPU。
