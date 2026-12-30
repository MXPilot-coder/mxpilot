# LMCache 0.3.9 KV handoff on MetaX C500

On one MetaX C500 with MACA 3.3.0.15, sequential vLLM-MetaX processes exchanged real Qwen3-0.6B KV state through the LMCache server on loopback TCP. The server held eight 16-token chunks in host memory. Decode loaded 128 of 130 tokens and the nine generated token IDs matched cold execution. This evaluation covers single-device correctness. Multi-node, NIXL, RDMA and performance require dedicated measurements.

```sh
bash install-vllm.sh.txt ./vllm-runtime
bash install-lmcache.sh.txt ./lmcache-runtime ./vllm-runtime/venv/bin/python
./vllm-runtime/venv/bin/python download_model.py ./model
MACA_HOME=/opt/maca MACA_PATH=/opt/maca LD_LIBRARY_PATH=/opt/maca/lib:/opt/maca/lib64 \
PYTHONPATH="$PWD/lmcache-runtime/wheel:$PWD/lmcache-runtime/deps" LMCACHE_TRACK_USAGE=false \
./vllm-runtime/venv/bin/python evaluate_lmcache.py --model-dir ./model --out ./trial
```

- `model_snapshot` · Verify the pinned Qwen3-0.6B weights and tokenizer hashes.
- `kv_server` · The loopback LMCache server completes eight stores and eight reads.
- `decode_import` · Decode imports 128 tokens from the cache and starts with a 130-token prompt.
- `token_parity` · The one-token Prefill result plus eight Decode tokens exactly match cold generation.
- `gpu_execution` · All three independent vLLM processes use the MetaX backend and allocate GPU memory.
