# Transformers 沐曦服务评测

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md) · [测试清单](test-suite.json)

[评测脚本](../../../adapters/transformers-maca/evaluate.py)内嵌三条固定提示词，分别是算术 `3 + 4`、用英文写一句灯塔描述、用中文写一句冬天的雪。输出上限依次是 8、24、24 token。脚本还请求 `/health` 和 `/v1/models`，并检查非法模型、空消息数组。[模型清单](../../../adapters/transformers-maca/model-manifest.json)固定了 Qwen2.5-0.5B-Instruct 的版本及所需文件摘要。

```bash
MACA_HOME=/opt/maca MACA_PATH=/opt/maca /opt/conda/bin/python adapters/transformers-maca/run_trial.py \
  --model-dir /path/to/pinned-qwen --out ./transformers-evaluation
```

启动器校验模型文件，在回环地址启动服务并调用 `evaluate.py`。七项必须通过。GPU 和模型 ID 要与测试项匹配，三组贪心请求的流式和非流式文本及结束原因必须一致，算术输出为 `7`。非法模型应返回 400 或 404，空消息应返回 400 或 422。 [原始结果](attempt-20261120-02/evaluation.json)

该测试覆盖单模型、单 C500 的 HTTP 契约。并发吞吐和 CUDA 加速比未测。
