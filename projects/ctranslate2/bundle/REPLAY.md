# CTranslate2 · 离线核验 / Offline verification

在仓库根目录用 Python 3.10+ 运行以下命令。只读已保存的记录，无需显卡、模型或网络。

From the repository root, use Python 3.10+ to check the saved results offline. No GPU or model download is needed.

```bash
python3 -IB scripts/verify_result.py
```

成功时退出码为 0，JSON 中 `passed` 为 true，`errors` 为空，21 项记录均通过。要在 C550 上重新构建并推理，见[中文评测](EVALUATION.zh-CN.md)和[构建器](scripts/build_c550_bundle.py)。

Expect exit code 0, `passed` set to true, an empty `errors` list and 21 successful checks. See the [evaluation guide](EVALUATION.md) for the hardware replay.

| 验证器读取的路径 / Required path | 内容相同的原文件 / Original file | Bytes |
|---|---|---:|
| [run_c550.sh.txt](run_c550.sh.txt) | [run.sh](run.sh) | 24,858 |
| [results/holdout-input.tsv](results/holdout-input.tsv) | [holdout.tsv](holdout.tsv) | 24 |

两个路径按原始字节补齐，见[补充清单](replay-supplement.json)。保留原发布清单及双语说明。不要对 TSV 做 Unicode 规范化或换行转换。本次只恢复复核入口，没有新增推理结果。历史 r3 内部交付归档仍与公开版有差异。

The [supplement](replay-supplement.json) records two byte-identical copies. Preserve the TSV encoding and line endings. The original public manifests remain intact. This repair adds no new inference run. The public release does not contain every internal r3 build artifact.
