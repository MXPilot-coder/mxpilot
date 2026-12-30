# NVBench · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [Evaluation and replay](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**MACA build detection, device timing and copy checks**

Tests cover two copy sizes and a corruption control with GPU event timing. NVML, CUPTI and clock sampling are outside scope.

> Independent E2 functional acceptance covers the hardware, inputs and execution path below.

## Check your copy

Install Git and Python 3.10 or later. Verification after cloning works offline without a model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/nvbench
python3 -IB verify.py
```

An `OK` line confirms the file checksums. This command does not run inference.

## Follow the experiment

|Task|Files|
|---|---|
|Implementation and replay inputs|[maca-clock.patch](bundle/maca-clock.patch) · [maca-filesystem.patch](bundle/maca-filesystem.patch) · [run-maca-build.sh.txt](bundle/run-maca-build.sh.txt) · [run-copy-benchmark.sh.txt](bundle/run-copy-benchmark.sh.txt)|
|Inputs and criteria|[test-suite.json](bundle/test-suite.json) · [EVALUATION.md](bundle/EVALUATION.md)|
|Evaluator|[evaluate.py](bundle/evaluate.py)|
|Saved result|[evaluation.json](bundle/evaluation.json)|
|Experiment notes|[README.md](bundle/README.md) · [release.json](release.json)|

## Replay on MetaX hardware

From the project directory, copy the bundle before replay so the saved evidence stays intact. Use Bash and an unused destination.

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

In this copy, follow [the evaluation guide](bundle/EVALUATION.md) to prepare the toolchain, dependencies and pinned inputs, then run the documented commands. Treat the copy as the delivery root. Obtain required external weights and vendor SDKs separately.

Upstream · [NVIDIA/nvbench @ ee1dbedefbf8](https://github.com/NVIDIA/nvbench/tree/ee1dbedefbf892a63244b9fa17b5c06d61188d96) · [Apache-2.0 WITH LLVM-exception](bundle/LICENSE)
