# LMCache 0.3.9 · 沐曦 C500 KV 交接

[English](README.md)

在单张沐曦 C500 和 MACA 3.3.0.15 上，先后运行的 vLLM-MetaX 进程通过本机 TCP 上的 LMCache 服务交接 Qwen3-0.6B 的真实 KV 缓存。服务端在主机内存保存 8 个 16-token 分块。Decode 导入 130 个输入 token 中的 128 个，最终生成的 9 个 token 与冷运行逐项一致。此评测覆盖单卡正确性，跨节点、NIXL、RDMA 和性能需分别验证。

上游版本用于定位源码，实际执行使用沐曦发布的 `0.3.9+maca3.3.0.204` wheel。 [LMCache v0.3.9](https://github.com/LMCache/LMCache/tree/0b4c03720a3e04accfcb2283fc3c22c55581776a)

[复现与数据集](EVALUATION.zh-CN.md) · [评测代码](evaluate_lmcache.py) · [原始结果](raw-evaluation.json)
