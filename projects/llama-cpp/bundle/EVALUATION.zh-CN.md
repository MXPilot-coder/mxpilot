# llama.cpp b6000 沐曦适配 · 评测

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

## 测试输入

评测脚本内嵌两条提示词，固定种子 42，贪心生成 10 个 token，使用单服务槽位。评测模型须与固定 SHA-256 相符。

- 机器可读测试清单: [test-suite.json](test-suite.json)
- 评测入口: [evaluate.py](evaluate.py)
- 原始结果: [evaluation.json](evaluation.json)

## 如何评测

将 DELIVERY 指向本仓库，UPSTREAM 指向固定上游提交的干净目录，MODEL 指向固定 GGUF。评测器在回环地址分别启动 CPU 与 C500 服务。

```sh
git -C "$UPSTREAM" apply "$DELIVERY/migration.patch"
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export LD_LIBRARY_PATH=/opt/maca/lib:/opt/maca/lib64:${LD_LIBRARY_PATH:-}
cmake -S "$UPSTREAM" -B "$UPSTREAM/build" -DGGML_BLAS=ON -DGGML_BLAS_VENDOR=MetaX -DGGML_CPU_REPACK=OFF -DLLAMA_CURL=OFF
cmake --build "$UPSTREAM/build" --target llama-server -j 8
mkdir -p "$PWD/llama-evaluation/artifacts"
cp "$DELIVERY/migration.patch" "$PWD/llama-evaluation/artifacts/"
python3 "$DELIVERY/evaluate.py" "$UPSTREAM/build/bin/llama-server" "$MODEL" "$PWD/llama-evaluation/artifacts"
```

## 通过标准

- `http_completion` — 两条 HTTP 请求均返回 10 个生成 token。
- `maca_prefill` — 预填充实际调用 mcBLAS SGEMM，CPU 对照调用次数为零。
- `cpu_gpu_greedy_parity` — 两条提示词的 CPU 与 MACA 贪心输出 token ID 一致。
- `kv_cache_resume` — 缓存续跑与冷跑输出一致，且缓存请求重新处理的输入 token 更少。

## 覆盖限制

注意力和逐 token 解码在 CPU 上执行。覆盖一个 GGUF 模型和两条关联提示词。完整 GPU 后端兼容性与加速比未测。

## 实际 GGUF 的单卡预填充复评

Qwen2.5-1.5B 与 SmolLM2-1.7B 的 Q4_K_M 模型在四条回归问答上均实现 CPU/C500 贪心序列一致。关闭上下文移位后两种设备路径都能拒绝超长输入并恢复。Attention 和逐 token 解码在 CPU 执行。

首次干净构建的 AMX buffer 绕过 mcBLAS。新增 x86 native/AMX 配置检查后，独立样本上两个模型均恢复 C500 派发，Qwen 通过四项，SmolLM2 一条序列因大小写差异未过严格 token 对照。保留两轮失败，独立 v1 验收仍待完成。

[Plan](qa/plan.json) · [Qwen](qa/qwen/evaluation.json) · [SmolLM2](qa/smol/evaluation.json) · [Guarded plan](qa/guard/plan.json) · [Guarded Qwen](qa/guard/qwen/evaluation.json) · [Guarded SmolLM2](qa/guard/smol/evaluation.json)

准备固定上游源码、MACA 3.3.0.15 与对应编译器。DELIVERY 指向本仓库，UPSTREAM 指向干净源码。SQUAD_FILE 和 MODEL 必须与计划摘要一致，MODEL_KEY 为 qwen 或 smol。

~~~sh
git -C "$UPSTREAM" apply "$DELIVERY/qa/guard/migration.patch"
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64:$LD_LIBRARY_PATH"
cmake -S "$UPSTREAM" -B "$UPSTREAM/build" -DGGML_BLAS=ON -DGGML_BLAS_VENDOR=MetaX -DGGML_CPU_REPACK=OFF -DGGML_NATIVE=OFF -DLLAMA_CURL=OFF -DCMAKE_BUILD_TYPE=Release
cmake --build "$UPSTREAM/build" --target llama-server -j 8
python3 "$DELIVERY/qa/guard/evaluate.py" --server "$UPSTREAM/build/bin/llama-server" --patch "$DELIVERY/qa/guard/migration.patch" --plan "$DELIVERY/qa/guard/plan.json" --dataset "$SQUAD_FILE" --model "$MODEL" --key "$MODEL_KEY" --out qa-evaluation
~~~

[SQuAD v1.1](https://rajpurkar.github.io/SQuAD-explorer/) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [Qwen2.5 GGUF](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/tree/91cad51170dc346986eccefdc2dd33a9da36ead9) · [SmolLM2 GGUF](https://huggingface.co/HuggingFaceTB/SmolLM2-1.7B-Instruct-GGUF/tree/2d4a76a30b4af41ecd395c35725ac11688d4cfe4)
