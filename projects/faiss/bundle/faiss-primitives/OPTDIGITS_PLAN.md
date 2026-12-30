# FAISS Optdigits 实卡试验计划

任务 `faiss-c500-20261203-uci-optdigits-01`。沿用固定 FAISS 提交以及通过合成冒烟的 `maca-build-probe.patch` 和共享库。数据来自 UCI Optical Recognition of Handwritten Digits，CC BY 4.0。官方训练集 3,823 条用于建索引和 IVF 训练，官方测试集 1,797 条用于查询，64 维整数特征，最后一列标签不参与距离。 [数据与许可](https://archive.ics.uci.edu/dataset/80/optical+recognition+of+handwritten+digits)

| 输入 | SHA-256 |
| --- | --- |
| 官方 ZIP | `0d7b054fea010270e9b3f06411c654c5e59547732ad626381980baffe0a23fb0` |
| `optdigits.tra` | `e1b683cc211604fe8fd8c4417e6a69f31380e0c61d4af22e93cc21e9257ffedd` |
| `optdigits.tes` | `6ebb3d2fee246a4e99363262ddf8a00a3c41bee6014c373ed9d9216ba7f651b8` |
| `optdigits.cpp` | `2e9ceb2031394f7f489f5888bed43edace28b5f51d219ebe6aea3ea69da69228` |

同卡使用设备驻留查询和浮点 L2。`GpuIndexFlatL2` 与 8 列表 interleaved `GpuIndexIVFFlat` 的全列表查询，各有 17,970 个 Top-10 返回位置。CPU `IndexFlatL2` 为参考。等距离的 ID 可互换。每个 ID 必须有效且在行内唯一，返回距离必须与该 ID 的直接计算距离、CPU 对应排序位置的距离均在 `0.001` 以内。4 列表查询要求输出有效，按 CPU Top-10 的最远距离计的 tie-aware Recall@10 至少 0.90。负对照将全列表结果的一个 ID 改成非法值，要求结果失败且检出恰好一处无效记录。MACA SDK 固定 3.3.0.15，执行须持有共用 GPU 锁。

原版 MACA 配置和编译失败见前轮日志。此轮只主张函数正确性，保留 CUDA 性能基线和独立验收为缺测。 [测试源码](optdigits.cpp) · [远端入口](run-optdigits.sh)
