# NanoChat 沐曦推理适配

[English](README.md) · [简体中文](README.zh-CN.md)

## 迁移范围

迁移将可选训练 tokenizer 依赖延迟加载，并修复缓存分块首 token 的状态。C500 上三项 FP32 评测通过。

- 上游版本: [92d63d4e8bb4df75c3b71618f31ddde2378b2bcd](https://github.com/karpathy/nanochat/tree/92d63d4e8bb4df75c3b71618f31ddde2378b2bcd)
- 评测方法、测试集与通过标准: [EVALUATION.zh-CN.md](EVALUATION.zh-CN.md)
- [migration.patch](migration.patch)
- [evaluate.py](evaluate.py)
- [evaluation.json](evaluation.json)
- [LICENSE](LICENSE)
- [nanochat/gpt.py](nanochat/gpt.py)
- [nanochat/tokenizer.py](nanochat/tokenizer.py)

## 覆盖限制

评测使用固定种子的微型随机权重。未覆盖预训练权重、HTTP 服务、分布式推理或对比性能。
