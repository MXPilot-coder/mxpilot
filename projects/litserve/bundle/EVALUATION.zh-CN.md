# LitServe 单卡 MACA 推理服务 · 评测

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

`MCPYTHON` 为 Python 3.10，已安装 mcPyTorch 2.8.0+metax3.3.0.2、Transformers 4.57.3、FastAPI 0.162.5、Pydantic 2.14.4、PyZMQ 27.1.0、Uvicorn 0.54.0 和 PyArrow。按计划下载测试 parquet 和模型文件并设置两个环境变量。评测会核对 SHA-256，运行时需独占测试卡。

[固定计划](banking77/litserve-classifier-plan.json) · [Banking77 · PolyAI · CC BY 4.0](https://huggingface.co/datasets/PolyAI/banking77/tree/1846984189f2bc0ac51c6fc3a600fa9e1714e0c6) · [分类模型](https://huggingface.co/optimum/distilbert-base-uncased-finetuned-banking77/tree/89565753ee34239b4ab70c9c90317085cc0f4f8e)

```bash
git init upstream
git -C upstream fetch --depth 1 https://github.com/Lightning-AI/LitServe.git 68c4943be1eeabd18561ac6704b6043459d6fa40
git -C upstream checkout --detach FETCH_HEAD
test "$(git -C upstream rev-parse HEAD)" = 68c4943be1eeabd18561ac6704b6043459d6fa40
mkdir original banking77/local
git -C upstream archive HEAD | tar -x -C original
cp -a original patched
sed -i 's/\r$//' patched/src/litserve/connector.py
(cd patched && git apply ../litserve-maca.patch)
MACA_HOME=/opt/maca MACA_PATH=/opt/maca \
LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64:${LD_LIBRARY_PATH:-}" \
HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONPATH="$PWD/patched/src" \
"$MCPYTHON" banking77/evaluate-classifier.py --plan banking77/litserve-classifier-plan.json \
  --data "$BANKING77_TEST_PARQUET" --model "$CLASSIFIER_MODEL_DIR" --fixture workload.json \
  --patch litserve-maca.patch --original original/src --patched patched/src \
  --existing-evaluator evaluate.py --out banking77/local/evaluation.json
```

- **core** 核对默认设备选择、张量设备和真实 C500 进程 PID。
- **workload** 24/24 CPU 与 C500 标签一致，77 类全部 logits 误差不超过 0.03，至少答对 18/24 条，且形成异长批次。
- **negative** 隐藏 GPU 并核对 CPU 选择。拒绝缺失和空文本，随后处理有效请求。

补丁允许 LitServe 在缺少 nvidia-smi 时使用 mcPyTorch 发现 C500。Banking77 四类抽样覆盖 24 条测试工单，实际分类在全部 77 类之间选择。两端标签 24/24 一致，准确率 22/24，最大 logits 误差 6.199e-6。

验证范围为单卡 C500、MACA 3.3.0.15、FP32 自动设备发现与 HTTP 批量分类。四类抽样的准确率限于本切片。CUDA 性能、生产吞吐和多卡待测。

早期 Qwen3 提示分类的 CPU 与 C500 结果也一致，但准确率是 6/24，低于 18/24 的门槛。改用固定任务模型另跑一轮，保留原失败。

[原始结果](evaluation.json) · [失败回执](banking77/litserve-banking77-result.json) · [原 next-token 回归](next-token-evaluation.json)
