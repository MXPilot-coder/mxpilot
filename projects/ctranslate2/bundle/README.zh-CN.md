# CTranslate2 C550 适配复跑

[English](README.md) · [简体中文](README.zh-CN.md)

## 迁移范围

本交付固定 OpenNMT/CTranslate2 上游提交 `af9cb4e85b0a25f9e8fcf743fca1d3675be4cb3f`，在单张 MetaX C550 sGPU 上验证 C++ FP32 贪心音译路径。MACA 版本为 3.10.2.6，sGPU 配额显存为 31.25 GiB。冻结包 SHA-256 为 `1358225e684d183fa4590e484da1325231b9389e81435530e85a6ce133154fbb`。远端运行 ID 为 `ctranslate2-c550-e2-20261212-r2-20261212T184032Z-1358225e`。

未修改的上游 GPU 构建在 NVIDIA CCCL/PTX 约束处失败。补丁版共享库成功构建并包含 `.mc_fatbin`。上游黄金样本、8 条保留输入、8 条重新生成的留出输入和两项批量输入，其 CPU/GPU 输出逐字节一致。7 项选定的上游 CPU 回归测试通过。模型缺失负例返回代码 5。独立 `ldd` 回执分别确认 stock CPU 库和补丁 GPU 库，GPU 进程映射了候选库并打开 `/dev/mxcd`。冻结运行器在构建前校验自身摘要、运行计划、测试套件标签和实际留出 TSV。

独立 OpenCode R7 评审接受了限定范围的功能 E2，价值分 **61.25/100**，五维评分为 `[2, 3, 3, 2, 2]`。AWQ CUDA 入口在此 MACA 构建中显式返回不可用。本交付不包含 AWQ、其它模型、生产翻译质量或性能结论。公开包附有评测绑定、清单校验器、21 项评测套件和 R7 评审回执。GitLink 发布完成以默认分支的精确回读为准。

本项目共记录 17 次 OpenCode 开发、修复和评审调用，已知用量合计 **2,543,593 tokens**，其中缓存输入 989,056、输出 74,255。另有 5 次失败调用的用量未知。逐次回执见 [usage/README.md](usage/README.md)。

## 测试与复跑

查看[双语评测说明](EVALUATION.zh-CN.md)和 [English evaluation](EVALUATION.md)。21 项实测结果保存在 `evidence/run-20261212T184032Z/`。

Python 3.10 或更新版本可运行 `python scripts/verify_result.py` 检查已保存结果。重新构建冻结包需提供固定上游 checkout、递归 submodule 和模型 fixture：

```sh
python scripts/build_c550_bundle.py --source-checkout <checkout> --out ctranslate2-c550.tar.gz
bash run_c550.sh.txt ctranslate2-c550.tar.gz <remote-work-directory>
```

默认分支发布通过本地 Publisher 回读完整源码、补丁、评测脚本、双语文档和原始结果后，才计入公开项目目标。
