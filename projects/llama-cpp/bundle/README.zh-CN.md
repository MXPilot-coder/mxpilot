# llama.cpp b6000 沐曦适配

[English](README.md) · [简体中文](README.zh-CN.md)

## 迁移范围

GGML 将受支持的 FP32 矩阵乘法交给 mcBLAS。固定模型的 HTTP 推理及 KV 缓存测试在沐曦 C500 上通过。

- 上游版本: [4762ad7316dcdec20016ab5985fb46a27902204d](https://github.com/ggml-org/llama.cpp/tree/4762ad7316dcdec20016ab5985fb46a27902204d)
- 评测方法、测试集与通过标准: [EVALUATION.zh-CN.md](EVALUATION.zh-CN.md)
- [migration.patch](migration.patch)
- [evaluation.json](evaluation.json)
- [evaluate.py](evaluate.py)
- [LICENSE](LICENSE)
- [ggml/src/ggml-blas/CMakeLists.txt](ggml/src/ggml-blas/CMakeLists.txt)
- [ggml/src/ggml-blas/ggml-blas.cpp](ggml/src/ggml-blas/ggml-blas.cpp)
- [ggml/src/ggml-blas/ggml-blas-maca.h](ggml/src/ggml-blas/ggml-blas-maca.h)

## 覆盖限制

注意力和逐 token 解码在 CPU 上执行。覆盖一个 GGUF 模型和两条关联提示词。完整 GPU 后端兼容性与加速比未测。

## 实际 GGUF 的单卡预填充复评

Qwen2.5-1.5B 与 SmolLM2-1.7B 的 Q4_K_M 模型在四条回归问答上均实现 CPU/C500 贪心序列一致。关闭上下文移位后两种设备路径都能拒绝超长输入并恢复。Attention 和逐 token 解码在 CPU 执行。

首次干净构建的 AMX buffer 绕过 mcBLAS。新增 x86 native/AMX 配置检查后，独立样本上两个模型均恢复 C500 派发，Qwen 通过四项，SmolLM2 一条序列因大小写差异未过严格 token 对照。保留两轮失败，独立 v1 验收仍待完成。

[Plan](qa/plan.json) · [Qwen](qa/qwen/evaluation.json) · [SmolLM2](qa/smol/evaluation.json) · [Guarded plan](qa/guard/plan.json) · [Guarded Qwen](qa/guard/qwen/evaluation.json) · [Guarded SmolLM2](qa/guard/smol/evaluation.json)
