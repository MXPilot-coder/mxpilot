# FAISS 在沐曦 C500 上的原生检索

[English](README.md) · [评测和复跑](EVALUATION.zh-CN.md)

迁移补丁让固定版本的 FAISS 1.16.0 使用 MACA 3.3.0.15 在单张 C500 上构建并运行原生 FP32 平方 L2 Flat 和 IVFFlat 查询。补丁将 CUDA 特有的设备工具适配到 MACA，并分别为 C500 物理 wave 中的两个逻辑 32-lane 分组选择投票掩码。

上游固定为 `e09c72d189af70cdad6015cdd84178c80c2ca77c`，采用 MIT 许可。复跑需自行安装对应的沐曦 SDK、编译器和追踪工具。 [固定上游](https://github.com/facebookresearch/faiss/tree/e09c72d189af70cdad6015cdd84178c80c2ca77c) · [许可](LICENSE)

- [MACA 构建补丁](faiss-primitives/maca-build-probe.patch)
- [逻辑 lane 投票修复](vote-mask/vote-mask.patch)
- [冻结评测](vote-mask/device-trace/assessment.json)
