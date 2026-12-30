# LitServe 单卡 MACA 推理服务

[English](README.md) · [简体中文](README.zh-CN.md)

补丁允许 LitServe 在缺少 nvidia-smi 时使用 mcPyTorch 发现 C500。Banking77 四类抽样覆盖 24 条测试工单，实际分类在全部 77 类之间选择。两端标签 24/24 一致，准确率 22/24，最大 logits 误差 6.199e-6。

验证范围为单卡 C500、MACA 3.3.0.15、FP32 自动设备发现与 HTTP 批量分类。四类抽样的准确率限于本切片。CUDA 性能、生产吞吐和多卡待测。

[上游](https://github.com/Lightning-AI/LitServe/tree/68c4943be1eeabd18561ac6704b6043459d6fa40) · [源码补丁](litserve-maca.patch) · [双语评测说明](EVALUATION.zh-CN.md)
