# LLGuidance 1.1.0 on MetaX C500

A pinned Qwen model ran on one MetaX C500 with schema-constrained greedy decoding. LLGuidance computes the grammar bitmask on the host. The adapter applies it to device logits with mcPyTorch.

[Evaluator](evaluate_structured.py) · [Raw evaluation](evaluation.json) · [Reproduction](EVALUATION.md)
