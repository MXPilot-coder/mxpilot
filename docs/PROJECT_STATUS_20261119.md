# MXPilot 已完成工作与当前状态

整理日期：2026-11-19。核对时间约为 `2026-11-19T06:05:47Z`。功能基线为提交 `b8aee62`。

主要依据是 [11 月 17 日设计报告](DESIGN_REPORT_20261117.md) 和 [11 月 18 日融合记录](DESIGN_INTEGRATION.md)，并对照当前源码、只读 SQLite 数据库、环境快照和验收产物。两份原报告保持原文。本文汇总整个项目，历史性能数字均标明范围。

**当前已具备可演示的迁移研究工作台：自动检索筛选、完整 Macawiki、双 CLI 接入、受限算子实验、真实小模型评测、有限 RSI 和可追溯经验管理。模型自主迁移尚无成功记录，跨项目无人值守迁移与发布尚未完成。**

本次 HTTP 检查无法连接 `127.0.0.1:8000`，系统 TCP 表也没有该端口的监听项。因此，11 月 18 日的“已部署并监听回环”是当时的验收结果，不代表此刻在线。此次仅整理文档和核对既有证据，没有重启服务、请求模型网关或重跑 GPU 实验。

## 1. 已完成的功能

| 模块 | 已有能力 | 验证程度与适用范围 |
| --- | --- | --- |
| 紫色 Web 控制台 | 11 个页面：概览、实验台、热门检索、Agent 自动化、学习与经验、模型资产、方法发现、评测证据、自我改进、知识与来源、环境与设置 | 已有桌面和手机浏览器验收；HTML/CSS/JavaScript，无构建和 CDN 依赖 |
| 紫色 Clawd | MetaX Purple 原生主题、安装/激活/恢复脚本、启动入口、终端截图和离线预览 | 在 Claude Code 2.1.322 上实际验证；改变界面颜色，不代表模型渠道成功 |
| 自动联网检索 | GitHub、arXiv、Hugging Face 来源适配；手动与定时扫描；去重、固定 commit、不可变扫描报告 | 真实网络扫描已执行；有来源失败，扫描会标为 partial；来源报告保留错误和缓存时间 |
| 候选筛选 | 主题、新鲜度、累计关注、代码与评测证据、少卡可行性评分；README/目录检查；卡数和显存预算重筛选 | 规则优先级，不是官方热榜；资源未知仍保留未知，shortlist 不代表已兼容 |
| 完整 Macawiki | 完整公共跟踪文件快照、同步、文档搜索、原文查看、路径/commit/SHA256/许可证追踪 | 160 个文件、150 份文本索引；不含 Git 历史；导入不执行上游脚本或反序列化 pickle |
| 工具安装与配置 | 缺失时安装固定版 Codex/Claude 原生包；SHA512 校验、版本验证、安装回执；逐调用私有配置与已有认证导入 | Linux x86_64 两种安装均实际成功；aarch64 路径未实机验证；不创建账号或额度，不覆盖全局配置 |
| 双 CLI 调用 | Codex 默认、Claude 可选；非交互输入、JSON schema 输出、日志脱敏、进程组超时与取消 | 两种执行器均实际到达网关，但指定 `gpt-6.1` 返回 503；没有有效模型提案 |
| 有限 Agent 闭环 | 冻结目标/版本/预算；检索知识与经验；提案、校验、候选评测、反馈、收束；最多 3 轮 | 控制流有隔离测试；模板有真实 C500 验证；模型驱动的完整多轮闭环尚未实测成功 |
| Python 候选补丁 | 固定 GitHub commit，选择 1–4 个 Python 文件；路径、基文件哈希、AST 校验；导出 diff 和 manifest | 不执行任意生成代码；`needs_worker` 表示等待通用隔离 Worker，不能算迁移完成 |
| 任务和产物管理 | SQLite 状态与事件；队列、取消、超时、父子关联、重启中断处理；JSON/ZIP 下载 | 已有单元、集成和浏览器验收；原始样本、源码和哈希可追溯 |
| 模型资产 | 固定 revision 下载、已有权重登记、逐文件哈希、来源/许可证/tokenizer 版本；任务冻结清单 | 已有 1 个 ready 的 Qwen 0.5B 资产；权重留在 runtime，不进入演示源码包 |
| 独立评测 | CPU 流程演练、C500 RMSNorm、Triton RMSNorm、RoPE、真实 Prompt Lookup 对照 | 已有实际 CPU/GPU 记录；不把手工实现或控制器穷举算作 Agent 自主迁移 |
| 运行遥测 | 环境/评测器哈希、模型标识、运行耗时、GPU 前后状态、单次运行内 bootstrap 区间 | 每个 run 有遥测；区间不能替代独立进程复测或证明跨环境收益 |
| RMSNorm 配置扫描 | 16 个有限配置，固定种子随机顺序、多轮重复、独占评测槽、绝对耗时排序 | 正式扫描 96 次尝试、90 次成功；无模型参与，无强化学习 |
| RSI 与故障分类 | 规则归因、证据、可编辑假设、修订历史、最多 3 次复测；环境故障合并 incident | 正确性错误与网关故障分开；不自动改写 Agent 或评测器，不自动晋级 verified |
| 经验沉淀与复用 | 任务/来源/知识/环境/结果留档；检索、审阅、追加历史；已审阅同环境摘要注入 | 最多 6 条、6000 UTF-8 字节；可关闭；机制已实现，目前没有可注入的已审阅迁移经验 |
| 通信和访问控制 | 回环启动、SSH 隧道访问、写令牌、HttpOnly Cookie、Host/Origin 校验、幂等键、结构化错误 | 传输回归和浏览器会话验收通过；当前是单工作区，非多租户权限系统 |
| 远程访问效率 | HTTP/1.1 keep-alive、gzip、ETag、状态列表瘦身、全局事件游标、健康接口 | 已实测和测试；网页仍轮询，未实现 SSE 刷新 |
| 离线与交付 | 单文件离线工作台、紫色终端预览、真实样例报告、源码及 Macawiki 演示 ZIP | 可在本地打开历史结果；离线页不能提交远程任务；打包排除 runtime、凭据、权重和 checkpoint |

