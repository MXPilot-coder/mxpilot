# Instructor 1.11.3 on MetaX C500

The client runs on the host and calls a loopback OpenAI-compatible service backed by Qwen2.5 on C500. The tested integration covers the chat-completions subset and the cases below.

Use MACA 3.3.0.15, mcPyTorch 2.8.0 and Transformers 4.57.3. Place the pinned snapshot in `./model` as described in [model-manifest.json](model-manifest.json). This suite measures correctness.

```sh
python download_model.py ./model
bash install-harness.sh.txt ./runtime instructor python
MACA_HOME=/opt/maca MACA_PATH=/opt/maca HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONPATH="$PWD/runtime/packages" python evaluate_harness.py --project instructor --model-dir ./model --out ./trial
```

- `typed_output` · Validate the generated integer in the client's typed output.
- `usage` · Verify observed token usage.
- `schema_rejects_string` · A string in the integer field fails strict validation.
- `gpu_execution` · Verify that mx-smi reports VRAM for the engine's PID.
