# DeepInfer 后缀回放机制的 C500 实验 · 评测

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

`MCPYTHON` 指向 Python 3.10.10、mcPyTorch 2.8.0+metax3.3.0.2、Transformers 4.57.3 和 Safetensors 环境。`MODEL_DIR` 指向计划中固定的模型快照。权重与分词器按摘要检验。使用空输出目录及空闲 C500。

```bash
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64:${LD_LIBRARY_PATH:-}"
mkdir replay-output
"$MCPYTHON" evaluate.py prefill --plan plan.json --model "$MODEL_DIR" --out replay-output
"$MCPYTHON" evaluate.py decode --plan plan.json --model "$MODEL_DIR" --out replay-output
```

- 独立 Prefill 和 Decode 进程均在同一 C500 运行，Decode 核验所有交接文件的摘要。
- 两轮的四组固定用例均通过 full-mask 与 compact 回退对照，8 个续解码 token 一致。
- 拒绝保留窗口不足、回退越界和错误的交接摘要。

两轮各 4/4 用例通过，所有 8 个续解码 token 一致。汇总最大 logits 绝对误差 3.636e-5。1024 token 用例的 consumer 行数从 1024 降到 140，27 层 producer 不变。

使用固定的 Qwen3-0.6B 权重、FP32 与单张 C500，保留 27 层 producer，在最后一层实现 DeepInfer 的滑窗 consumer 机制。Prefill 和 Decode 通过同节点 safetensors 文件交接。官方 DeepInfer 构建入口只接受 NVIDIA 与昇腾。完整 DeepSeek 模型、跨卡通信以及性能未测。

[固定计划](plan.json) · [两轮结果](evaluation-repeat.json) · [上游预检](native-preflight.json) · [可见域公式出处](https://github.com/deepseek-ai/DeepInfer/blob/68f0edbe7f273b2465303b014a5b763b0d3643df/csrc/engine/input_metadata/prepare_tensor_input_v4.cpp)
