# LMCache 0.3.9 KV handoff on MetaX C500

[简体中文](README.zh-CN.md)

On one MetaX C500 with MACA 3.3.0.15, sequential vLLM-MetaX processes exchanged real Qwen3-0.6B KV state through the LMCache server on loopback TCP. The server held eight 16-token chunks in host memory. Decode loaded 128 of 130 tokens and the nine generated token IDs matched cold execution. This evaluation covers single-device correctness. Multi-node, NIXL, RDMA and performance require dedicated measurements.

The linked tag identifies the upstream release. The runtime uses the MetaX vendor wheel `0.3.9+maca3.3.0.204`. [LMCache v0.3.9](https://github.com/LMCache/LMCache/tree/0b4c03720a3e04accfcb2283fc3c22c55581776a)

[Reproduction and fixture](EVALUATION.md) · [Evaluator](evaluate_lmcache.py) · [Raw result](raw-evaluation.json)
