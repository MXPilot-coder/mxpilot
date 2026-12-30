# Optimum Quanto · Evaluation / 评测

C500 backend detection for INT2/INT4 unpack and Qwen3-0.6B mixed quantization.

Use mcPyTorch 2.10.0+metax3.8.4.1, Transformers 4.57.3, the upstream Quanto dependencies, Ninja and a C++ compiler.

- The replay uses the canonical git-archive gzip for the pinned commit, not GitHub codeload. Extract its contents directly into an empty source directory; no repository-name prefix is present. evaluate.py checks the archive commit and tree paths.
- The eight original prompts are fixed development baselines reused across projects. This package removes the unrelated legacy project metadata. The pinned Quanto holdout and independent suites are separate.
- [Input provenance and hashes / 输入来源与摘要](input-manifest.json)
- [Pinned Qwen3-0.6B / 固定权重](https://huggingface.co/Qwen/Qwen3-0.6B/tree/c1899de289a04d12100db370d81485cdf75e47ca)
- [Test manifest / 测试清单](test-suite.json)
- [Raw results / 原始结果](evidence/result.json)

```sh
PATH="/opt/conda/bin:$PATH" python3 evaluate.py quanto --source /path/to/pinned-upstream.tar.gz --model /path/to/Qwen3-0.6B --python /path/to/mcPyTorch/python --out ./replay
```

- Stock unpack fails to load quanto_cuda.so.
- All 256 inputs for each bit width match the reference on the device.
- Flip one packed byte and verify only its expected output position changes.
- Original and development holdout meet the mixed-profile top-five and CPU/C500 checks.
- Independent eight-prompt group meets the same quality and device gates.

Scope covers next-token logits and the device unpack path. Performance, generation quality, training and new fused kernels are outside this scope.
