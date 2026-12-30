# LightLLM v1.1.0 单卡 MACA 适配

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

准备支持 C500 的同一 vLLM-MetaX 0.12.0 基础 Python 3.10 环境。实测 mcPyTorch 2.8.0+metax3.3.0.2、Transformers 4.57.3、MACA 3.3.0.15、Uvicorn 0.54.0、FastAPI 0.162.5、Pydantic 2.14.4、SciPy 1.15.3、NumPy 1.26.4 和 Numba 0.61.2。将 `MCPYTHON` 和 `MODEL_DIR` 指向 Python 可执行文件与固定模型快照。

```sh
git clone https://github.com/ModelTC/lightllm.git source
git -C source checkout --detach 0f5d0ccf98b654e77fe9b0d9de81bda19cb907ad
(cd source && git apply ../lightllm-prefill.patch ../lightllm-scatter-mask.patch)
"$MCPYTHON" -m pip install --no-deps --target lightllm-deps \
    easydict==1.13 rpyc==5.3.1 plumbum==1.8.2 atomics==1.0.3 \
    librosa==0.11.0 audioread==3.0.1 joblib==1.4.2 pooch==1.8.2 lazy_loader==0.4 \
    scikit-learn==1.6.1 threadpoolctl==3.6.0 soundfile==0.13.1 soxr==0.5.0.post1 \
    orjson==3.11.2 gunicorn==23.0.0 ujson==5.10.0
export PATH="$PWD/lightllm-deps/bin:$(dirname "$MCPYTHON"):$PATH"
export PYTHONPATH="$PWD/source:$PWD/lightllm-deps"
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64:${LD_LIBRARY_PATH:-}"
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
"$MCPYTHON" evaluate.py --source source --model "$MODEL_DIR" --plan plan.json --out output
```

- 模型加载 PID 与 C500 的 LightLLM 进程对应。
- 四条请求各 8 个生成 token，在串行和双并发模式下逐个一致。
- 至少 95% 的服务输出 token 出现在同前缀的 CPU top-3。
- 负数生成上限返回 HTTP 4xx，随后有效请求输出与原始结果一致。

新进程两轮各通过 4/4 检查。每轮 4 条串行／并发序列完全一致，32/32 个输出 token 落在 CPU top-3，拒绝非法输出上限后可继续复跑。单卡 BF16、短续写和合成样本，尚无严格 E2 评审、CUDA 性能或跨卡验收。

[计划](plan.json) · [首轮结果](evaluation.json) · [复测结果](evaluation-repeat.json) · [原失败](original-shared-memory.txt)

## 公开问答负载复验

单卡 C500 BF16 实测 Qwen2.5-1.5B-Instruct。固定 SQuAD 样本完全匹配 8/8，串并行一致，33/33 个生成 token 位于同前缀 CPU 参考 top-3。错误请求被拒绝，随后有效请求恢复。本次交付包含原两份补丁，独立 v1 价值评审待完成。

[评测计划](squad/plan.json) · [评测结果](squad/evaluation.json)

使用原基础镜像，SQUAD_MODEL_DIR 指向计划中的本地模型快照。冻结切片每隔一条加入标注的干扰段落，结果保留答案、标签和输入摘要。

~~~sh
git clone https://github.com/ModelTC/lightllm.git source
git -C source checkout --detach 0f5d0ccf98b654e77fe9b0d9de81bda19cb907ad
(cd source && git apply ../lightllm-prefill.patch ../lightllm-scatter-mask.patch)
"$MCPYTHON" -m pip install --no-deps --target lightllm-deps \
    easydict==1.13 rpyc==5.3.1 plumbum==1.8.2 atomics==1.0.3 \
    librosa==0.11.0 audioread==3.0.1 joblib==1.4.2 pooch==1.8.2 lazy_loader==0.4 \
    scikit-learn==1.6.1 threadpoolctl==3.6.0 soundfile==0.13.1 soxr==0.5.0.post1 \
    orjson==3.11.2 gunicorn==23.0.0 ujson==5.10.0
export PATH="$PWD/lightllm-deps/bin:$(dirname "$MCPYTHON"):$PATH"
export PYTHONPATH="$PWD/source:$PWD/lightllm-deps"
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64:${LD_LIBRARY_PATH:-}"
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
curl --fail --location https://rajpurkar.github.io/SQuAD-explorer/dataset/dev-v1.1.json --output squad-dev-v1.1.json
"$MCPYTHON" squad/evaluate_scope.py --source source --model "$SQUAD_MODEL_DIR" \
  --dataset squad-dev-v1.1.json --plan squad/plan.json --out squad-output
~~~

[SQuAD v1.1, Rajpurkar et al.](https://rajpurkar.github.io/SQuAD-explorer/) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [Qwen2.5-1.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct/tree/989aa7980e4cf806f80c7fef2b1adb7bc71aa306) · [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)

## 同卡上游对照

关闭两份源码补丁后，同一 C500 的 prefill 申请 98,304 字节，超出 65,536 字节上限，服务启动失败。

复跑对照时使用上述固定模型、依赖和命令，跳过应用补丁一步，并指定新的输出目录。

[退出回执](squad/without-patches-status.json) · [失败摘录](squad/without-patches.txt) · [待独立复评的评测回执](assessment.json)

## 独立样本与上游归属

八条额外冻结样本在 C500 和 FP32 CPU 贪心生成中均答对 5/8，标准化答案逐条一致，低于预设 6/8。对提交 6fdb314e 的独立价值复评为 67.5 分。

固定 v1.1.0 的补丁是兼容回移。较早的上游开发提交已有 MetaX tile 64 和掩码布尔转换的同类修改。其二进制运行仍待核验。本次交付保留兼容性证据，当前范围不进入统一 v1 正式迁移计数。

[样本计划](holdout/plan.json) · [C500 失败回执](holdout/evaluation.json) · [CPU 诊断](holdout/cpu-diagnostic.json) · [独立评审](holdout/independent-review.json) · [固定版本源码](holdout/upstream-provenance.json) · [PR #1198](https://github.com/ModelTC/LightLLM/pull/1198) · [PR #1335](https://github.com/ModelTC/LightLLM/pull/1335)
