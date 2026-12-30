# FAISS C500 功能评测

[English](EVALUATION.md)

## 实测结果

| 负载 | 单张 C500 的检查结果 |
| --- | --- |
| Optdigits，1,797 条查询 | Flat 和全列表 IVFFlat 各通过 17,970 个排名位置。四列表 IVFFlat 的 Recall@10 为 99.7218%。 |
| Pendigits，513 条独立选定查询 | Flat、interleaved IVF 和 noninterleaved IVF 共 18 个配置，通过 203,148 个排名位置。 |
| 负对照 | Optdigits 检出一个故意篡改的 ID。纯 CPU 查询的数值正确，设备路径检查仍按预期拒绝。 |

Optdigits 的 trace 记录了 `l2SelectMinK`、`ivfInterleavedScan` 和 `ivfInterleavedScan2` 内核完成事件。Pendigits 使用整数穷举参考，覆盖 K=1、32、33 以及 513 或 256/256/1 的查询分批。关闭 interleaved 布局的对照复用同一份 CPU 训练索引和列表分配。 [测试清单](test-suite.json) · [测试矩阵](vote-mask/device-trace/holdout-run-01/matrix.csv) · [设备 trace 摘要](vote-mask/device-trace/run-03/device.json) · [数据来源与署名](NOTICE.txt)

交付物含全部配置的摘要、K=33 尾批的 Flat 和 interleaved IVF 完整排名、对应 Flat 原始 trace 和原始证据摘要清单。复跑会为每项配置生成新的逐查询结果和设备 trace。 [Flat 逐行输出](vote-mask/device-trace/holdout-run-01/flat-k33-b256/results.csv) · [IVF 逐行输出](vote-mask/device-trace/holdout-run-01/interleaved-k33-b256/results.csv) · [原始摘要清单](vote-mask/device-trace/holdout-run-01/evidence.sha256.txt)

## 复跑

准备固定提交的 Git 对象、官方 Optdigits ZIP 和官方 Pendigits 的训练及测试文件。目标环境为单张 C500，使用 `/opt/maca` 下的 MACA 3.3.0.15、cu-bridge、mcTracer、CMake 3.31、C++20 主机编译器、带 LAPACK 的 OpenBLAS、带 NumPy 的 Python 3、git 和 flock。独立测试节点需事先建立 MXPilot 的共享 GPU 锁。指定一个尚不存在的输出目录。

~~~sh
bash replay.sh.txt "$OUT" "$UPSTREAM_GIT" "$OPTDIGITS_ZIP" "$PENDIGITS_TRAIN" "$PENDIGITS_TEST"
~~~

Pendigits 文件沿用官方名称 `pendigits.tra` 和 `pendigits.tes`。脚本校验文件摘要、重建冻结的测试输入与 CPU 整数参考，再运行固定的设备评测入口。 [复跑脚本](replay.sh.txt) · [独立评审计划](vote-mask/device-trace/holdout-design.json) · [固定输入摘要](vote-mask/device-trace/holdout-fixture.json)

## 实测范围

结论限于对应 SDK 下、单张 C500 的原生 FP32 L2 检索功能。NVIDIA 性能基线、跨卡、FP16、PQ 正确性与生产服务负载尚无实测对照。
