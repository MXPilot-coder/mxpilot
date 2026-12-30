# Optimum Quanto · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [Evaluation and replay](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**INT2 and INT4 unpacking and mixed quantization for Qwen3**

Each width covers 256 inputs. The Qwen3 checks compare next-token logits with CPU references. Use the specified git archive format for the upstream source.

> Independent E2 functional acceptance covers the hardware, inputs and execution path below.

## Check your copy

Install Git and Python 3.10 or later. Verification after cloning works offline without a model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/optimum-quanto
python3 -IB verify.py
```

An `OK` line confirms the file checksums. This command does not run inference.

## Follow the experiment

|Task|Files|
|---|---|
|Implementation and replay inputs|[quanto-maca.patch](bundle/quanto-maca.patch)|
|Inputs and criteria|[test-suite.json](bundle/test-suite.json) · [EVALUATION.md](bundle/EVALUATION.md)|
|Evaluator|[evaluate.py](bundle/evaluate.py)|
|Saved result|[evidence/result.json](bundle/evidence/result.json)|
|Experiment notes|[README.md](bundle/README.md) · [release.json](release.json)|

## Replay on MetaX hardware

From the project directory, copy the bundle before replay so the saved evidence stays intact. Use Bash and an unused destination.

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

In this copy, follow [the evaluation guide](bundle/EVALUATION.md) to prepare the toolchain, dependencies and pinned inputs, then run the documented commands. Treat the copy as the delivery root. Obtain required external weights and vendor SDKs separately.

Upstream · [huggingface/optimum-quanto @ d0b252b64a93](https://github.com/huggingface/optimum-quanto/tree/d0b252b64a93df68594cf8674818df509737c77b) · [Apache-2.0](bundle/LICENSE)
