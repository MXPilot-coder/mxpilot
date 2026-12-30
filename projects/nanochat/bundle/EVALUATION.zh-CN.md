# NanoChat 沐曦推理适配 · 评测

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

## 测试输入

脚本以种子 212 构造两层模型，使用固定 token、分块边界 (0,3)、(3,6)、(6,7)，并执行四步贪心生成。CPU FP32 为参考。

- 机器可读测试清单: [test-suite.json](test-suite.json)
- 评测入口: [evaluate.py](evaluate.py)
- 原始结果: [evaluation.json](evaluation.json)

## 如何评测

设置 DELIVERY 与 UPSTREAM，使其指向本交付和固定 NanoChat 版本。复跑环境使用沐曦 mcPyTorch 2.8.0+metax3.3.0.2。

```sh
git -C "$UPSTREAM" apply "$DELIVERY/migration.patch"
MACA_HOME=/opt/maca MACA_PATH=/opt/maca NANOCHAT_DTYPE=float32 \
  /opt/conda/bin/python "$DELIVERY/evaluate.py" "$UPSTREAM" evaluation.json
```

## 通过标准

- `prefill_gqa_cpu_reference` — 预填充 logits 按 atol=1e-3、rtol=1e-2 与 CPU 对齐。
- `chunk_and_single_token_decode` — 缓存位置匹配分块边界，缓存 logits 达到相同容差。
- `two_sample_greedy_engine` — 两条样本的四步贪心生成均与 CPU token ID 一致。

## 覆盖限制

评测使用固定种子的微型随机权重。未覆盖预训练权重、HTTP 服务、分布式推理或对比性能。
