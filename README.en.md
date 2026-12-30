# MXPilot · MetaX Migration Workbench

[简体中文](README.md) · [SSH batches](docs/SSH_BATCH_WORKFLOW.md) · [Unified Evaluation v1](docs/MIGRATION_EVALUATION_STANDARD.md) · [MacaWiki](docs/MACA_WIKI_WORKFLOW.md)

MXPilot connects a local console to MetaX compute over SSH. It runs CUDA-to-MACA migrations, collects hardware acceptance evidence, and publishes reproducible source and reports.

## Start here

**[Browse all 52 projects](projects/README.md)** · [中文目录](projects/README.zh-CN.md) · [JSON catalog](projects/catalog.json) · [GitLink release history](docs/C550-projects.en.md)

**Need one project?** Pick its ZIP in the [catalog](projects/README.md), extract it and run `python3 -IB verify.py`. Each package includes English and Chinese guides.

|Goal|Open|
|---|---|
|Inspect a migration|DuoAttention [patch](projects/duo-attention/bundle/candidate.diff), [complete modified files](projects/duo-attention/adapted/) and [numerical comparisons](projects/duo-attention/bundle/EVALUATION.md)|
|Replay on C500|[FAISS retrieval](projects/faiss/README.md) · [LitServe classification](projects/litserve/README.md) · [Optimum Quanto unpacking](projects/optimum-quanto/README.md)|
|Replay on C550|[CTranslate2 transliteration](projects/ctranslate2/README.md) · [MMagic video upscaling](projects/mmagic/README.md)|
|Migrate your own project|[Start the console](#start-the-console) · [Run an SSH batch](docs/SSH_BATCH_WORKFLOW.md)|

Six projects have independent E2 functional acceptance. The collection also contains 25 C550 research packages and 21 historical experiments. Each result applies to the version, workload and hardware in its record.

## Offline quick check

Install Git and Python 3.10 or later. After cloning, verification works without network access, Node.js, a GPU or model weights.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot
python3 -IB projects/check.py --list
python3 -IB projects/check.py duo-attention
python3 -IB projects/check.py
```

Look for `Verified 52 projects` on the last line. This checks local files and saved manifests. For a fresh hardware run, follow the project guide for pinned source, external weights and drivers. If verification fails, inspect `git status` and compare with a fresh clone in a new directory to keep your edits intact.

## Start the console

Install Node.js 20+ and OpenSSH on Windows. Password authentication also needs Python 3.11+ and Paramiko. Run the following command from the repository root.

~~~powershell
npm start
~~~

Open <http://127.0.0.1:4173>. Add an SSH node in Compute Management, verify its fingerprint with your provider, and connect. The toolchain settings can install and probe Codex or Claude Code using your model endpoint and credentials. To publish on GitLink, bind your own account and set the review policy. The Bridge stores connections, task state and publication receipts in the local `.data/` directory. [Toolchain setup](docs/SSH_CODEX_BOOTSTRAP.md) · [Publisher](docs/GITLINK_PUBLISHER.md)

After connecting a target and configuring the publication policy, run a pinned recipe from the UI or CLI:

~~~powershell
node scripts/mxpilot.mjs start llama.cpp --no-open
node scripts/mxpilot.mjs status
~~~

Use the repository root as the working directory in a new Codex or Claude Code session. The command defaults to review before publication. [CLI and recipes](docs/CHAT_HARNESS.md)

## Migrate, publish and improve

1. **Select and preflight.** Search public GitHub infrastructure projects or import a repository, paper or DOI. Screen candidates at 60 points and run a bounded preflight to verify the upstream version, license, existing MACA support and remaining gap. [Selection records](docs/migration-goal/selection-20261203.md)
2. **Freeze and run.** Pin the source, environment, recipe, controls and acceptance criteria. SSH batches run migration, self-review and independent evaluation. Started jobs write phase records and artifacts on the node. Restore the SSH connection and collect by the original task ID. New repositories need their own build, migration and acceptance recipes. [SSH batch workflow](docs/SSH_BATCH_WORKFLOW.md) · [Agent receipt contract](docs/REMOTE_AGENT_GUIDE.md)
3. **Verify and publish.** Unified v1 acceptance requires at least 60 points, at least 2/4 in every dimension, a substantive MACA change and E2 or E3 hardware evidence. The Publisher checks source or patches, bilingual documentation, tests and licenses, then reads back GitLink's default branch. The ledger records batch acceptance and independent v1 qualification separately. [Evaluation template](docs/migration-evaluation/README.md) · [Public evaluation repository](https://www.gitlink.org.cn/MXPilot/mxpilot-migration-evaluation)
4. **Review and reuse.** Keep the evaluation, environment and failure receipts. Reviewed lessons with verifiable evidence enter MacaWiki. The next task retrieves matching lessons by device, MACA version, framework and issue tags and runs its frozen tests. Record model call usage per development, repair or review attempt. Inference benchmark tokens have their own records. [MacaWiki workflow](docs/MACA_WIKI_WORKFLOW.md) · [Ledger and usage](docs/migration-goal/README.md)

## Results and maintenance

The command below reads local records or the bundled 2026-12-03 snapshot. For current release scope and commits, use the [project directory](projects/README.md).

~~~sh
node scripts/migration-goal-status.mjs
~~~

A clean clone reads the dated public snapshot. A working installation with saved publication receipts computes local status. Use `--snapshot` to read the public snapshot explicitly and `--export-public` from the working installation to generate a new one. [Public status](docs/migration-goal/public-status.json)

LitServe fixes automatic single-C500 device discovery. FAISS demonstrates native GPU index search on C500. Both have independent E2 acceptance and reproducible public releases. [LitServe](projects/litserve/README.md) · [FAISS](projects/faiss/README.md)

The local Bridge schedules current batches. Restoring receipt collection after a disconnect requires reconnecting over SSH. This repository is a GitHub release snapshot. The built-in publisher still targets GitLink.

~~~sh
npm run check
npm test
npm run contract:validate
~~~

The original Python lab remains in `server.py` and `harness/`. [Historical project status](docs/PROJECT_STATUS_20261126.en.md) · [Knowledge base snapshot](knowledge/macawiki/README.md) · [Legacy console](https://www.gitlink.org.cn/MXPilot/mxpilot-console)

## Usage terms

See the [console source notice](LICENSE-CONSOLE) for the workbench. Each project documents its upstream license and any separate data or model terms.
