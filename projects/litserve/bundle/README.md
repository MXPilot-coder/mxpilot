# LitServe single-card inference on MACA

[English](README.md) · [简体中文](README.zh-CN.md)

The patch allows LitServe to discover the C500 through mcPyTorch when nvidia-smi is absent. On 24 test tickets sampled across four Banking77 intents, the classifier considered all 77 labels. CPU and C500 agreed on all labels, reached 22/24 accuracy, and showed a maximum logit error of 6.199e-6.

The measured scope is a single C500, MACA 3.3.0.15, FP32 automatic device discovery, and batched HTTP classification. The accuracy applies to this four-intent sample. CUDA performance, production throughput and multiple cards remain unmeasured.

[Upstream](https://github.com/Lightning-AI/LitServe/tree/68c4943be1eeabd18561ac6704b6043459d6fa40) · [Source patch](litserve-maca.patch) · [Evaluation and reproduction](EVALUATION.md)