当前 Macawiki commit：`a39e5d50c4c869e0c487049c7dcaafe3f7872d21`。CLI 验证版本：Codex `0.167.2`、Claude Code `2.1.322`。上述版本是本项目已验证版本，不是对最新版本的声明。

## 2. 当前数据库保留了什么

以下是本次只读查询的记录数量，不是实时服务返回值，也不是成功迁移项目数量。

| 记录 | 数量与状态 |
| --- | --- |
| 检索扫描 | 20 次，均为 partial |
| 累计候选 | 88 个；48 个 shortlist、40 个 defer；包含多轮发现的历史线索 |
| 最近扫描 | `scan-ce5c4da2`，创建于 `2026-11-19T01:34:06Z`；54 个线索：42 仓库、12 论文；27 个 shortlist、27 个 defer；2 个来源错误 |
| run | 127 条；116 completed、11 failed；包含 CPU、GPU、模型调用和重复配置测量 |
| 运行遥测 | 127 条，与 run 数量一致 |
| GPU 候选运行 | 112 条，即 16 次试跑加 96 次正式扫描；不是 112 个迁移项目 |
| 模型资产 | 1 个 ready |
| 自动实验循环 | 2 个，均 blocked |
| 双 CLI 自动化会话 | 2 个连接探针，均 blocked / model_gateway |
| 配置扫描 | 2 个已结束；正式扫描 96 次和早期试跑 16 次 |
| RSI 提案 | 8 条；4 条 infrastructure、4 条 finding；finding 不表示成功收益或已审阅 |
| 环境 incident | 2 条合并记录 |
| 历史 experience | 2 条，均为旧网关失败记录、未审阅；默认排除，当前可用已审阅迁移经验为 0 |

