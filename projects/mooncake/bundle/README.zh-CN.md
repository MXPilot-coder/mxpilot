# Mooncake Transfer Engine · 沐曦 C500 TCP 中转

[English](README.md)

固定上游源码 [3e626f202eeeabf6ee542f43f07e2e9b1f43068b](https://github.com/MetaX-MACA/Mooncake/tree/3e626f202eeeabf6ee542f43f07e2e9b1f43068b)。实测 524288 字节，接收值全部一致。

本次路径从 C500 显存复制张量到锁页主机内存，经本机 TCP 回环发送，再复制到接收进程的显存。直接注册发送端显存指针时，调用返回成功但数据错误，因此本配方显式经过主机内存。固定输入为 KV 形状的 FP16 张量。跨节点、RDMA 和对接推理引擎需要独立验收。

[评测与复现](EVALUATION.zh-CN.md) · [验收脚本](evaluate_tcp.py) · [原始实测](raw-tcp-evaluation.json)
