# 沐曦项目目录

[简体中文](README.zh-CN.md) · [English](README.md) · [MXPilot](../README.md) · [JSON](catalog.json)

按要解决的问题选择项目。点击项目名查看源码和用法，点击「评测」查看环境、输入和复跑命令。设备列是原始测试环境。

## 三个起点

- **无需显卡**。打开 [DuoAttention](duo-attention/README.zh-CN.md)，查看完整修改文件和逐项数值。
- **有 C500**。从 [LitServe 分类](litserve/README.zh-CN.md) 或 [FAISS 检索](faiss/README.zh-CN.md) 的独立评测开始。
- **有 C550**。先用 [CTranslate2](ctranslate2/README.zh-CN.md) 复核 21 项记录，再查看如何构建和运行音译用例。

在仓库根目录使用 Python 3.10+。以下命令仅读取本地文件。

```bash
python3 -IB projects/check.py --list
python3 -IB projects/check.py --e2
python3 -IB projects/check.py --device C550
python3 -IB projects/check.py duo-attention
python3 -IB projects/check.py
```

## 如何理解结果

52 个项目中，6 个通过统一的独立 E2 验收。其余为 25 个 C550 研究版和 21 个历史实验。没有新增 E3 结论。

本机独立样本表示额外输入复核，配对表示原版与补丁均复跑，开发复跑表示开发阶段重复测试。查看每项限制后再决定是否适用。离线校验只核对交付文件，实卡复跑需匹配驱动、SDK、测试输入和模型。

独立 E2 项目 · [mini-infer](mini-infer/README.zh-CN.md) · [Optimum Quanto](optimum-quanto/README.zh-CN.md) · [LitServe](litserve/README.zh-CN.md) · [CTranslate2](ctranslate2/README.zh-CN.md) · [FAISS](faiss/README.zh-CN.md) · [NVBench](nvbench/README.zh-CN.md)

## 注意力与 KV 缓存 (9)

|项目|功能|设备|证据|复现|
|---|---|---|---|---|
|[mini-infer](mini-infer/README.zh-CN.md)|两个进程通过主机内存交接 Qwen3 的 KV 缓存|C500|独立 E2|[评测](mini-infer/bundle/EVALUATION.zh-CN.md) · [结果](mini-infer/bundle/evidence/result.json)|
|[DuoAttention](duo-attention/README.zh-CN.md)|Llama 混合 KV 缓存的分块预填与逐步解码|C550|本机独立样本|[评测](duo-attention/bundle/EVALUATION.zh-CN.md) · [结果](duo-attention/bundle/results.json)|
|[Fast Transformers](fast-transformers/README.zh-CN.md)|变长分类的局部注意力乘积|C550|原版与补丁配对|[评测](fast-transformers/bundle/EVALUATION.zh-CN.md) · [结果](fast-transformers/bundle/results.json)|
|[KIVI](kivi/README.zh-CN.md)|Llama 注意力中的 2 位 KV 缓存更新与连续解码|C550|原版与补丁配对|[评测](kivi/bundle/EVALUATION.zh-CN.md) · [结果](kivi/bundle/results.json)|
|[LMCache](lmcache/README.zh-CN.md)|通过本地缓存服务在推理进程间复用 KV|C500|历史实验|[评测](lmcache/bundle/EVALUATION.zh-CN.md) · [结果](lmcache/bundle/raw-evaluation.json)|
|[LMDeploy](lmdeploy/README.zh-CN.md)|因果注意力的分页缓存写入、预填与解码|C550|原版与补丁配对|[评测](lmdeploy/bundle/EVALUATION.zh-CN.md) · [结果](lmdeploy/bundle/results.json)|
|[Longformer](longformer/README.zh-CN.md)|双层局部与全局注意力、扩张窗口乘法和反向传播|C550|本机独立样本|[评测](longformer/bundle/EVALUATION.zh-CN.md) · [结果](longformer/bundle/results.json)|
|[Mooncake](mooncake/README.zh-CN.md)|两个进程通过主机中转和本机 TCP 传输张量|C500|历史实验|[评测](mooncake/bundle/EVALUATION.zh-CN.md) · [结果](mooncake/bundle/raw-tcp-evaluation.json)|
|[Quest](quest/README.zh-CN.md)|固定预算的分页 KV 缓存与多步解码|C550|原版与补丁配对|[评测](quest/bundle/EVALUATION.zh-CN.md) · [结果](quest/bundle/results.json)|

