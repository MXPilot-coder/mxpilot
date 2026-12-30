# Transformers MACA service evaluation

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md) · [Test manifest](test-suite.json)

The [evaluator](../../../adapters/transformers-maca/evaluate.py) contains the fixture. It sends three fixed prompts for arithmetic (`3 + 4`), an English sentence (a lighthouse) and a Chinese sentence (`用一句简短的话描述冬天的雪。`). The token caps are 8, 24 and 24. It also calls `/health` and `/v1/models`, then submits an invalid model and an empty message array. The [model manifest](../../../adapters/transformers-maca/model-manifest.json) pins the Qwen2.5-0.5B-Instruct revision and every required artifact hash.

```bash
MACA_HOME=/opt/maca MACA_PATH=/opt/maca /opt/conda/bin/python adapters/transformers-maca/run_trial.py \
  --model-dir /path/to/pinned-qwen --out ./transformers-evaluation
```

The launcher verifies the model, starts a loopback service, and runs `evaluate.py`. All seven checks must pass. The GPU and model ID must match the fixture. Greedy streaming and non-streaming text and finish reasons must match in each prompt, and the arithmetic answer is `7`. The invalid model must return 400 or 404, and empty messages must return 400 or 422. [Raw results](attempt-20261120-02/evaluation.json)

This tests the HTTP contract with one model and one C500. Concurrent throughput and CUDA speedup were outside the trial.
