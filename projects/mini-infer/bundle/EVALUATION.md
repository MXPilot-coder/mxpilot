# mini-infer · Evaluation / 评测

Single-C500 FP16 two-worker Prefill/Decode with host-staged KV for Qwen3-0.6B.

Use mcPyTorch 2.10.0+metax3.8.4.1, Transformers 4.57.3 and Accelerate. The optional colon-separated dependency paths must match that framework.

- [Source archive / 上游归档](https://codeload.github.com/psmarter/mini-infer/tar.gz/85a4bd2a2b40cf593bad325b8ea634f3e734c4a2) · SHA-256 86325db019b3b24e3a60392e67e138a70c7497e52d5e7ebed4262726d7092ad9
- [Pinned Qwen3-0.6B / 固定权重](https://huggingface.co/Qwen/Qwen3-0.6B/tree/c1899de289a04d12100db370d81485cdf75e47ca)
- [Test manifest / 测试清单](test-suite.json)
- [Raw results / 原始结果](evidence/result.json)

```sh
PATH="/opt/conda/bin:$PATH" python3 evaluate.py mini-infer --source /path/to/pinned-upstream.tar.gz --model /path/to/Qwen3-0.6B --python /path/to/mcPyTorch/python --out ./replay --dependencies /path/to/pinned/overlays
```

- Both real workers are visible on the C500.
- All six held-out outputs exactly match same-card no-cache reference.
- Each measured prefill and decode stage records a positive duration.
- Repeat the first case and match its output.
- Disable the MACA cache patch and reproduce IndexError with no successful request.

One Qwen3 revision and Transformers 4.57.3. Scope covers host-staged KV. Direct transfer, RDMA, multi-card and capacity benchmarks remain untested.
