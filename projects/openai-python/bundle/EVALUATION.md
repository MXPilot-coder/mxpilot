# OpenAI Python 1.109.1 on MetaX C500

The client runs on the host and calls a loopback OpenAI-compatible service backed by Qwen2.5 on C500. The tested integration covers the chat-completions subset and the cases below.

Use MACA 3.3.0.15, mcPyTorch 2.8.0 and Transformers 4.57.3. Place the pinned snapshot in `./model` as described in [model-manifest.json](model-manifest.json). This suite measures correctness.

```sh
python download_model.py ./model
bash install-harness.sh.txt ./runtime openai python
MACA_HOME=/opt/maca MACA_PATH=/opt/maca HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONPATH="$PWD/runtime/packages" python evaluate_harness.py --project openai --model-dir ./model --out ./trial
```

- `model_list` · Discover the exact model through the SDK.
- `chat` · Return the expected arithmetic result from the model.
- `stream` · Compare streamed and non-streamed answers.
- `invalid_model` · Reject an unknown model through the SDK's typed error.
- `gpu_execution` · Verify that mx-smi reports VRAM for the engine's PID.
