# Instructor 1.11.3 在沐曦 C500 上的实测

客户端在主机上访问回环 OpenAI 兼容服务，后端由 C500 上的 Qwen2.5 执行推理。验收覆盖 Chat Completions 子集及以下用例。

使用 MACA 3.3.0.15、mcPyTorch 2.8.0 和 Transformers 4.57.3。按模型清单准备固定快照到 `./model`。本次记录覆盖正确性。

```sh
python download_model.py ./model
bash install-harness.sh.txt ./runtime instructor python
MACA_HOME=/opt/maca MACA_PATH=/opt/maca HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONPATH="$PWD/runtime/packages" python evaluate_harness.py --project instructor --model-dir ./model --out ./trial
```

- `typed_output` · 验证客户端将生成结果解析为预期整数。
- `usage` · 核验实测 token 用量。
- `schema_rejects_string` · 严格校验拒绝整数字段中的字符串。
- `gpu_execution` · 通过 mx-smi 核验本次推理进程的显存用量。
