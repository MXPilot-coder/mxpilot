# MXPilot Console

Keep evidence scope explicit for both the Windows console and the original Python lab. Keep evaluators independent of candidate edits. RSI proposals need failure evidence and a regression check before promotion.

Use the local harness in [docs/CHAT_HARNESS.md](docs/CHAT_HARNESS.md) for requests to open the console, start an SSH migration, or check a migration. Report the actual batch and task IDs and use the Bridge's saved receipt for status. Keep the same task ID through reconnection.

For new migrations and historical reassessments, use [MXPilot Unified Evaluation v1](docs/MIGRATION_EVALUATION_STANDARD.md). Freeze the workload, controls and pass criteria before development, then bind independent results to that plan. Report published experiments separately from migrations that qualify for the audited project target.

Screen proposed projects before spending remote compute. Use 60/100 as the selection threshold, cite evidence for each dimension and verify the upstream, existing MACA support and proposed source delta. Start with a bounded build, import or representative preflight before full card acceptance. See [selection criteria and the first batch](docs/migration-goal/selection-20261203.md).

For the 50-project goal, follow [the release and usage workflow](docs/migration-goal/README.md). The formal value gate is at least 60/100, inclusive, with at least 2/4 in each dimension. Require independent E2 or E3 hardware acceptance and a verified public release before counting a project. Record Codex and Claude Code invocations through `scripts/record-agent-usage.py` and preserve token receipts for failed and retried runs. Use `node scripts/migration-goal-status.mjs` to check the qualified count and the per-project usage coverage.