## 量化 (10)

|项目|功能|设备|证据|复现|
|---|---|---|---|---|
|[Optimum Quanto](optimum-quanto/README.zh-CN.md)|INT2 和 INT4 设备解包与 Qwen3 混合量化|C500|独立 E2|[评测](optimum-quanto/bundle/EVALUATION.zh-CN.md) · [结果](optimum-quanto/bundle/evidence/result.json)|
|[bitsandbytes](bitsandbytes/README.zh-CN.md)|NF4 量化、Linear4bit 前向和状态重载|C550|开发复跑|[评测](bitsandbytes/bundle/EVALUATION.zh-CN.md) · [结果](bitsandbytes/bundle/results.json)|
|[GPTQ](gptq/README.zh-CN.md)|Quant3Linear 的 3 位权重解包与小型 OPT 推理|C550|原版与补丁配对|[评测](gptq/bundle/EVALUATION.zh-CN.md) · [结果](gptq/bundle/results.json)|
|[HQQ](hqq/README.zh-CN.md)|4 位分组打包、反量化和三层 FP16 推理|C550|开发复跑|[评测](hqq/bundle/EVALUATION.zh-CN.md) · [结果](hqq/bundle/results.json)|
|[Neural Compressor](neural-compressor/README.zh-CN.md)|RTN INT4 权重量化及 INC 格式权重重载|C550|开发复跑|[评测](neural-compressor/bundle/EVALUATION.zh-CN.md) · [结果](neural-compressor/bundle/results.json)|
|[QuaRot](quarot/README.zh-CN.md)|Hadamard 旋转与假量化前向|C550|原版与补丁配对|[评测](quarot/bundle/EVALUATION.zh-CN.md) · [结果](quarot/bundle/results.json)|
|[QuIP#](quip-sharp/README.zh-CN.md)|E8P12 权重解码、Hadamard 变换及两层推理|C550|开发复跑|[评测](quip-sharp/bundle/EVALUATION.zh-CN.md) · [结果](quip-sharp/bundle/results.json)|
|[SmoothQuant](smoothquant/README.zh-CN.md)|激活校准、权重平滑、W8A8 转换和小型 OPT 前向|C550|原版与补丁配对|[评测](smoothquant/bundle/EVALUATION.zh-CN.md) · [结果](smoothquant/bundle/results.json)|
|[SqueezeLLM](squeezellm/README.zh-CN.md)|4 位权重查表、稀疏残差和三层分类|C550|原版与补丁配对|[评测](squeezellm/bundle/EVALUATION.zh-CN.md) · [结果](squeezellm/bundle/results.json)|
|[Vector Quantize PyTorch](vector-quantize-pytorch/README.zh-CN.md)|分组残差向量量化、分级取码与重建|C550|原版与补丁配对|[评测](vector-quantize-pytorch/bundle/EVALUATION.zh-CN.md) · [结果](vector-quantize-pytorch/bundle/results.json)|

## 推理服务 (5)

|项目|功能|设备|证据|复现|
|---|---|---|---|---|
|[LitServe](litserve/README.zh-CN.md)|单卡自动发现和 Banking77 批量分类|C500|独立 E2|[评测](litserve/bundle/EVALUATION.zh-CN.md) · [结果](litserve/bundle/evaluation.json)|
|[LightLLM](lightllm/README.zh-CN.md)|单卡预填充共享内存与布尔掩码兼容性|C500|历史实验|[评测](lightllm/bundle/EVALUATION.zh-CN.md) · [结果](lightllm/bundle/holdout/evaluation.json)|
|[SGLang-MetaX](sglang/README.zh-CN.md)|Qwen3 单卡 BF16 推理与 Triton 注意力|C500|历史实验|[评测](sglang/bundle/EVALUATION.zh-CN.md) · [结果](sglang/bundle/evaluation.json)|
|[Transformers](transformers/README.zh-CN.md)|Qwen 本地服务的流式和普通 HTTP 响应|C500|历史实验|[评测](transformers/bundle/EVALUATION.zh-CN.md) · [结果](transformers/bundle/evaluation.json)|
|[vLLM](vllm/README.zh-CN.md)|单卡服务和共享存储中的 KV 缓存复用|C500|历史实验|[评测](vllm/bundle/EVALUATION.zh-CN.md) · [结果](vllm/bundle/pd-evaluation.json)|

## 推理与解码 (6)

|项目|功能|设备|证据|复现|
|---|---|---|---|---|
|[CTranslate2](ctranslate2/README.zh-CN.md)|C++ FP32 贪心翻译与 CPU 输出对照|C550|独立 E2|[评测](ctranslate2/bundle/EVALUATION.zh-CN.md) · [结果](ctranslate2/bundle/results/result.json)|
|[DeepInfer](deepinfer/README.zh-CN.md)|用 Qwen3 复现末层滑动窗口消费逻辑|C500|历史实验|[评测](deepinfer/bundle/EVALUATION.zh-CN.md) · [结果](deepinfer/bundle/evaluation-repeat.json)|
|[FlexLLMGen](flexllmgen/README.zh-CN.md)|小型 OPT 分层放置、批量生成和 KV 缓存读写|C550|原版与补丁配对|[评测](flexllmgen/bundle/EVALUATION.zh-CN.md) · [结果](flexllmgen/bundle/results.json)|
|[llama.cpp](llama-cpp/README.zh-CN.md)|GGML 的 mcBLAS 矩阵乘法和 HTTP 推理|C500|历史实验|[评测](llama-cpp/bundle/EVALUATION.zh-CN.md) · [结果](llama-cpp/bundle/qa/guard/smol/evaluation.json)|
|[NanoChat](nanochat/README.zh-CN.md)|分离训练依赖并修正分块解码的缓存首词|C500|历史实验|[评测](nanochat/bundle/EVALUATION.zh-CN.md) · [结果](nanochat/bundle/evaluation.json)|
|[Punica](punica/README.zh-CN.md)|Llama MLP 的 gate、up、down 分段 LoRA 投影|C550|原版与补丁配对|[评测](punica/bundle/EVALUATION.zh-CN.md) · [结果](punica/bundle/results.json)|

## 向量检索 (2)

|项目|功能|设备|证据|复现|
|---|---|---|---|---|
|[FAISS](faiss/README.zh-CN.md)|原生 FP32 Flat 和 IVFFlat 向量检索|C500|独立 E2|[评测](faiss/bundle/EVALUATION.zh-CN.md) · [结果](faiss/bundle/release-replay/replay.json)|
|[Sentence Transformers](sentence-transformers/README.zh-CN.md)|显式选择沐曦设备并验证 MiniLM 检索|C500|历史实验|[评测](sentence-transformers/bundle/EVALUATION.zh-CN.md) · [结果](sentence-transformers/bundle/evaluation.json)|

## 图像与视频 (4)

|项目|功能|设备|证据|复现|
|---|---|---|---|---|
|[Deformable DETR](deformable-detr/README.zh-CN.md)|多尺度可变形注意力的设备后备路径及一阶梯度|C550|本机独立样本|[评测](deformable-detr/bundle/EVALUATION.zh-CN.md) · [结果](deformable-detr/bundle/results.json)|
|[MMagic](mmagic/README.zh-CN.md)|BasicVSRNet 四倍视频放大与卷积精度恢复|C550|本机独立样本|[评测](mmagic/bundle/EVALUATION.zh-CN.md) · [结果](mmagic/bundle/results.json)|
|[PyTorch3D](pytorch3d/README.zh-CN.md)|无原生扩展时的张量点云 ICP 刚体配准|C550|开发复跑|[评测](pytorch3d/bundle/EVALUATION.zh-CN.md) · [结果](pytorch3d/bundle/results.json)|
|[PyTracking](pytracking/README.zh-CN.md)|ATOM 候选框评分、迭代优化与位置尺度更新|C550|开发复跑|[评测](pytracking/bundle/EVALUATION.zh-CN.md) · [结果](pytracking/bundle/results.json)|

## 音频与语音 (5)

|项目|功能|设备|证据|复现|
|---|---|---|---|---|
|[HiFi-GAN](hifi-gan/README.zh-CN.md)|变长批量上采样、残差融合和 PCM 数值|C550|开发复跑|[评测](hifi-gan/bundle/EVALUATION.zh-CN.md) · [结果](hifi-gan/bundle/results.json)|
|[Tacotron 2](tacotron2/README.zh-CN.md)|变长文本 ID 到 Mel 的批量推理及门控停止|C550|原版与补丁配对|[评测](tacotron2/bundle/EVALUATION.zh-CN.md) · [结果](tacotron2/bundle/results.json)|
|[WaveGlow](waveglow/README.zh-CN.md)|FP32 可逆流的前向、反算及精度设置恢复|C550|原版与补丁配对|[评测](waveglow/bundle/EVALUATION.zh-CN.md) · [结果](waveglow/bundle/results.json)|
|[WaveRNN](wavernn/README.zh-CN.md)|梅尔条件上采样、双 GRU 生成、MOL 采样和 PCM 对照|C550|开发复跑|[评测](wavernn/bundle/EVALUATION.zh-CN.md) · [结果](wavernn/bundle/results.json)|
|[whisper.cpp](whisper-cpp/README.zh-CN.md)|使用 mcBLAS 的命令行语音转写|C500|历史实验|[评测](whisper-cpp/bundle/EVALUATION.zh-CN.md) · [结果](whisper-cpp/bundle/evaluation.json)|

## 结构化生成 (5)

|项目|功能|设备|证据|复现|
|---|---|---|---|---|
|[Guidance](guidance/README.zh-CN.md)|用 Transformers 和 LLGuidance 约束 JSON 生成|C500|历史实验|[评测](guidance/bundle/EVALUATION.zh-CN.md) · [结果](guidance/bundle/evaluation.json)|
|[LLGuidance](llguidance/README.zh-CN.md)|将主机计算的语法位掩码应用到设备端 logits|C500|历史实验|[评测](llguidance/bundle/EVALUATION.zh-CN.md) · [结果](llguidance/bundle/evaluation.json)|
|[LM Format Enforcer](lm-format-enforcer/README.zh-CN.md)|测试受 JSON 模式限制的贪心解码|C500|历史实验|[评测](lm-format-enforcer/bundle/EVALUATION.zh-CN.md) · [结果](lm-format-enforcer/bundle/evaluation.json)|
|[Outlines](outlines/README.zh-CN.md)|使用固定模式约束 JSON 输出|C500|历史实验|[评测](outlines/bundle/EVALUATION.zh-CN.md) · [结果](outlines/bundle/evaluation.json)|
|[XGrammar](xgrammar/README.zh-CN.md)|在主机应用语法掩码，设备端运行 Qwen|C500|历史实验|[评测](xgrammar/bundle/EVALUATION.zh-CN.md) · [结果](xgrammar/bundle/evaluation.json)|

## 客户端与智能体 (5)

|项目|功能|设备|证据|复现|
|---|---|---|---|---|
|[Instructor](instructor/README.zh-CN.md)|检查结构化整数输出与严格类型校验|C500|历史实验|[评测](instructor/bundle/EVALUATION.zh-CN.md) · [结果](instructor/bundle/evaluation.json)|
|[LangChain OpenAI](langchain/README.zh-CN.md)|验证本机对话调用和流式输出|C500|历史实验|[评测](langchain/bundle/EVALUATION.zh-CN.md) · [结果](langchain/bundle/evaluation.json)|
|[OpenAI Agents SDK](openai-agents-python/README.zh-CN.md)|本机对话请求、用量与模型调用记录|C500|历史实验|[评测](openai-agents-python/bundle/EVALUATION.zh-CN.md) · [结果](openai-agents-python/bundle/evaluation.json)|
|[OpenAI Python](openai-python/README.zh-CN.md)|测试本地兼容端点的模型发现和流式对话|C500|历史实验|[评测](openai-python/bundle/EVALUATION.zh-CN.md) · [结果](openai-python/bundle/evaluation.json)|
|[Pydantic AI](pydantic-ai/README.zh-CN.md)|验证本地 Qwen 服务的类型化输出|C500|历史实验|[评测](pydantic-ai/bundle/EVALUATION.zh-CN.md) · [结果](pydantic-ai/bundle/evaluation.json)|

## 开发工具 (1)

|项目|功能|设备|证据|复现|
|---|---|---|---|---|
|[NVBench](nvbench/README.zh-CN.md)|MACA 编译探测、设备计时和数据复制校验|C500|独立 E2|[评测](nvbench/bundle/EVALUATION.zh-CN.md) · [结果](nvbench/bundle/evaluation.json)|

## 文件与授权

每个项目的 `bundle/` 与原始公开交付的 Git 文件树完全相同。原说明中提到的交付根目录即此目录。部分项目使用补丁或适配脚本，需根据说明取得固定上游代码。25 个 C550 研究版的 `adapted/` 提供修改后的完整源文件。各项目的上游许可、数据来源和外部权重分别适用对应条款。
