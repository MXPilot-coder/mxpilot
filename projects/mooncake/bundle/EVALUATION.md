# Mooncake Transfer Engine on MetaX C500

The tested path copies the tensor from C500 device memory to pinned host memory, sends it over loopback TCP, and copies it back to device memory in the second process. Direct use of the source device pointer returned success with incorrect values, so this profile explicitly stages through host memory. The fixture is KV-shaped FP16 data. Multi-node, RDMA and an inference engine integration need separate evaluation.

Use Ubuntu 24.04 x86-64, MACA 3.3.0.15, MACA-enabled PyTorch on Python 3.10 and CMake. Provide C++ tools, RDMA headers and libraries for the build. The installer extracts Ubuntu dependencies inside the work directory.

```sh
export MXPILOT_CMAKE="$(command -v cmake)" MXPILOT_PYTHON="$(command -v python3)"
bash build.sh.txt ./work
work="$(realpath ./work)"
LD_LIBRARY_PATH="$work/sysroot/usr/lib/x86_64-linux-gnu:$work/build/mooncake-common:/opt/maca/lib:/opt/maca/lib64" \
PYTHONPATH="$work/build/mooncake-integration" "$MXPILOT_PYTHON" evaluate_tcp.py --host-staging --out ./raw-tcp-evaluation.json
```

- `maca_engine` · Build the pinned Mooncake extension against MACA 3.3.0.15.
- `isolated_gpu_processes` · Both independent processes operate on C500 device tensors.
- `tcp_tensor_parity` · Check the entire received 512 KiB FP16 buffer against the fixture.
- `worker_shutdown` · Both worker processes exit with code zero.
