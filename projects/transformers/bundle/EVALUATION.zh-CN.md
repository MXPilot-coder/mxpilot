# Transformers 4.57.3 在沐曦 C500 上的实测

使用 MACA 3.3.0.15、mcPyTorch 2.8.0 和 Transformers 4.57.3。按模型清单准备固定快照到 `./model`。本次记录覆盖正确性。

```sh
MACA_HOME=/opt/maca MACA_PATH=/opt/maca HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 python run_trial.py --model-dir ./model --out ./trial
```

- `health` · 校验模型显存放置和 MACA 环境。
- `models` · 校验服务模型 ID。
- `arithmetic` · 校验算术答案与 SSE 一致性。
- `english` · 比对英语请求的流式与普通输出。
- `chinese` · 比对中文请求的流式与普通输出。
- `invalid_model` · 校验未知模型的错误响应。
- `invalid_messages` · 校验空消息的错误响应。
