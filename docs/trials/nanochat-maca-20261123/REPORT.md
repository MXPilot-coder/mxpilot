# NanoChat inference on MetaX C500

This is an inference-engine migration trial against [karpathy/nanochat at 92d63d4e](https://github.com/karpathy/nanochat/tree/92d63d4e8bb4df75c3b71618f31ddde2378b2bcd), under the MIT license. Codex CLI 0.167.2 on the remote node requested `gpt-6.1-sol` to move optional tokenizer imports into the methods that use them. The controller added a fix for multi-token decoding after an existing KV cache prefix. The latter carries the previous embedding into the first token of each new chunk.

The unmodified snapshot failed to import the inference engine because `rustbpe` was absent. The tokenizer-only patch let the engine import, then the GPU comparison exposed a chunk-boundary error of 0.0027738 at the original tolerance. The final replay applied both fixes and used the original `atol=0.001` and `rtol=0.01`.

| Check | Result |
| --- | --- |
| Grouped-query prefill against a CPU reference | Max absolute error 1.31e-8 |
| Multi-token and single-token KV-cache decode against that reference | Max absolute error 1.31e-8 |
| Two-sample greedy generation via `Engine` | Both sequences matched the CPU greedy tokens `12, 79, 25, 76` |

The replay completed on 2026-11-23 at 07:34 ET on a MetaX C500 with 68,283,269,120 bytes of GPU memory visible to mcPyTorch 2.8.0+metax3.3.0.2 (MACA 3.3.0.15). The evaluator used deterministic FP32 weights generated with seed 212, the PyTorch SDPA path and a fixed token fixture. Pretrained checkpoint loading, the HTTP server, distributed execution, optimized attention and comparative performance are outside this trial. The platform image digest was unavailable.

## Reproduce

Clone the pinned upstream revision and run the following on a matching MetaX node, using the attached files from this branch. The evaluator requires a visible C500 and fails if it cannot run on the GPU.

```sh
git -C nanochat apply /path/to/migration.patch
MACA_HOME=/opt/maca MACA_PATH=/opt/maca NANOCHAT_DTYPE=float32 \
  /opt/conda/bin/python /path/to/evaluate.py nanochat evaluation.json
```

The [patch](migration.patch), [evaluator](evaluate.py) and [GPU results](evaluation.json) are included.
