# vLLM-MetaX and Qwen3 on one C500

[English](README.md) · [简体中文](README.zh-CN.md)

The trial was executed over SSH on one MetaX C500, using MACA 3.3.0.15, driver 3.8.30, Python 3.10 and mcPyTorch 2.8.0+metax3.3.0.2. The vLLM-MetaX platform selected `FLASH_ATTN`. The launch script uses FP16, one tensor-parallel rank, eager execution and a configured 2,048-token context. The model and tokenizer files match `model-manifest.json`. Weights are obtained from Hugging Face or its mirror at the pinned revision.

- vLLM core source is `vllm-project/vllm@4fd9d6a85c00ac0186aa9abbeff73fc2ac6c721e`. It was built with `VLLM_TARGET_DEVICE=empty` using the existing mcPyTorch.
- The reference source release is `MetaX-MACA/vLLM-MetaX@b12e350951d57bd20e3da50260387ba534f8ef1e`. The installed vendor wheel identifies its build as `0.12.0+g9da6d9.d20260116.maca3.3.0.15.torch2.8`. The vendor wheel and the release tag are tracked separately.
- The Bash installer verifies the vLLM source archive and the MetaX wheel hashes for vLLM-MetaX, mcoplib and FlashInfer. Arctic Inference's Python 3.10 wheel is built in the same environment with its CPU suffix-decoding extension. Its optional CUDA custom operations and vLLM plugin are outside the trial. `python-packages.json` records the packages from the fresh virtual environment used for the passing run. The runtime also inherits packages from the node's mcPyTorch image. The build-time `grpcio-tools` and the resolved runtime `protobuf` version triggered a dependency warning. The build and HTTP trial both completed. Replay the wheel build with its declared build-time protobuf pin.
- The original prompts requested number-only formatting. The model returned equations, and the first revised Chinese completion included prose and Markdown. The final fixture checks the expected answer and any operands in the numeric sequence, allowing those formatting variants. Streaming still requires an exact text match. Format following has its own test scope.
- `evaluation.json` preserves the actual responses, timing samples, generated-token counter, and the service process's memory as reported by `mx-smi`. The allocator figure includes the engine's KV cache reservation and does not measure minimum VRAM requirements.

## 中文记录

通过 SSH 在单张沐曦 C500 上执行。节点为 MACA 3.3.0.15、驱动 3.8.30、Python 3.10 和 mcPyTorch 2.8.0+metax3.3.0.2。服务选择了 `FLASH_ATTN`，使用 FP16、单张量并行 rank 和即时执行模式，上下文配置上限 2,048 token。权重和分词器按 `model-manifest.json` 校验。

Bash 安装脚本固定 vLLM 主体源码、厂商插件、mcoplib 与 FlashInfer 的摘要。厂商插件 wheel 的构建标识和上游参考标签分别记录。安装使用新虚拟环境并继承节点已有的 mcPyTorch。构建工具 `grpcio-tools` 与解析得到的运行时 `protobuf` 存在版本告警。构建及 HTTP 验收均完成，重建 wheel 时应使用脚本中的构建期版本。最初的尝试中，模型给出完整算式或带 Markdown 的说明，未通过预设格式。最终用例核验固定操作数和结果，接受这些格式，流式和非流式仍须逐字一致。`evaluation.json` 保留原始返回内容、时间、生成 token 计数和 `mx-smi` 实测显存。显存含 KV 缓存预留。
