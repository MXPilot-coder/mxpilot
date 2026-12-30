# vectorAdd 沐曦正确性评测

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md) · [测试清单](test-suite.json)

[独立评测脚本](evaluator.cpp)生成固定的正负有限 FP32 输入，长度为 1、255、256、257、1024、65537。它调用 [vectorAdd.maca.cpp](vectorAdd.maca.cpp) 的迁移内核，逐元素对照 CPU 加法结果，同时检查设备运行时调用和同步。绝对误差上限为 `1e-6`。

在沐曦节点进入本目录，编译并运行评测器：

```bash
/opt/maca/mxgpu_llvm/bin/mxcc -x maca -offload-arch native --maca-path=/opt/maca evaluator.cpp -o vectoradd-evaluator
LD_LIBRARY_PATH=/opt/maca/lib:/opt/maca/lib64:${LD_LIBRARY_PATH:-} ./vectoradd-evaluator
```

历史实测 6/6 通过，67,330 个元素的最大绝对误差为零。输入覆盖 block 边界和多 block。NaN/Inf 和性能未测。 [固定输入与运行限制](manifest.json) · [原始输出](run_evaluator.stdout.log)
