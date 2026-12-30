# Guidance 0.2.5 在沐曦 C500 上的实测

固定 Qwen 模型在单张沐曦 C500 上进行符合 JSON Schema 约束的贪心解码。 Guidance 的 Transformers Harness 使用固定的 LLGuidance 依赖，在一张 C500 上生成 JSON。

使用 MACA 3.3.0.15、mcPyTorch 2.8.0 和 Transformers 4.57.3。按模型清单准备固定快照到 `./model`。本次记录覆盖正确性。

```sh
bash install-decode.sh.txt ./runtime guidance python
MACA_HOME=/opt/maca MACA_PATH=/opt/maca HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONPATH="$PWD/runtime" python evaluate_structured.py --project guidance --model-dir ./model --out ./evaluation.json
```

- `route_enum` · 生成 route 为允许枚举值的 JSON 对象。
- `nested_object` · 生成含嵌套布尔字段的对象。
- `count_schema` · 生成整数来自固定枚举的 JSON 对象。
- `gpu_execution` · 校验模型权重置于 C500 且显存分配为正。
