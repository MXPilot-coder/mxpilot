# 真实模型与 RoPE 验收

验收日期：2026-11-16。当前代码工作目录 `/data/mxpilot`，页面 <http://127.0.0.1:8000/#assets>。

## 已实现

1. 模型资产登记、固定版本下载、后台文件校验、来源与 tokenizer 版本追踪。任务冻结资产清单，执行时重算 SHA256，复测继承原清单及输入；模型不匹配就失败。
2. Transformers 原生 Prompt Lookup 与普通 greedy 的同模型、同输入、同缓存对照，保存逐 token 输出、TTFT、TPOT、吞吐、峰值 allocated/reserved 显存、草稿提出/接受数量、分块时间戳。
3. MetaX Triton split-half RoPE 适配器：12 组边界回归与 3 组计时 shape，包含尾块、多 batch、长位置和零值。
4. 结构化 patch manifest：记录配置、候选源码/基线哈希、统一 diff、评测器哈希、上游关联和父实验。有限模板生成与通用仓库 patch 执行保持明确边界。
5. 模型资产与结果页面、下载产物、离线查看；低于基线的子任务会生成 RSI 建议，即使整体平均值高于 1。

## 模型来源与冻结条件

- 模型：`Qwen/Qwen2.5-0.5B-Instruct`，494,032,768 参数。
- 权重和 tokenizer revision：`7ae557604adf67be50417f59c2c2f167def9a775`。
- 下载入口：`https://hf-mirror.com`。官方入口在本机连接失败；来源身份为公开镜像。文件与该来源固定 revision 提供的 Git blob / LFS SHA256 核对，另计算本地 SHA256；未声称独立验证了镜像和官方源的身份等价。
- 资产：`asset-49dd69f1`，manifest SHA256 `c366aa5c81ced872a6220e4bdb76cca3e379d3bf4da4bcea98a81ddc4a23328d`。
- FP16、未量化、safetensors、`trust_remote_code=False`、纯本地加载。
- 目标环境：MetaX C500，15.25 GiB 可见显存，MACA 3.3.0.15，PyTorch 2.8.0+metax3.3.0.2，Transformers 4.57.3。
- batch 1，greedy，KV cache 开启，eager attention，seed 42，最多 48 个新 token，输入上限 256；每任务双路径预热后执行 3 次交错 A/B。

## 正式模型结果

实验 `run-1da6ba48`。所有 4 类输入、每类 3 次双路径生成的 token 完全一致。峰值 candidate allocated 约 1.063 GiB。指标为各自 3 次运行中位数。

| 输入 | 输入 / 输出 tokens | 相对速度 | 草稿接受率 | TTFT ms，基线 / 候选 | 输出 token/s，基线 / 候选 |
| --- | ---: | ---: | ---: | ---: | ---: |
| copy-en | 69 / 31 | 3.548× | 85.7% | 23.15 / 27.08 | 46.3 / 164.2 |
| code | 52 / 48 | 1.035× | 14.3% | 22.26 / 26.64 | 46.8 / 48.4 |
| qa | 45 / 48 | 0.966× | 8.8% | 23.01 / 27.60 | 45.8 / 44.3 |
| copy-zh | 83 / 48 | 0.968× | 8.3% | 22.83 / 27.31 | 46.3 / 44.9 |

整体几何平均 1.361×，复制类 1.854×，**非复制类 1.000×**。复制结果内部差异很大，因此整体均值不可用于声称通用推理加速；问答、中文复制略慢，证据保留且进入 RSI。3 次重复是小规模功能与性能探索，未做统计显著性晋级。

TTFT 从本地 generation 开始计时，到 streamer 收到首批新 token；不含加载、分词、请求排队与网络。TPOT 使用首末分块交付时间差除以输出 token 数减一；辅助解码成组交付，不应解释为每个 token 的独立 kernel 时延。时钟为同步 host wall time，包含调度和 streamer 交付开销。

[模型报告](sample-llm-report.json) · [完整模型实验产物](sample-llm-artifacts.zip)

## RoPE 结果

实验 `run-d9230c62`。12 组边界检查与 3 组固定 shape 正确性通过，几何平均相对速度 1.936×。基线是 FP32 PyTorch split-half 表达式、FP16 输出；cos/sin 双方均预计算，计时不含三角函数生成。每组 10 次预热、30 次交错 A/B。此算子尚未注入模型，不能把它的收益和模型结果相乘，也不能声称优于厂商最优融合实现。

[RoPE 报告](sample-rope-report.json) · [源码、patch、哈希及样本](sample-rope-artifacts.zip)

## 自动 Agent 与框架状态

再次真实运行固定 `gpt-6.1` 自动循环 `loop-ce8a4dde`，仍因模型网关 503 在第一轮阻塞，未替换模型。手工控制器实现和真实 GPU 测试不能算作 GPT-6.1 自主迁移成功。

vLLM-MetaX 已做固定 commit 的只读前置检查，缺少 `vllm`、`vllm-metax`、Docker/Podman。上游推荐匹配版本的厂商 Docker 镜像；当前主机未运行服务。详见 [前置检查报告](framework-preflight.json) 和 [固定版本上游说明](https://github.com/MetaX-MACA/vLLM-metax/blob/7c138f47612b71254a7e424a368fbe29d9d6cb22/README.md)。后续需把现有权重挂载到匹配驱动/MACA 的 C500 Worker，先验收单请求服务，再扩展 TTFT/TPOT 服务指标。

## 验证与使用

- 49 项 Python 回归测试通过，覆盖权重篡改、缺失分片、符号链接、冻结资产/输入复测、指标计算、patch 关联和现有流程。
- Playwright 从模型页面实际提交上述两项 GPU 实验；检查 token 一致性、RoPE 边界、下载包哈希、桌面/手机无横向溢出、无 JS 错误。见 [验收 JSON](models-browser-validation.json)。
- `python server.py --port 8000` 后打开「模型资产」，可下载固定版本或登记本机权重；ready 后提交真实对照。RoPE 也可从「新建实验」或「方法发现」提交。
- 运行数据与约 1 GB 权重只在 `runtime/`，未打包、未提交到 Git。压缩包包含源码、完整 Macawiki、离线演示与实测样例；在另一台机器启动时从空任务库开始。

交付压缩包已在独立临时目录解压，用相对 runtime 路径从空模型/任务库启动，完成 CPU 冒烟并确认全部 160 份 Macawiki 文件可用，详见 [包验证](models-package-validation.json)。
