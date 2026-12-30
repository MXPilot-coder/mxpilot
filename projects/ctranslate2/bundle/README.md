# CTranslate2 C550 replay 2

This trial re-runs OpenNMT/CTranslate2 commit `af9cb4e85b0a25f9e8fcf743fca1d3675be4cb3f` on a MetaX C550 sGPU. The frozen package SHA-256 is `1358225e684d183fa4590e484da1325231b9389e81435530e85a6ce133154fbb`. Remote attempt `ctranslate2-c550-e2-20261212-r2-20261212T184032Z-1358225e` used MACA 3.10.2.6 and a 31.25 GiB sGPU allocation.

The run passed all 21 recorded checks. The unmodified upstream GPU build failed at NVIDIA CCCL/PTX constraints. The patched shared library built with an `.mc_fatbin` section. The upstream golden case, eight preserved inputs, eight regenerated holdout inputs and two-item batch produced byte-identical CPU/GPU outputs. The holdout verifier compared the regenerated prompts directly with the executed `holdout.tsv`. Seven selected upstream CPU tests passed. The missing-model control returned code 5. Separate `ldd` records identify the stock CPU library and patched GPU library. The live GPU process mapped the candidate library and opened `/dev/mxcd`.

The runner verifies its own executing SHA-256 against the packaged copy, verifies the exact runtime-plan digest, confirms the test-suite and plan labels, and checks the generated holdout against the TSV before building. The raw result records the exact bundle, runtime plan, runner and test-suite digests.

## Scope and limitations

Acceptance is limited to C++ FP32 greedy translation with the upstream v2 Aren transliteration regression model on one C550. This is a bounded compatibility result. It does not measure latency or throughput, and it does not establish general CTranslate2 model coverage or quantized inference support.

The migration patch changes 17 files. Its AWQ CUDA paths explicitly return an unsupported error on MACA. AWQ behavior is outside this trial and was not tested. Independent review R7 accepted functional E2 at 61.25/100 with dimension scores `[2, 3, 3, 2, 2]`. The release includes the assessment binding, manifest verifier, 21-check evaluation suite and R7 review receipt. Public release completion is gated on exact GitLink default-branch readback.

The project has 17 recorded OpenCode development, repair and review invocations. Known usage totals 2,543,593 tokens, including 989,056 cached input and 74,255 output tokens. Five failed invocations have unknown usage. Per-run receipts are in [`usage/`](usage/README.md).

## Reproduction

The deliverable includes `scripts/build_c550_bundle.py`, which rebuilds the frozen package from an exact upstream checkout, initialized pinned submodules and the upstream model fixture. It verifies the pinned Git tree and source entries, fixed model asset hashes, runner/plan/test-suite digests and the generated holdout TSV. Run `python scripts/verify_result.py` to check the published result and CPU/GPU outputs. On a C550 with MACA 3.10.2.6, run `bash run_c550.sh.txt <bundle.tar.gz> <remote-work-directory>`.

## 中文摘要

本轮在 MetaX C550 sGPU 上复跑 OpenNMT/CTranslate2 固定提交 `af9cb4e85b0a25f9e8fcf743fca1d3675be4cb3f`。冻结包 SHA-256 为 `1358225e684d183fa4590e484da1325231b9389e81435530e85a6ce133154fbb`。远端运行 ID 为 `ctranslate2-c550-e2-20261212-r2-20261212T184032Z-1358225e`，环境为 MACA 3.10.2.6，sGPU 配额显存 31.25 GiB。

本轮记录的 21 项检查全部通过。未修改的上游 GPU 构建在 NVIDIA CCCL/PTX 约束处失败。补丁版共享库成功构建并包含 `.mc_fatbin`。上游黄金样本、8 条原有输入、8 条重新生成的留出输入和两项批量输入，CPU/GPU 输出逐字节一致。留出校验器将重新生成的提示与实际执行的 `holdout.tsv` 直接比较。7 项选定的上游 CPU 回归测试通过。缺失模型负例返回代码 5。独立 `ldd` 回执分别确认 stock CPU 库和补丁 GPU 库。GPU 进程映射了候选库并打开 `/dev/mxcd`。

运行器在构建前校验执行中的脚本与包内脚本摘要、运行计划摘要、评测套件与计划标签，以及留出提示与实际 TSV。原始结果绑定实际冻结包、计划、运行器和评测套件摘要。

本验收仅覆盖单张 C550 上的 C++ FP32 贪心音译路径。它不包含延迟、吞吐、其他 CTranslate2 模型或量化推理结论。迁移补丁改动 17 个文件，其中 AWQ CUDA 路径在 MACA 下显式返回不支持错误，本轮未测试 AWQ。R7 独立复核以 61.25/100 接受功能 E2，维度分为 `[2, 3, 3, 2, 2]`。发布包包含评测绑定、清单校验器、21 项评测套件和 R7 评审回执。GitLink 发布完成以默认分支精确回读为准。

项目共记录 17 次 OpenCode 开发、修复和评审调用，已知用量合计 2,543,593 tokens，其中缓存输入 989,056、输出 74,255。另有 5 次失败调用的用量未知。逐次回执见 [`usage/`](usage/README.md)。
