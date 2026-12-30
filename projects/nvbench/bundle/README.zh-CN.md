# NVBench 的沐曦 MACA 适配

[English](README.md)

本次适配在单张 MetaX C500、MACA 3.3.0.15 和 xcore1000 工具链上验证 NVBench 的 GPU 事件计时与报告。上游固定到 [NVIDIA NVBench ee1dbedef](https://github.com/NVIDIA/nvbench/tree/ee1dbedefbf892a63244b9fa17b5c06d61188d96)，遵循 [Apache 2.0 与 LLVM 例外条款](LICENSE)。

- [构建补丁](maca-filesystem.patch) 用真实设备编译器完成 CUDA 文件系统编译、链接探针。原版配置失败的原因是 SDK 的编译器识别入口返回成功，却没有生成所需对象文件。
- [计时补丁](maca-clock.patch) 保留 GPU 事件计时，在显式 MACA 模式禁用 NVIDIA SM 时钟采样。启用降频阈值的请求会给出明确错误。
- [复跑与原始报告](EVALUATION.zh-CN.md) 覆盖干净的共享库构建、上游吞吐示例编译、两种设备拷贝尺寸、独立事件计时与错误注入。

本次范围为单卡功能验收。NVML、CUPTI、SM 时钟测量、多卡执行和 NVIDIA 性能对照均未纳入。
