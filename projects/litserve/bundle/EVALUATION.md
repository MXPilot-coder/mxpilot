# LitServe single-card inference on MACA · Evaluation

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

Set `MCPYTHON` to Python 3.10 with mcPyTorch 2.8.0+metax3.3.0.2, Transformers 4.57.3, FastAPI 0.162.5, Pydantic 2.14.4, PyZMQ 27.1.0, Uvicorn 0.54.0, and PyArrow. Download the test parquet and the model snapshots from the pinned plan and set the two input variables. The evaluator checks SHA-256. Use an idle, dedicated test card.

[Pinned plan](banking77/litserve-classifier-plan.json) · [Banking77 · PolyAI · CC BY 4.0](https://huggingface.co/datasets/PolyAI/banking77/tree/1846984189f2bc0ac51c6fc3a600fa9e1714e0c6) · [Classifier model](https://huggingface.co/optimum/distilbert-base-uncased-finetuned-banking77/tree/89565753ee34239b4ab70c9c90317085cc0f4f8e)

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

- **core** Verify default device selection, tensor device and the real C500 worker PID.
- **workload** Require 24/24 CPU/C500 labels to agree, all 77 raw logits within 0.03, at least 18/24 correct, and mixed-length batches.
- **negative** Hide the GPU and check CPU selection. Reject missing and empty text, then process a valid request.

The patch allows LitServe to discover the C500 through mcPyTorch when nvidia-smi is absent. On 24 test tickets sampled across four Banking77 intents, the classifier considered all 77 labels. CPU and C500 agreed on all labels, reached 22/24 accuracy, and showed a maximum logit error of 6.199e-6.

The measured scope is a single C500, MACA 3.3.0.15, FP32 automatic device discovery, and batched HTTP classification. The accuracy applies to this four-intent sample. CUDA performance, production throughput and multiple cards remain unmeasured.

The earlier Qwen3 prompt-based run also matched CPU and C500 labels but reached only 6/24 accuracy, below the 18/24 gate. We preserved that failure and froze a new run with a task-specific classifier.

[Measured results](evaluation.json) · [Failed run](banking77/litserve-banking77-result.json) · [Original next-token regression](next-token-evaluation.json)
