# Transformers 4.57.3 on MetaX C500

Use MACA 3.3.0.15, mcPyTorch 2.8.0 and Transformers 4.57.3. Place the pinned snapshot in `./model` as described in [model-manifest.json](model-manifest.json). This suite measures correctness.

```sh
MACA_HOME=/opt/maca MACA_PATH=/opt/maca HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 python run_trial.py --model-dir ./model --out ./trial
```

- `health` · Verify model placement and the MACA runtime.
- `models` · Verify the served model ID.
- `arithmetic` · Verify the answer and SSE parity.
- `english` · Compare streaming and standard English output.
- `chinese` · Compare streaming and standard Chinese output.
- `invalid_model` · Check the unknown model error response.
- `invalid_messages` · Check the empty message error response.
