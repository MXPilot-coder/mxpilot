# Optimum Quanto · Evaluation / 评测

在单张 C500 上为 INT2/INT4 解包和 Qwen3-0.6B 混合量化提供后端适配。

采用 mcPyTorch 2.10.0+metax3.8.4.1、Transformers 4.57.3、上游 Quanto 依赖、Ninja 和 C++ 编译器。

- The replay uses the canonical git-archive gzip for the pinned commit, not GitHub codeload. Extract its contents directly into an empty source directory; no repository-name prefix is present. evaluate.py checks the archive commit and tree paths.
- The eight original prompts are fixed development baselines reused across projects. This package removes the unrelated legacy project metadata. The pinned Quanto holdout and independent suites are separate.
- [Input provenance and hashes / 输入来源与摘要](input-manifest.json)
- [Pinned Qwen3-0.6B / 固定权重](https://huggingface.co/Qwen/Qwen3-0.6B/tree/c1899de289a04d12100db370d81485cdf75e47ca)
- [Test manifest / 测试清单](test-suite.json)
- [Raw results / 原始结果](evidence/result.json)

```sh
PATH="/opt/conda/bin:$PATH" python3 evaluate.py quanto --source /path/to/pinned-upstream.tar.gz --model /path/to/Qwen3-0.6B --python /path/to/mcPyTorch/python --out ./replay
```

- 原版解包尝试加载 quanto_cuda.so 并失败。
- 每种位宽的 256 个输入均与参考一致。
- 改变一个打包字节，仅预期解包位置变化。
- 原始组与开发留出组达到混合量化和 CPU/C500 对照门槛。
- 八条独立留出达到相同质量线和设备证据要求。

覆盖下一 token logits 与设备解包路径。性能、完整生成质量、训练和新融合内核待测。
