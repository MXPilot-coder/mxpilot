# LitServe · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [Evaluation and replay](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**Automatic device discovery and batched Banking77 classification**

CPU and C500 predictions agreed on all 24 tickets. The classifier got 22 right on this four-intent sample.

> Independent E2 functional acceptance covers the hardware, inputs and execution path below.

## Check your copy

Install Git and Python 3.10 or later. Verification after cloning works offline without a model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/litserve
python3 -IB verify.py
```

An `OK` line confirms the file checksums. This command does not run inference.

## Follow the experiment

|Task|Files|
|---|---|
|Implementation and replay inputs|[litserve-maca.patch](bundle/litserve-maca.patch) · [banking77/litserve-classifier-plan.json](bundle/banking77/litserve-classifier-plan.json)|
|Inputs and criteria|[test-suite.json](bundle/test-suite.json) · [EVALUATION.md](bundle/EVALUATION.md)|
|Evaluator|[banking77/evaluate-classifier.py](bundle/banking77/evaluate-classifier.py)|
|Saved result|[evaluation.json](bundle/evaluation.json)|
|Experiment notes|[README.md](bundle/README.md) · [release.json](release.json)|

## Replay on MetaX hardware

From the project directory, copy the bundle before replay so the saved evidence stays intact. Use Bash and an unused destination.

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

In this copy, follow [the evaluation guide](bundle/EVALUATION.md) to prepare the toolchain, dependencies and pinned inputs, then run the documented commands. Treat the copy as the delivery root. Obtain required external weights and vendor SDKs separately.

Upstream · [Lightning-AI/LitServe @ 68c4943be1ee](https://github.com/Lightning-AI/LitServe/tree/68c4943be1eeabd18561ac6704b6043459d6fa40) · [Apache-2.0](bundle/LICENSE)
