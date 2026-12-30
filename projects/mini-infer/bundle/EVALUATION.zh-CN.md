# mini-infer · Evaluation / 评测

在单张 C500 上运行 Qwen3-0.6B FP16 双进程 Prefill/Decode，并经主机内存交接 KV。

采用 mcPyTorch 2.10.0+metax3.8.4.1、Transformers 4.57.3 和 Accelerate，可用冒号分隔传入固定依赖目录。

- [Source archive / 上游归档](https://codeload.github.com/psmarter/mini-infer/tar.gz/85a4bd2a2b40cf593bad325b8ea634f3e734c4a2) · SHA-256 86325db019b3b24e3a60392e67e138a70c7497e52d5e7ebed4262726d7092ad9
- [Pinned Qwen3-0.6B / 固定权重](https://huggingface.co/Qwen/Qwen3-0.6B/tree/c1899de289a04d12100db370d81485cdf75e47ca)
- [Test manifest / 测试清单](test-suite.json)
- [Raw results / 原始结果](evidence/result.json)

```sh
PATH="/opt/conda/bin:$PATH" python3 evaluate.py mini-infer --source /path/to/pinned-upstream.tar.gz --model /path/to/Qwen3-0.6B --python /path/to/mcPyTorch/python --out ./replay --dependencies /path/to/pinned/overlays
```

- 两个 Worker 都出现在 C500 遥测中。
- 六条留出结果与同卡无缓存参考逐字一致。
- 每条请求的 Prefill 和 Decode 耗时均为正。
- 重复第一条请求并得到相同输出。
- 关闭缓存补丁复现 IndexError，没有成功请求。

覆盖固定 Qwen3 版本和 Transformers 4.57.3 的主机中转路径。设备直传、RDMA、多卡和容量测试待测。
