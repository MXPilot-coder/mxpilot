# DeepInfer bounded replay on C500 · Evaluation

[English](EVALUATION.md) · [简体中文](EVALUATION.zh-CN.md)

Set `MCPYTHON` to Python 3.10.10 with mcPyTorch 2.8.0+metax3.3.0.2, Transformers 4.57.3 and Safetensors. Set `MODEL_DIR` to the pinned snapshot in the plan. The verifier checks weight and tokenizer digests. Use an empty output directory and an idle C500.

```bash
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
export MACA_HOME=/opt/maca MACA_PATH=/opt/maca
export LD_LIBRARY_PATH="/opt/maca/lib:/opt/maca/lib64:${LD_LIBRARY_PATH:-}"
mkdir replay-output
"$MCPYTHON" evaluate.py prefill --plan plan.json --model "$MODEL_DIR" --out replay-output
"$MCPYTHON" evaluate.py decode --plan plan.json --model "$MODEL_DIR" --out replay-output
```

- Separate Prefill and Decode processes both appear on the same C500. Decode verifies all saved state hashes.
- Four frozen workloads pass full-mask versus compact replay and eight-token continuation equality on both runs.
- Reject short replay budget, out-of-bound rollback, and an incorrect state hash.

Each run passed 4/4 cases with all eight continuation tokens matching. Maximum absolute logit difference was 3.636e-5. The 1,024-token case kept 140 consumer rows. All 27 producer layers retained their original state.

This experiment keeps 27 producer layers of pinned Qwen3-0.6B and implements DeepInfer’s sliding-window consumer semantics in its final layer. It uses FP32 and a single C500, with a local safetensors handoff between two processes. The upstream build entry point accepts NVIDIA or Ascend. Full-model DeepSeek execution, cross-device transport and performance remain unmeasured.

[Frozen plan](plan.json) · [Repeat evidence](evaluation-repeat.json) · [Upstream preflight](native-preflight.json) · [Upstream visibility semantics](https://github.com/deepseek-ai/DeepInfer/blob/68f0edbe7f273b2465303b014a5b763b0d3643df/csrc/engine/input_metadata/prepare_tensor_input_v4.cpp)
