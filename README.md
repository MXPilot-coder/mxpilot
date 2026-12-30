# MXPilot · 沐曦迁移工作台

[English](README.en.md) · [SSH 批次](docs/SSH_BATCH_WORKFLOW.md) · [统一评测 v1](docs/MIGRATION_EVALUATION_STANDARD.md) · [MacaWiki](docs/MACA_WIKI_WORKFLOW.md)

MXPilot 用本机控制台连接沐曦算力，执行 CUDA → MACA 项目迁移，收集实卡验收证据，再发布可复跑的源码和报告。

## 从哪里开始

**[浏览 52 个项目](projects/README.zh-CN.md)** · [英文目录](projects/README.md) · [JSON 清单](projects/catalog.json) · [GitLink 发布记录](docs/C550-projects.md)

**只下载一个项目**。在[中文目录](projects/README.zh-CN.md)中选择 ZIP，解压后运行 `python3 -IB verify.py`。每个包都含中文和英文指南。

|你的目标|打开这里|
|---|---|
|看一次实际迁移|[DuoAttention](projects/duo-attention/README.zh-CN.md) 的 [代码改动](projects/duo-attention/bundle/candidate.diff)、[完整修改文件](projects/duo-attention/adapted/) 和 [数值对照](projects/duo-attention/bundle/EVALUATION.zh-CN.md)|
|复跑 C500 项目|[FAISS 向量检索](projects/faiss/README.zh-CN.md) · [LitServe 分类](projects/litserve/README.zh-CN.md) · [Optimum Quanto 解包](projects/optimum-quanto/README.zh-CN.md)|
|复跑 C550 项目|[CTranslate2 音译](projects/ctranslate2/README.zh-CN.md) · [MMagic 视频放大](projects/mmagic/README.zh-CN.md)|
|迁移自己的项目|[启动控制台](#启动控制台) · [连接算力并运行批次](docs/SSH_BATCH_WORKFLOW.md)|

其中 6 项通过独立 E2 功能验收，25 项为 C550 研究版，另有 21 项历史实验。各项结论限定于记录中的版本、输入和设备。

## 两分钟离线检查

安装 Git 和 Python 3.10 或更高版本。克隆后可离线执行，无需 Node.js、显卡或模型权重。

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot
python3 -IB projects/check.py --list
python3 -IB projects/check.py duo-attention
python3 -IB projects/check.py
```

最后一行应显示 `Verified 52 projects`。此检查核对本地文件和历史清单。要在设备上重测，请打开项目中文说明，按环境要求准备固定源码、外部权重与驱动。遇到校验失败时，先用 `git status` 检查文件改动，保留自己的工作副本，在新目录重新克隆比对。

## 启动控制台

在 Windows 安装 Node.js 20+。SSH 连接需要 OpenSSH，密码认证需要 Python 3.11+ 和 Paramiko。在仓库根目录运行以下命令。

~~~powershell
npm start
~~~

打开 <http://127.0.0.1:4173>，或双击 `启动控制台.cmd`。在「算力管理」添加 SSH 节点，核对平台指纹并连接。工具链设置可安装和验证远端 Codex 或 Claude Code，所需模型端点与凭据由使用者配置。启用 GitLink 发布时，在「研究发布」绑定账号和审核策略。连接、任务状态和发布回执保存在本机 `.data/`。 [节点工具链](docs/SSH_CODEX_BOOTSTRAP.md) · [发布器](docs/GITLINK_PUBLISHER.md)

已连接目标节点、配置发布策略后，可用界面或命令运行固定配方：

~~~powershell
node scripts/mxpilot.mjs start llama.cpp --no-open
node scripts/mxpilot.mjs status
~~~

在 Codex 或 Claude Code 的新会话中，把本仓库根目录作为工作目录，即可用同一入口。首次复跑默认进入审核。 [对话入口与常用配方](docs/CHAT_HARNESS.md)

## 迁移、发布与迭代

1. **发现与预检。** 从 GitHub 检索 Infra 仓库，或导入仓库、论文、DOI。以 60 分为初筛线，用限时预检确认上游版本、许可证、现有 MACA 支持和待补缺口。 [选题清单](docs/migration-goal/selection-20261203.md)
2. **冻结与运行。** 固定代码版本、运行环境、配方、对照和验收标准。SSH 批次执行迁移、自审和独立验收。已启动的远端任务将阶段与产物写入任务目录，重新连接后按原任务 ID 补取。当前已内置若干固定配方，新仓库需要补写构建、迁移和验收入口。 [批次与配方契约](docs/SSH_BATCH_WORKFLOW.md) · [Agent 回执约定](docs/REMOTE_AGENT_GUIDE.md)
3. **核验与发布。** 独立 v1 验收要求 ≥60 分、各维 ≥2/4、实际 MACA 代码增量和 E2/E3 实卡证据。发布器核对源码或补丁、双语文档、测试与许可证，推送后回读 GitLink 默认分支。批次验收和独立 v1 计数在台账中分别记录。 [评测模板](docs/migration-evaluation/README.md) · [独立评测与结果](https://www.gitlink.org.cn/MXPilot/mxpilot-migration-evaluation)
4. **复盘与下一轮。** 保留成功、失败、环境和对照回执。通过审核且可核对的经验进入 MacaWiki。下一次派发按设备、MACA 版本、框架与问题标签匹配经验，继续用冻结的独立测试验收。每次模型开发、修复和评审调用可记录输入、缓存输入和输出 token，推理评测用量单列。 [MacaWiki 迭代](docs/MACA_WIKI_WORKFLOW.md) · [台账与用量](docs/migration-goal/README.md)

## 成果与维护

下列命令读取工作台台账或随版本保存的 2026-12-03 快照。最新发布范围和提交请查看[公开项目目录](projects/README.zh-CN.md)。

~~~
node scripts/migration-goal-status.mjs
~~~

全新克隆可读取随版本发布的进度快照。有本地发布回执时，该命令核算本机台账，`--snapshot` 则始终显示公开快照。持续维护时在有真实回执的工作区用 `--export-public` 重新生成快照。 [公开台账快照](docs/migration-goal/public-status.json)

LitServe 修复单张 C500 的自动设备发现，FAISS 验证 C500 原生 GPU 索引检索。两项均已有独立 E2 验收与公开复跑包。 [LitServe](projects/litserve/README.zh-CN.md) · [FAISS](projects/faiss/README.zh-CN.md)

当前批次由本地 Bridge 调度。断线后续查和回收依赖重新建立 SSH 连接。本仓库提供 GitHub 发布快照，工作台内置发布器仍连接 GitLink。

~~~powershell
npm run check
npm test
npm run contract:validate
~~~

原有 Python 实验台位于 `server.py` 和 `harness/`。 [历史进展](docs/PROJECT_STATUS_20261126.md) · [知识库快照](knowledge/macawiki/README.md) · [旧版控制台](https://www.gitlink.org.cn/MXPilot/mxpilot-console)

## 使用范围

[工作台源码声明](LICENSE-CONSOLE) 适用于控制台。项目目录中的上游许可、数据说明和外部模型条款分别列在各项目中。
