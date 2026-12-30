# SGLang-MetaX on a single C500 / 沐曦 C500 单卡适配

The deployment targets the MetaX `release/v0.5.7` commit `0900c2e1cb5cea1ef75a3e8ed31c016a51830e5a` on MACA 3.3.0.15, Python 3.10 and mcPyTorch 2.8.0+metax3.3.0.2. It uses the pinned Qwen3-0.6B snapshot in `model-manifest.json`. The installer verifies the source archive and MetaX wheel digests, applies `migration.patch`, then builds SGLang and its Python kernel wrapper. `mcoplib` supplies the compiled kernel implementation.

目标为厂商源码 `release/v0.5.7` 的固定提交 `0900c2e1cb5cea1ef75a3e8ed31c016a51830e5a`。环境为单张沐曦 C500、MACA 3.3.0.15、Python 3.10 和 mcPyTorch 2.8.0+metax3.3.0.2。安装脚本核对源码归档和厂商 wheel 摘要，然后应用补丁，分别构建 SGLang 和内核的 Python 封装。编译后的内核由 `mcoplib` 提供。

```bash
bash install.sh ./runtime
MACA_HOME=/opt/maca MACA_PATH=/opt/maca ./runtime/venv/bin/python run_trial.py \
  --model-dir ./qwen3-0.6b --out ./trial
```

Obtain the eight model files listed in `model-manifest.json` from the corresponding public snapshot. The trial verifies every file and uses a loopback API, one tensor-parallel rank, BF16 and Triton attention. It tests two fixed chat prompts, SSE, simultaneous requests, unknown-model lookup, metrics and GPU process attribution. `--deterministic` selects the engine's batch-invariance mode for a separate check.

按 `model-manifest.json` 下载并准备八个固定版本的模型文件。试跑会校验全部文件。服务仅监听回环地址，使用 BF16、单张量并行 rank 和 Triton attention。评测覆盖两条固定聊天请求、SSE、双请求并发、未知模型查询、指标和 GPU 进程证据。`--deterministic` 用于单独验证引擎的确定性模式。

The patch defers importing DeepGEMM until an FP8 path calls it and returns before importing `torchao` when quantization is unset. For deterministic mode it removes the unsupported `flatten` hint and reduces the shared-memory footprint of MACA's persistent 16-bit GEMM. The vendor branch rejects explicit FP16 model serving, although its startup warm-up still uses FP16. FP8, quantized serving, long-context performance and multi-GPU operation require separate trials.

补丁在 FP8 路径实际调用时才加载 DeepGEMM，并在未启用量化时提前返回，避免导入 `torchao`。确定性路径移除了当前 Triton 不支持的 `flatten` 选项，并下调了 MACA 16 位常驻 GEMM 的共享内存开销。该厂商分支拒绝显式 FP16 模型部署，但启动预热仍会走 FP16。FP8、量化服务、长上下文性能和多卡需要分别验证。
