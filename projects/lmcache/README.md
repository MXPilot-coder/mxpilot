# LMCache · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [Evaluation and replay](bundle/EVALUATION.md) · [All projects](../README.md) · [MXPilot](../../README.en.md)

**KV handoff through a local cache server**

The MetaX wheel and loopback TCP path reused 128 tokens. All nine output IDs matched a cold run.

> Historical experiment. This release is outside the audited E2/E3 count.

## Check your copy

Install Git and Python 3.10 or later. Verification after cloning works offline without a model or GPU.

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/lmcache
python3 -IB verify.py
```

An `OK` line confirms the file checksums. This command does not run inference.

## Follow the experiment

|Task|Files|
|---|---|
|Implementation and replay inputs|[run_trial.py](bundle/run_trial.py) · [install-lmcache.sh.txt](bundle/install-lmcache.sh.txt) · [install-vllm.sh.txt](bundle/install-vllm.sh.txt) · [model-manifest.json](bundle/model-manifest.json)|
|Inputs and criteria|[test-suite.json](bundle/test-suite.json) · [EVALUATION.md](bundle/EVALUATION.md)|
|Evaluator|[evaluate_lmcache.py](bundle/evaluate_lmcache.py)|
|Saved result|[raw-evaluation.json](bundle/raw-evaluation.json)|
|Experiment notes|[README.md](bundle/README.md) · [release.json](release.json)|

## Replay on MetaX hardware

From the project directory, copy the bundle before replay so the saved evidence stays intact. Use Bash and an unused destination.

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

In this copy, follow [the evaluation guide](bundle/EVALUATION.md) to prepare the toolchain, dependencies and pinned inputs, then run the documented commands. Treat the copy as the delivery root. Obtain required external weights and vendor SDKs separately.

Upstream · [LMCache/LMCache @ 0b4c03720a3e](https://github.com/LMCache/LMCache/tree/0b4c03720a3e04accfcb2283fc3c22c55581776a) · [Apache-2.0](bundle/LICENSE)