最近保存的环境快照采于 `2026-11-18T05:26:47Z`：MetaX C500，进程可见显存 15.25 GiB，MACA 3.3.0.15，PyTorch 2.8.0+metax3.3.0.2，Triton 3.0.0+metax3.3.0.2，环境指纹 `85068273314e343a`。此次未重新探测硬件，不能把旧快照当作此刻的负载、配额或时钟读数。

## 3. 已有的真实实验结果

| 实验 | 实际结果 | 解释边界 |
| --- | --- | --- |
| CPU N-gram 流程 | 24 个 seed、3072 tokens 的一致性检查 | 合成流程正确性，不是 LLM 性能测量 |
| Triton RMSNorm：`run-45bed394` | 3 个 shape 正确性通过，几何平均相对速度约 2.17× | 相对当轮 PyTorch 表达式；手工适配；另一次历史结果约 2.46×，保留差异，不只挑最高值 |
| RoPE：`run-d9230c62` | 12 组边界及 3 组计时 shape 通过；几何平均约 1.936× | 相对指定 PyTorch split-half 表达式；尚未注入模型，不能与模型收益相乘 |
| Prompt Lookup：`run-1da6ba48` | Qwen2.5-0.5B-Instruct、4 类输入、每类 3 次交错 A/B；输出 token 完全一致；几何平均约 1.361× | 非复制类约 1.000×；问答和中文复制略慢。不是通用推理、服务并发或大模型收益证明 |
| RMSNorm 正式扫描：`sweep-0962b966` | 16 个配置、每配置 6 次、共 96 次；90 次成功；两轮排名相关约 0.904 | 适用于记录中的算子、shape/dtype、环境和设备切片；控制器穷举，无模型参与 |

Prompt Lookup 基于 FP16、未量化、batch 1、greedy、KV cache、eager attention；固定权重/tokenizer revision 为 `7ae557604adf67be50417f59c2c2f167def9a775`。来自固定 revision 的公开镜像，文件哈希核对的来源范围见 [真实模型验收](MODEL_DELIVERY.md)。

正式 RMSNorm 扫描的当前参考集为 `w4r1`、`w4r2`、`w2r1`、`w8r1`、`w1r1`。其中本轮最低记录 `w4r1` 约 0.0934 ms，参考中位配置约 0.1009 ms。`2σ` 仅用于启发式筛选，不能据此证明五者统计等效或确立唯一最优。

`w1r8` 六次均出现 MACA/Triton memory/pointer 32-bit 错误。当前仅在该契约下建议避开，未证明硬件根因，不永久删除配置。旧试跑的历史 `no_separation` 保留，但当前代码重算会判为 `insufficient_data`。

本次用数据库、当前源码哈希及已保存环境指纹离线重算，配置参考仍为 `usable=true`。这表示历史证据与已保存契约相符，不代表已刷新硬件状态。查表必须核对环境、评测器/模板及候选源码哈希；历史表不会跳过新的正确性评测。

原始证据：[RMSNorm](sample-gpu-report.json)、[真实模型](sample-llm-report.json)、[RoPE](sample-rope-report.json)。这些结果仍属于 recorded，未自动授予 verified。

## 4. Agent 和经验闭环完成到哪一步

已实现的路径是：

1. 冻结目标、上游 commit、Macawiki 版本、环境、模型和预算。
2. 准备 CLI 私有配置，提供相关知识、已审阅经验和适用的配置参考。
3. 调用 Codex 或 Claude Code，接收结构化提案。
4. 校验参数或 Python 补丁；RMSNorm 由控制器生成模板，交独立评测器运行。
5. 将正确性、性能或失败证据反馈给下一轮；重复配置不再执行，消耗预算后继续下一轮。
6. 达到目标、预算结束、取消或失败后，保存收束记录；迁移记录进入经验，基础设施故障进入 incident。

