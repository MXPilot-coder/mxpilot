# LangChain OpenAI · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [Evaluation and replay](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**Local chat requests and streaming responses**

The client runs on the host and Qwen runs on the C500. Checks cover arithmetic, streaming parity and token usage.

> Historical experiment. This release is outside the audited E2/E3 count.

## Check your copy

Install Git and Python 3.10 or later. Verification after cloning works offline without a model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/langchain
python3 -IB verify.py
```

An `OK` line confirms the file checksums. This command does not run inference.

## Follow the experiment

|Task|Files|
|---|---|
|Implementation and replay inputs|[migration.patch](bundle/migration.patch) · [model-manifest.json](bundle/model-manifest.json) · [run_trial.py](bundle/run_trial.py)|
|Inputs and criteria|[test-suite.json](bundle/test-suite.json) · [EVALUATION.md](bundle/EVALUATION.md)|
|Evaluator|[evaluate_harness.py](bundle/evaluate_harness.py)|
|Saved result|[evaluation.json](bundle/evaluation.json)|
|Experiment notes|[README.md](bundle/README.md) · [release.json](release.json)|

## Replay on MetaX hardware

From the project directory, copy the bundle before replay so the saved evidence stays intact. Use Bash and an unused destination.

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

In this copy, follow [the evaluation guide](bundle/EVALUATION.md) to prepare the toolchain, dependencies and pinned inputs, then run the documented commands. Treat the copy as the delivery root. Obtain required external weights and vendor SDKs separately.

Upstream · [langchain-ai/langchain @ f95669aa0aee](https://github.com/langchain-ai/langchain/tree/f95669aa0aee8df05b55765a5d5ea3000fd61dfe) · [MIT](bundle/LICENSE)
