# C500 上的 Transformers 模型服务试跑

使用已接入节点，通过 SSH 上传服务适配和独立 HTTP 评测脚本。远端执行 `run_trial.py`，结束后通过 SFTP 取回原始记录。输出按 `direct_ssh` 留存，后续可作为 Runner 集成的真实验收样例。[服务代码与复跑命令](../../../adapters/transformers-maca/README.md)

| 运行项 | 验收记录 |
| --- | --- |
| 模型 | Qwen/Qwen2.5-0.5B-Instruct，revision `7ae557604adf67be50417f59c2c2f167def9a775`。九个文件的字节数和 SHA-256 均匹配冻结清单。 |
| GPU | MetaX C500，MACA 3.3.0.15，mcPyTorch 2.8.0+metax3.3.0.2，Transformers 4.57.3。模型参数放置在 `cuda:0`，数据类型 FP16。 |
| 显存 | 此进程报告设备总显存 68,316,823,552 字节，约 63.63 GiB。该字段来自 mcPyTorch 设备属性。 |
| HTTP 评测 | 7/7。健康检查、模型列表、中英文与算术生成、非法模型及非法消息处理。 |
| 生成行为 | 三个请求的流式和非流式文本及终止原因完全一致。算术结果为 `7`。中英文用例都按 24 token 上限以 `length` 结束。 |
| 性能 | 只记录单次请求的客户端耗时。本轮没有 CUDA 基线和并发吞吐测量。 |

## 两次尝试

1. `attempt-20261120-01` 校验权重成功，随后在 Transformers 导入阶段失败。SSH 非交互环境下的 Triton MetaX 驱动没有解析到 MACA 安装目录。[首次结果](result.json) · [启动日志](service.log)
2. `attempt-20261120-02` 在进程作用域设置 `MACA_HOME=/opt/maca` 与 `MACA_PATH=/opt/maca` 后通过。远端使用 `/opt/conda/bin/python`，退出时释放服务进程。[执行回执](attempt-20261120-02/result.json) · [HTTP 评测原始记录](attempt-20261120-02/evaluation.json)

节点直连下载遇到 DNS 超时，最终从公开镜像下载权重。远端以清单校验所有文件，权重文件摘要与 Hugging Face 官方 revision 的 LFS SHA-256 一致。首次试验使用当前实例的预装环境，镜像 digest 未取得。[模型来源](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/tree/7ae557604adf67be50417f59c2c2f167def9a775)

本次验收覆盖 Transformers 的服务级适配和直接 SSH 回收证据。未运行 vLLM 或 SGLang，控制台派发、正式 A2A 回传及持续服务部署仍待接入。