控制流、限额和失败处理已经实现并测试。实际两次 CLI 探针和两次自动循环都被模型网关阻塞，没有走出一条完整的模型自主迁移成功轨迹。

模型健康库当前是 `gpt-6.1` 连续失败 5 次、成功 0 次。达到 3 次门限会拦截多轮模型任务，保留最小探针。原报告提到的 7 次请求来自更广的日志核查；它与健康库中的 5 条已登记失败不是同一计数口径，不能混为一项。尚未验证该 ID 在网关模型列表中的可路由性，不把 503 的根因断言为 ID 不存在，也不自动替换模型。

经验流程已支持 reviewed/rejected 审阅及追加历史；仅 reviewed、环境相同且非基础设施故障的记录进入提示。`memory_mode=off` 关闭历史经验，不删除记录，也不关闭当前任务的逐轮反馈。经验增益对照、影子模式和成功轨迹积累尚未完成。

## 5. 已实现的接口与本地连接边界

现有服务使用 `/api/*` 原型接口。下表所列路径已有路由实现；服务当前未监听，不代表这些接口此刻可访问。

| 接口组 | 已实现路径举例 |
| --- | --- |
| 会话与状态 | `GET/POST /api/session`、`GET /api/health`、`GET /api/state` |
| 增量事件 | `GET /api/events?after=&limit=`；游标查询，非 SSE |
| 检索与知识 | `GET /api/discovery`、`POST /api/discovery/scan`、`POST /api/discovery/settings`、`GET /api/knowledge/search`、`GET /api/knowledge/page`、`POST /api/knowledge/sync` |
| 任务与候选 | `POST /api/runs`、`GET /api/runs/{id}`；候选的 `/plan`、`/propose`、`/evaluate`、`/autoresearch` |
| 自动化 | `GET /api/automation`、`POST /api/automation/setup`、`POST /api/automation/sessions`；会话详情、取消、产物下载 |
| 资产 | `GET /api/assets`、`POST /api/assets/download`、`POST /api/assets/register` |
| 学习与参考 | `GET /api/learning`、`GET /api/models/health`、`GET /api/config-reference`、`GET /api/telemetry`、`GET /api/incidents` |
| 扫描 | `GET/POST /api/sweeps`、`GET /api/sweeps/{id}`、`POST /api/sweeps/{id}/cancel` |
| 经验 | `GET /api/experience`、`POST /api/experience/{id}/review` |

当前连接形态是：**本地浏览器 → 手动建立的 SSH 隧道 → 远程 Web 服务 → 远程控制器和本机队列。** 联网采集由远程控制器运行；浏览器主要发起操作与展示结果。

写操作使用访问令牌或会话 Cookie，支持幂等键；结构化错误兼容原字符串 `error` 并增加 `detail`。服务重启方法和隧道命令见 [README](../README.md)，本次没有执行重启。

[本地 Coding Agent 提示词](console-design/LOCAL_CONSOLE_PROMPT.md) 已交付，包含目标 Local Bridge、Control Plane、Worker、资源预估、消息确认和发布协议。其 `/api/v1/*`、`/local/v1/*`、`/worker/v1/*` 是目标设计，不能把文档中的示例当作已实现功能。当前仓库没有完成 Windows Local Bridge、自动 SSH 管理或浏览器内远程终端。

## 6. 两份报告之间已经解决的差异

