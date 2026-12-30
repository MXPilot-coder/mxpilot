# NVBench on MetaX MACA

[简体中文](README.zh-CN.md)

This release ports NVBench GPU-event timing and reporting to a single MetaX C500 with MACA 3.3.0.15 and the xcore1000 toolchain. The source is [NVIDIA NVBench at ee1dbedef](https://github.com/NVIDIA/nvbench/tree/ee1dbedefbf892a63244b9fa17b5c06d61188d96), under the [Apache 2.0 License with the LLVM exception](LICENSE).

- [Build patch](maca-filesystem.patch) routes the filesystem compile-and-link test through the actual device compiler. Unmodified NVBench fails when the SDK discovery compiler returns success without creating the object.
- [Timing patch](maca-clock.patch) keeps GPU-event timing and makes NVIDIA SM clock sampling unavailable under the explicit MACA build mode. Positive throttle thresholds are rejected.
- [Reproduction and raw reports](EVALUATION.md) cover a clean shared library, the upstream throughput build, and two device-copy sizes with independent event measurements and corruption controls.

The scope excludes NVML, CUPTI, SM-frequency measurement, multi-GPU execution, and NVIDIA performance comparisons.
