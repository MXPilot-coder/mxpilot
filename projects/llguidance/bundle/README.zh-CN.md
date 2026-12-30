# LLGuidance 1.1.0 在沐曦 C500 上的实测

固定 Qwen 模型在单张沐曦 C500 上进行符合 JSON Schema 约束的贪心解码。 LLGuidance 在主机计算语法掩码，适配程序通过 mcPyTorch 将其应用到设备上的 logits。

[评测入口](evaluate_structured.py) · [实测结果](evaluation.json) · [复现说明](EVALUATION.zh-CN.md)
