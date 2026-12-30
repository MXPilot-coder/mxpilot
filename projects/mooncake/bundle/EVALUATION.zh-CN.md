# Mooncake Transfer Engine · 沐曦 C500 TCP 中转

本次路径从 C500 显存复制张量到锁页主机内存，经本机 TCP 回环发送，再复制到接收进程的显存。直接注册发送端显存指针时，调用返回成功但数据错误，因此本配方显式经过主机内存。固定输入为 KV 形状的 FP16 张量。跨节点、RDMA 和对接推理引擎需要独立验收。

环境为 Ubuntu 24.04 x86-64、MACA 3.3.0.15、支持 MACA 的 Python 3.10 PyTorch 及 CMake。节点须已安装 C++ 编译工具、RDMA 编译头文件和库。构建脚本仅在工作目录提取 Ubuntu 依赖。

```sh
export MXPILOT_CMAKE="$(command -v cmake)" MXPILOT_PYTHON="$(command -v python3)"
bash build.sh.txt ./work
work="$(realpath ./work)"
LD_LIBRARY_PATH="$work/sysroot/usr/lib/x86_64-linux-gnu:$work/build/mooncake-common:/opt/maca/lib:/opt/maca/lib64" \
PYTHONPATH="$work/build/mooncake-integration" "$MXPILOT_PYTHON" evaluate_tcp.py --host-staging --out ./raw-tcp-evaluation.json
```

- `maca_engine` · 使用 MACA 3.3.0.15 编译固定版本的 Mooncake 扩展。
- `isolated_gpu_processes` · 两个独立进程都使用 C500 显存张量。
- `tcp_tensor_parity` · 逐项校验收到的 512 KiB FP16 缓冲区。
- `worker_shutdown` · 两个进程均以退出码 0 结束。
