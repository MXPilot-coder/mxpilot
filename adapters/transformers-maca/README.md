# Transformers 推理服务的 MACA 适配

服务在 MetaX GPU 上运行 Transformers 的 Qwen2.5-0.5B-Instruct，通过 `/v1/models` 和 `/v1/chat/completions` 提供 OpenAI 兼容子集。支持文本消息、贪心解码、非流式回复和 SSE 流式回复。单进程串行处理请求，输入上限 2,048 tokens，生成上限 128 tokens。

## 在 C500 复跑

准备 [固定 Qwen revision](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/tree/7ae557604adf67be50417f59c2c2f167def9a775) 的本地目录。所需文件及 SHA-256 见 [model-manifest.json](model-manifest.json)。运行节点需具备 MACA 3.3.0.15、mcPyTorch 2.8.0+metax3.3.0.2 和 Transformers 4.57.3。

在远端切换到本目录后运行：

```bash
MACA_HOME=/opt/maca MACA_PATH=/opt/maca /opt/conda/bin/python run_trial.py \
  --model-dir /data/mxpilot/inference-transformers/qwen-7ae5576 \
  --out ./attempt-next
```

`run_trial.py` 核验模型文件摘要，在随机回环端口启动服务，调用独立的 HTTP 评测脚本并写入结果。输出目录需为新目录。试跑收尾时终止服务。节点缺少可见的 MetaX GPU 时，启动失败并记录错误。

需要手动连接 Harness 时，用同样的环境变量运行 `serve.py --model-dir <固定权重目录> --port 18085`，客户端使用 `http://127.0.0.1:18085/v1` 和 `Qwen/Qwen2.5-0.5B-Instruct`。跨机器访问可使用 SSH 本地端口转发。工具调用、结构化生成和随机采样超出此版接口范围。

[C500 试跑结果与复现记录](../../docs/trials/transformers-maca-20261120/REPORT.md)
