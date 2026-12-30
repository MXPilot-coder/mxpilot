# CTranslate2 · MetaX C550

[English](README.md) · [简体中文](README.zh-CN.md) · [Evaluation and replay](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**C++ FP32 greedy translation with CPU comparison**

The 21 checks cover the Aren transliteration fixture, held-out prompts, batching and a missing-model control. AWQ remains untested.

> Independent E2 functional acceptance covers the hardware, inputs and execution path below.

## Check your copy

Install Git and Python 3.10 or later. Verification after cloning works offline without a model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/ctranslate2
python3 -IB verify.py
```

An `OK` line confirms the file checksums. This command does not run inference. Check the 21 saved results with the following command and expect exit code 0.

```bash
(cd bundle && python3 -IB scripts/verify_result.py)
```

## Follow the experiment

|Task|Files|
|---|---|
|Implementation and replay inputs|[ctranslate2-maca-fp32.patch](bundle/ctranslate2-maca-fp32.patch) · [REPLAY.md](bundle/REPLAY.md) · [scripts/build_c550_bundle.py](bundle/scripts/build_c550_bundle.py) · [model-manifest.json](bundle/model-manifest.json)|
|Inputs and criteria|[test-suite.json](bundle/test-suite.json) · [EVALUATION.md](bundle/EVALUATION.md)|
|Evaluator|[scripts/verify_result.py](bundle/scripts/verify_result.py)|
|Saved result|[results/result.json](bundle/results/result.json)|
|Experiment notes|[README.md](bundle/README.md) · [release.json](release.json)|

## Replay on MetaX hardware

From the project directory, copy the bundle before replay so the saved evidence stays intact. Use Bash and an unused destination.

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

In this copy, follow [the evaluation guide](bundle/EVALUATION.md) to prepare the toolchain, dependencies and pinned inputs, then run the documented commands. Treat the copy as the delivery root. Obtain required external weights and vendor SDKs separately.

Upstream · [OpenNMT/CTranslate2 @ af9cb4e85b0a](https://github.com/OpenNMT/CTranslate2/tree/af9cb4e85b0a25f9e8fcf743fca1d3675be4cb3f) · [MIT](bundle/LICENSE)
