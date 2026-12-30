# OpenAI Python 1.109.1 在沐曦 C500 上的实测

客户端在主机上访问回环 OpenAI 兼容服务，后端由 C500 上的 Qwen2.5 执行推理。验收覆盖 Chat Completions 子集及以下用例。

使用 MACA 3.3.0.15、mcPyTorch 2.8.0 和 Transformers 4.57.3。按模型清单准备固定快照到 `./model`。本次记录覆盖正确性。

```sh
python download_model.py ./model
bash install-harness.sh.txt ./runtime openai python
MACA_HOME=/opt/maca MACA_PATH=/opt/maca HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONPATH="$PWD/runtime/packages" python evaluate_harness.py --project openai --model-dir ./model --out ./trial
```

- `model_list` · 通过 SDK 发现固定模型。
- `chat` · 模型返回预期的算术结果。
- `stream` · 比对流式和非流式回复。
- `invalid_model` · 通过 SDK 的错误类型识别未知模型。
- `gpu_execution` · 通过 mx-smi 核验本次推理进程的显存用量。
