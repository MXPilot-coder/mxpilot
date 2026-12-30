# FAISS · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [Evaluation and replay](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**Native FP32 Flat and IVFFlat search**

The harness checks squared L2 search and logical lane vote masks. Rebuilding requires the matching MACA compiler.

> Independent E2 functional acceptance covers the hardware, inputs and execution path below.

## Check your copy

Install Git and Python 3.10 or later. Verification after cloning works offline without a model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/faiss
python3 -IB verify.py
```

An `OK` line confirms the file checksums. This command does not run inference.

## Follow the experiment

|Task|Files|
|---|---|
|Implementation and replay inputs|[faiss-primitives/maca-build-probe.patch](bundle/faiss-primitives/maca-build-probe.patch) · [vote-mask/vote-mask.patch](bundle/vote-mask/vote-mask.patch) · [replay.sh.txt](bundle/replay.sh.txt) · [vote-mask/device-trace/holdout-run-01/matrix.csv](bundle/vote-mask/device-trace/holdout-run-01/matrix.csv)|
|Inputs and criteria|[test-suite.json](bundle/test-suite.json) · [EVALUATION.md](bundle/EVALUATION.md)|
|Evaluator|[vote-mask/device-trace/check-pendigits.py](bundle/vote-mask/device-trace/check-pendigits.py)|
|Saved result|[release-replay/replay.json](bundle/release-replay/replay.json)|
|Experiment notes|[README.md](bundle/README.md) · [release.json](release.json)|

## Replay on MetaX hardware

From the project directory, copy the bundle before replay so the saved evidence stays intact. Use Bash and an unused destination.

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

In this copy, follow [the evaluation guide](bundle/EVALUATION.md) to prepare the toolchain, dependencies and pinned inputs, then run the documented commands. Treat the copy as the delivery root. Obtain required external weights and vendor SDKs separately.

Upstream · [facebookresearch/faiss @ e09c72d189af](https://github.com/facebookresearch/faiss/tree/e09c72d189af70cdad6015cdd84178c80c2ca77c) · [MIT](bundle/LICENSE)
