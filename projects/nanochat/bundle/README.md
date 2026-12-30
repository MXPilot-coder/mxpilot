# NanoChat inference on MACA

[English](README.md) · [简体中文](README.zh-CN.md)

## Migration scope

The migration separates optional training tokenizer dependencies and corrects the first token of a cached decode chunk. Three FP32 checks passed on a C500.

- Pinned upstream: [92d63d4e8bb4df75c3b71618f31ddde2378b2bcd](https://github.com/karpathy/nanochat/tree/92d63d4e8bb4df75c3b71618f31ddde2378b2bcd)
- Evaluation, test fixtures and pass criteria: [EVALUATION.md](EVALUATION.md)
- [migration.patch](migration.patch)
- [evaluate.py](evaluate.py)
- [evaluation.json](evaluation.json)
- [LICENSE](LICENSE)
- [nanochat/gpt.py](nanochat/gpt.py)
- [nanochat/tokenizer.py](nanochat/tokenizer.py)

## Coverage limits

The evaluator uses deterministic small random weights. Pretrained checkpoints, HTTP service, distributed inference and comparative performance are outside the trial.
