# NanoChat inference on MACA · Evaluation

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

## Test inputs

The script constructs a two-layer model with random seed 212, fixed token IDs, offsets (0,3), (3,6), (6,7), and a four-step greedy prompt. CPU FP32 is the correctness reference.

- Machine-readable test manifest: [test-suite.json](test-suite.json)
- Evaluator: [evaluate.py](evaluate.py)
- Raw results: [evaluation.json](evaluation.json)

## How to evaluate

Set DELIVERY and UPSTREAM to this release and the pinned NanoChat checkout. This run used MetaX mcPyTorch 2.8.0+metax3.3.0.2.

```sh
git -C "$UPSTREAM" apply "$DELIVERY/migration.patch"
MACA_HOME=/opt/maca MACA_PATH=/opt/maca NANOCHAT_DTYPE=float32 \
  /opt/conda/bin/python "$DELIVERY/evaluate.py" "$UPSTREAM" evaluation.json
```

## Pass criteria

- `prefill_gqa_cpu_reference` — C500 prefill logits match CPU at atol=1e-3 and rtol=1e-2.
- `chunk_and_single_token_decode` — Cache positions match the sequence boundaries and cached logits meet the same tolerance.
- `two_sample_greedy_engine` — Both greedy samples produce the same four token IDs as the CPU reference.

## Coverage limits

The evaluator uses deterministic small random weights. Pretrained checkpoints, HTTP service, distributed inference and comparative performance are outside the trial.
