# LightLLM · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [Evaluation and replay](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**Prefill shared memory and Boolean scatter masks**

This is a v1.1.0 backport. The independent sample scored 5/8 on both CPU and C500, below the 6/8 threshold.

> Historical experiment. This release is outside the audited E2/E3 count.

## Check your copy

Install Git and Python 3.10 or later. Verification after cloning works offline without a model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/lightllm
python3 -IB verify.py
```

An `OK` line confirms the file checksums. This command does not run inference.

## Follow the experiment

|Task|Files|
|---|---|
|Implementation and replay inputs|[lightllm-prefill.patch](bundle/lightllm-prefill.patch) · [lightllm-scatter-mask.patch](bundle/lightllm-scatter-mask.patch) · [holdout/independent-review.json](bundle/holdout/independent-review.json) · [squad/evaluation.json](bundle/squad/evaluation.json)|
|Inputs and criteria|[test-suite.json](bundle/test-suite.json) · [EVALUATION.md](bundle/EVALUATION.md)|
|Evaluator|[squad/evaluate_scope.py](bundle/squad/evaluate_scope.py)|
|Saved result|[holdout/evaluation.json](bundle/holdout/evaluation.json)|
|Experiment notes|[README.md](bundle/README.md) · [release.json](release.json)|

## Replay on MetaX hardware

From the project directory, copy the bundle before replay so the saved evidence stays intact. Use Bash and an unused destination.

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

In this copy, follow [the evaluation guide](bundle/EVALUATION.md) to prepare the toolchain, dependencies and pinned inputs, then run the documented commands. Treat the copy as the delivery root. Obtain required external weights and vendor SDKs separately.

Upstream · [ModelTC/lightllm @ 0f5d0ccf98b6](https://github.com/ModelTC/lightllm/tree/0f5d0ccf98b654e77fe9b0d9de81bda19cb907ad) · [Apache-2.0](bundle/LICENSE)