| 11 月 17 日描述 | 11 月 18 日融合后的实现或本次核对 |
| --- | --- |
| 经验注入还是整份 JSON，未限制大小与审阅状态 | 已改为 reviewed/同环境过滤、摘要、最多 6 条/6000 字节，并支持关闭 |
| 经验审阅只有接口 | 当前 Agent 自动化页已有检索和审阅入口 |
| 旧浏览器写请求缺少令牌 | 相关脚本已支持从令牌文件建立 Cookie 会话 |
| README 仍推荐公开监听 | 已改为回环监听和 SSH 隧道；本次核查服务未在线 |
| 扫描启动时检查空闲 | 已补充扫描期间提交门禁与共享锁，公开请求不能伪造扫描 ID 绕过 |
| 页面展示上一次结束的扫描 | 已优先展示正在运行的扫描及停止入口 |
| w1r8 错误被解释为确定的硬件私有内存上限 | 收紧为重复观察到的错误；根因未证明，仅作契约范围内的避开建议 |
| 配置称为“最优/并列” | 改为“本轮最低/接近最低”，说明启发式范围的统计局限 |
| 97 项测试通过，改动未提交 | 融合版全套 104 项通过；后续序列化微调再通过 11 项 API 回归；功能提交 `b8aee62` |

## 7. 验收与交付证据

- 最近保存的全套后端记录：104 项通过，用时约 58 秒。最后的提示 JSON 序列化调整之后，11 项 API 回归另行通过；不是 115 个不同测试。此次文档整理未重跑测试。
- 融合版桌面、手机、经验开关、查询、令牌会话和离线页面检查通过，无 JavaScript 错误。见 [融合浏览器记录](design-integration-browser.json)。
- 真机模型、RoPE 和产物检查见 [模型浏览器记录](models-browser-validation.json)；检索与知识检查见 [检索浏览器记录](research-browser-validation.json)。
- 双 CLI 真实安装见 [安装回执](agent-install-validation.json)；紫色主题的原生终端验证见 [主题记录](claude-theme-validation.json)。
- 历史交付包曾从独立目录和空任务库完成启动、CPU 冒烟与 160 文件知识校验，见 [包验证](models-package-validation.json)。融合版另校验过打包排除项、令牌未混入和 ZIP 完整性。
- [离线工作台](mxpilot-preview.html) 与 [紫色 Clawd 预览](purple-claude.html) 可在本地查看。离线页是导出时快照，最新数据库计数以本报告核对值为准。

## 8. 尚未完成与建议推进顺序

| 顺序 | 工作 | 完成标准 |
| --- | --- | --- |
| 1 | 恢复服务运行并确认模型渠道 | 有可访问的控制台；指定模型真实探针成功；没有静默换模型 |
| 2 | 完成一次真实受限 Agent 闭环 | 模型提案 → C500 评测 → 反馈/收束，保留完整成功或无收益证据 |
| 3 | 建设通用隔离 Worker | 固定源码与环境的 checkout/build/test/benchmark；资源和时间限制；独立 evaluator；原始产物回传 |
| 4 | 完成本地连接控制台 | Windows Local Bridge、SSH 建连/诊断、能力声明、事件刷新、必要决策消息及可追溯确认 |
| 5 | 扩展项目与资源覆盖 | vLLM-MetaX/SGLang 服务跑通；更多推测解码方法；显存预估校准与 32/64 GiB 档位实测 |
| 6 | 批量调度与发布 | 跨项目任务、云算力启停、预算策略、Worker 租约、Gitlink 专用账号建仓/推送/发布及失败恢复 |
| 7 | 验证经验价值 | 有/无历史经验对照、跨任务复用、独立复测和显式审阅；不把经验数量当效果 |

当前仅对 vLLM-MetaX 做过固定版本只读前置检查，未运行其服务；EAGLE-3/DFlash 等属于检索/精选或规划对象，未完成端到端迁移。32/64 GiB、多 GPU、云资源连接器、Gitlink 发布和跨项目大规模无人值守均未实现。

强化学习、Thompson 采样和 LoRA 按当前决定不启用，不列为待补功能。SSH 系统配置加固、多用户权限和生产部署属于另行处理范围；已有应用令牌不能等同于完整生产认证。

相关详细说明：[自动化部署与接口](AUTOMATION_DELIVERY.md)、[检索验收](RESEARCH_DELIVERY.md)、[模型验收](MODEL_DELIVERY.md)、[初版历史验收](DELIVERY.md)。历史文档中的测试数量、扫描数量和未完成列表应结合日期阅读。
