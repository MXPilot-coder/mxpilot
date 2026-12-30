# LightLLM v1.1.0 single-card MACA adaptation

[English](README.md) · [简体中文](README.zh-CN.md)

Unmodified LightLLM requests 98,304 bytes of prefill shared memory on a C500 with a 65,536-byte limit. The patches select a tile of 64 on MetaX and apply an explicit boolean token-scatter mask. The C500 runs the model, while LightLLM uses its CPU frequency-counter option.

Two clean runs passed 4/4 checks each. All four serial/concurrent sequences matched, 32/32 generated tokens were in the CPU top three, and the service recovered from a rejected output limit. The measured scope is one card, BF16, short completions and synthetic fixtures. Independent v1 E2 review, CUDA performance and multiple cards remain pending.

[Pinned upstream](https://github.com/ModelTC/lightllm/tree/0f5d0ccf98b654e77fe9b0d9de81bda19cb907ad) · [Evaluation and reproduction](EVALUATION.md)

## Public QA workload

On a single C500, BF16 Qwen2.5-1.5B-Instruct reached 8/8 exact matches on the frozen SQuAD slice. Serial and concurrent results matched, and all 33 served tokens ranked in the CPU reference top three. The service rejected an invalid request and recovered. The release includes both source patches. Independent v1 value review is pending.

[Evaluation plan](squad/plan.json) · [Measured result](squad/evaluation.json)

## Same-card upstream control

With both patches disabled on the same C500, startup fails because the prefill kernel requests 98,304 bytes against a 65,536-byte limit.

[Exit receipt](squad/without-patches-status.json) · [Startup failure](squad/without-patches.txt) · [Submitted assessment](assessment.json)

## Independent samples and upstream attribution

The C500 and FP32 CPU greedy replay both scored 5/8 on eight additional frozen examples, with identical normalized answers. This was below the 6/8 gate. Independent review assigned 67.5 points to commit 6fdb314e.

The pinned v1.1.0 patches are a compatibility backport. Earlier upstream development already includes corresponding MetaX tile-64 and Boolean-mask changes. Those upstream binaries remain untested here. This scoped compatibility evidence does not qualify for the unified v1 count.

[Holdout plan](holdout/plan.json) · [C500 result](holdout/evaluation.json) · [CPU diagnosis](holdout/cpu-diagnostic.json) · [Independent review](holdout/independent-review.json) · [Pinned upstream evidence](holdout/upstream-provenance.json) · [PR #1198](https://github.com/ModelTC/LightLLM/pull/1198) · [PR #1335](https://github.com/ModelTC/LightLLM/pull/1335)
