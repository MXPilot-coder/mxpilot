# CTranslate2 C550 功能评测

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

## 测试输入

固定负载使用 OpenNMT/CTranslate2 提交 `af9cb4e85b0a25f9e8fcf743fca1d3675be4cb3f`、上游 v2 Aren 音译回归模型、C++ FP32 和贪心解码。测试集包含上游黄金输入、8 条保留输入、8 条按确定算法选出的留出输入，以及一个双样本批量输入。模型文件摘要记录在 `model-manifest.json`。

- 机器可读测试清单：[test-suite.json](test-suite.json)
- 冻结 C550 运行计划：[c550-run-plan.json](c550-run-plan.json)
- 评测脚本：[scripts/verify_result.py](scripts/verify_result.py)
- C550 原始结果：[evidence/run-20261212T184032Z/result.json](evidence/run-20261212T184032Z/result.json)

## 复跑

使用 Python 3.10 或更新版本，并准备固定提交的 CTranslate2 上游检出、递归 submodule 和上游模型 fixture。使用仓库脚本构建冻结包：

```sh
python scripts/build_c550_bundle.py --source-checkout <checkout> --out ctranslate2-c550.tar.gz
```

打包器会校验 Git 树、submodule 提交、source-tree 清单、模型摘要、runner 与运行计划摘要，以及留出 TSV。在装有 MACA 3.10.2.6 的 MetaX C550 sGPU 上执行：

```sh
bash run_c550.sh.txt ctranslate2-c550.tar.gz <remote-work-directory>
```

使用以下命令核验已保存的结果及输入输出：

```sh
python scripts/verify_result.py
```

## 通过标准

结果需通过记录的全部 21 项检查，包括源码和冻结包校验、原版 GPU 构建在 MACA 下的失败、补丁版 GPU 库成功构建并包含 `.mc_fatbin`、7 项选定上游 CPU 回归测试、黄金/参考/留出/批量输入的 CPU/GPU 输出完全一致，以及模型缺失负例。冻结的留出 TSV 必须和依据固定上游词表重新生成的提示一致。CPU fixture 必须加载 stock CPU 库，GPU fixture 必须加载补丁库。设备进程证据需显示 C550 进程使用 MACA 设备节点。

独立评审已接受限定范围的功能 E2，价值分为 61.25/100。维度分依次为使用场景 2/4、MACA 缺口 3/4、交付增量 3/4、复用范围 2/4、可维护性 2/4。

## 覆盖限制

本结果只覆盖单张 C550 sGPU 上一个小型上游音译回归模型的 C++ FP32 路径。它没有测量生产语言数据上的翻译质量、延迟、吞吐、其它 CTranslate2 模型或量化推理。该 MACA 构建中的 AWQ CUDA 入口会明确返回不可用，本轮没有测试 AWQ。E3 性能验收尚未建立。公开发布资格单独核算，并要求精确回读 GitLink 默认分支。
