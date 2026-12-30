# FAISS native retrieval on MetaX C500

[简体中文](README.zh-CN.md) · [Evaluation and replay](EVALUATION.md)

This migration enables the pinned FAISS 1.16.0 source to build with MACA 3.3.0.15 and execute native FP32 squared-L2 Flat and IVFFlat searches on one C500. The guarded patches replace CUDA-specific device utilities and use independent vote masks for the two logical 32-lane groups in a C500 wave.

The fixed upstream is `e09c72d189af70cdad6015cdd84178c80c2ca77c`, under MIT. The MetaX SDK and its compiler are prerequisite installations. This repository distributes the patches, harnesses and research output under the notices provided here. [Upstream](https://github.com/facebookresearch/faiss/tree/e09c72d189af70cdad6015cdd84178c80c2ca77c) · [License](LICENSE)

- [MACA build patch](faiss-primitives/maca-build-probe.patch)
- [Logical-lane vote fix](vote-mask/vote-mask.patch)
- [Frozen assessment](vote-mask/device-trace/assessment.json)
