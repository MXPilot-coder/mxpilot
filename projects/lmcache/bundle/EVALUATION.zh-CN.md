# LMCache 0.3.9 · 沐曦 C500 KV 交接

在单张沐曦 C500 和 MACA 3.3.0.15 上，先后运行的 vLLM-MetaX 进程通过本机 TCP 上的 LMCache 服务交接 Qwen3-0.6B 的真实 KV 缓存。服务端在主机内存保存 8 个 16-token 分块。Decode 导入 130 个输入 token 中的 128 个，最终生成的 9 个 token 与冷运行逐项一致。此评测覆盖单卡正确性，跨节点、NIXL、RDMA 和性能需分别验证。

```sh
bash install-vllm.sh.txt ./vllm-runtime
bash install-lmcache.sh.txt ./lmcache-runtime ./vllm-runtime/venv/bin/python
./vllm-runtime/venv/bin/python download_model.py ./model
MACA_HOME=/opt/maca MACA_PATH=/opt/maca LD_LIBRARY_PATH=/opt/maca/lib:/opt/maca/lib64 \
PYTHONPATH="$PWD/lmcache-runtime/wheel:$PWD/lmcache-runtime/deps" LMCACHE_TRACK_USAGE=false \
./vllm-runtime/venv/bin/python evaluate_lmcache.py --model-dir ./model --out ./trial
```

- `model_snapshot` · 校验固定 Qwen3-0.6B 权重、分词器与配置摘要。
- `kv_server` · LMCache 回环服务完成 8 次写入和 8 次读取。
- `decode_import` · Decode 在 130 个输入 token 中导入 128 个已缓存 token。
- `token_parity` · Prefill 的首个 token 与 Decode 的八个 token 拼接后，逐项匹配冷运行。
- `gpu_execution` · 三次独立 vLLM 进程均使用沐曦后端并实际占用显存。
