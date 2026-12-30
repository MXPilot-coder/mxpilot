# LMCache loopback KV acceptance

On one MetaX C500 with MACA 3.3.0.15, sequential vLLM-MetaX processes exchanged real Qwen3-0.6B KV state through the LMCache server on loopback TCP. The server held eight 16-token chunks in host memory. Decode loaded 128 of 130 tokens and the nine generated token IDs matched cold execution. This evaluation covers single-device correctness. Multi-node, NIXL, RDMA and performance require dedicated measurements.

在单张沐曦 C500 和 MACA 3.3.0.15 上，先后运行的 vLLM-MetaX 进程通过本机 TCP 上的 LMCache 服务交接 Qwen3-0.6B 的真实 KV 缓存。服务端在主机内存保存 8 个 16-token 分块。Decode 导入 130 个输入 token 中的 128 个，最终生成的 9 个 token 与冷运行逐项一致。此评测覆盖单卡正确性，跨节点、NIXL、RDMA 和性能需分别验证。
