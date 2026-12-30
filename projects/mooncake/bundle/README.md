# Mooncake Transfer Engine on MetaX C500

[简体中文](README.zh-CN.md)

Pinned source [3e626f202eeeabf6ee542f43f07e2e9b1f43068b](https://github.com/MetaX-MACA/Mooncake/tree/3e626f202eeeabf6ee542f43f07e2e9b1f43068b). All 524,288 bytes matched the expected buffer in the C500 trial.

The tested path copies the tensor from C500 device memory to pinned host memory, sends it over loopback TCP, and copies it back to device memory in the second process. Direct use of the source device pointer returned success with incorrect values, so this profile explicitly stages through host memory. The fixture is KV-shaped FP16 data. Multi-node, RDMA and an inference engine integration need separate evaluation.

[Evaluation and reproduction](EVALUATION.md) · [Evaluator](evaluate_tcp.py) · [Raw result](raw-tcp-evaluation.json)
