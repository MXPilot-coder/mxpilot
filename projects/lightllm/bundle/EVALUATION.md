# LightLLM v1.1.0 single-card MACA adaptation

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

Use the same C500 vLLM-MetaX 0.12.0 Python 3.10 base environment. The run used mcPyTorch 2.8.0+metax3.3.0.2, Transformers 4.57.3, MACA 3.3.0.15, Uvicorn 0.54.0, FastAPI 0.162.5, Pydantic 2.14.4, SciPy 1.15.3, NumPy 1.26.4 and Numba 0.61.2. Set `MCPYTHON` and `MODEL_DIR` to that Python interpreter and the pinned model snapshot.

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

- The model loading PID appears as a LightLLM worker on C500.
- Four exact eight-token sequences match between serial and two-request concurrency.
- At least 95% of served token IDs appear in the CPU top three on the same prefix.
- A negative output limit returns HTTP 4xx, then a valid replay retains its original tokens.

Two clean runs passed 4/4 checks each. All four serial/concurrent sequences matched, 32/32 generated tokens were in the CPU top three, and the service recovered from a rejected output limit. The measured scope is one card, BF16, short completions and synthetic fixtures. Independent v1 E2 review, CUDA performance and multiple cards remain pending.

[Plan](plan.json) · [First run](evaluation.json) · [Repeat](evaluation-repeat.json) · [Original failure](original-shared-memory.txt)

## Public QA workload

On a single C500, BF16 Qwen2.5-1.5B-Instruct reached 8/8 exact matches on the frozen SQuAD slice. Serial and concurrent results matched, and all 33 served tokens ranked in the CPU reference top three. The service rejected an invalid request and recovered. The release includes both source patches. Independent v1 value review is pending.

[Evaluation plan](squad/plan.json) · [Measured result](squad/evaluation.json)

Use the original base environment and set SQUAD_MODEL_DIR to the pinned local model snapshot. The frozen slice adds a marked distractor to alternate prompts. Evaluation preserves answers, reference labels and input digests.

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

## Same-card upstream control

With both patches disabled on the same C500, startup fails because the prefill kernel requests 98,304 bytes against a 65,536-byte limit.

To replay the control, use the same pinned model, dependencies and command, skip patch application and use a fresh output directory.

[Exit receipt](squad/without-patches-status.json) · [Startup failure](squad/without-patches.txt) · [Submitted assessment](assessment.json)

## Independent samples and upstream attribution

The C500 and FP32 CPU greedy replay both scored 5/8 on eight additional frozen examples, with identical normalized answers. This was below the 6/8 gate. Independent review assigned 67.5 points to commit 6fdb314e.

The pinned v1.1.0 patches are a compatibility backport. Earlier upstream development already includes corresponding MetaX tile-64 and Boolean-mask changes. Those upstream binaries remain untested here. This scoped compatibility evidence does not qualify for the unified v1 count.

[Holdout plan](holdout/plan.json) · [C500 result](holdout/evaluation.json) · [CPU diagnosis](holdout/cpu-diagnostic.json) · [Independent review](holdout/independent-review.json) · [Pinned upstream evidence](holdout/upstream-provenance.json) · [PR #1198](https://github.com/ModelTC/LightLLM/pull/1198) · [PR #1335](https://github.com/ModelTC/LightLLM/pull/1335)
