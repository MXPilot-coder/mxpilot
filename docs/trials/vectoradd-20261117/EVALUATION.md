# vectorAdd MACA correctness evaluation

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md) · [Test manifest](test-suite.json)

The [independent evaluator](evaluator.cpp) generates fixed finite positive and negative FP32 inputs with lengths 1, 255, 256, 257, 1024 and 65537. It invokes the migrated kernel in [vectorAdd.maca.cpp](vectorAdd.maca.cpp), compares each element against CPU addition, and checks the runtime calls and synchronization. The absolute error limit is `1e-6`.

From this directory on a MACA node, build and run the evaluator:

```bash
/opt/maca/mxgpu_llvm/bin/mxcc -x maca -offload-arch native --maca-path=/opt/maca evaluator.cpp -o vectoradd-evaluator
LD_LIBRARY_PATH=/opt/maca/lib:/opt/maca/lib64:${LD_LIBRARY_PATH:-} ./vectoradd-evaluator
```

The trial passed 6/6 cases, with zero maximum absolute error over 67,330 elements. The fixture covers block boundaries and multiple blocks. NaN/Inf and performance were outside this test. [Frozen input manifest and execution limits](manifest.json) · [Raw output](run_evaluator.stdout.log)
