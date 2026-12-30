# Guidance 0.2.5 在沐曦 C500 上的实测

固定 Qwen 模型在单张沐曦 C500 上进行符合 JSON Schema 约束的贪心解码。 Guidance 的 Transformers Harness 使用固定的 LLGuidance 依赖，在一张 C500 上生成 JSON。

[评测入口](evaluate_structured.py) · [实测结果](evaluation.json) · [复现说明](EVALUATION.zh-CN.md)
