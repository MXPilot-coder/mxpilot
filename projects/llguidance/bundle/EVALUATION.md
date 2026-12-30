# LLGuidance 1.1.0 on MetaX C500

A pinned Qwen model ran on one MetaX C500 with schema-constrained greedy decoding. LLGuidance computes the grammar bitmask on the host. The adapter applies it to device logits with mcPyTorch.

Use MACA 3.3.0.15, mcPyTorch 2.8.0 and Transformers 4.57.3. Place the pinned snapshot in `./model` as described in [model-manifest.json](model-manifest.json). This suite measures correctness.

```sh
bash install-decode.sh.txt ./runtime llguidance python
MACA_HOME=/opt/maca MACA_PATH=/opt/maca HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONPATH="$PWD/runtime" python evaluate_structured.py --project llguidance --model-dir ./model --out ./evaluation.json
```

- `route_enum` · Generate a JSON object whose route is a permitted enum value.
- `nested_object` · Generate an object with a nested boolean field.
- `count_schema` · Generate a JSON object with an integer from the fixed enum.
- `gpu_execution` · Verify that model weights are on C500 and GPU allocation is positive.
