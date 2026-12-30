# 沐曦项目目录

[简体中文](README.zh-CN.md) · [English](README.md) · [MXPilot](../README.md) · [JSON](catalog.json)

**单独下载**。点击表格中的 ZIP，解压后在包含 `verify.py` 的目录运行 `python3 -IB verify.py`。 [全部 52 个压缩包](https://codeload.github.com/MXPilot-coder/mxpilot/zip/61d1b7eabe2059ca243322cfa15bcdf75b73cabf) · [SHA-256](https://github.com/MXPilot-coder/mxpilot/blob/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/SHA256SUMS)

如果 ZIP 链接打不开，可在主仓根目录按项目文件夹名下载，例如 `python3 -IB projects/download.py quest`。脚本检查 SHA-256 并保留已存在的文件。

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

|项目|功能|设备|证据|复现|单项下载|
|---|---|---|---|---|---|
|[mini-infer](mini-infer/README.zh-CN.md)|两个进程通过主机内存交接 Qwen3 的 KV 缓存|C500|独立 E2|[评测](mini-infer/bundle/EVALUATION.zh-CN.md) · [结果](mini-infer/bundle/evidence/result.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/mini-infer-maca.zip) · [仓库](https://github.com/MXPilot-coder/mini-infer-maca)|
|[DuoAttention](duo-attention/README.zh-CN.md)|Llama 混合 KV 缓存的分块预填与逐步解码|C550|本机独立样本|[评测](duo-attention/bundle/EVALUATION.zh-CN.md) · [结果](duo-attention/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/duo-attention-maca.zip) · [仓库](https://github.com/MXPilot-coder/duo-attention-maca)|
|[Fast Transformers](fast-transformers/README.zh-CN.md)|变长分类的局部注意力乘积|C550|原版与补丁配对|[评测](fast-transformers/bundle/EVALUATION.zh-CN.md) · [结果](fast-transformers/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/fast-transformers-maca.zip) · [仓库](https://github.com/MXPilot-coder/fast-transformers-maca)|
|[KIVI](kivi/README.zh-CN.md)|Llama 注意力中的 2 位 KV 缓存更新与连续解码|C550|原版与补丁配对|[评测](kivi/bundle/EVALUATION.zh-CN.md) · [结果](kivi/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/kivi-maca.zip) · [仓库](https://github.com/MXPilot-coder/kivi-maca)|
|[LMCache](lmcache/README.zh-CN.md)|通过本地缓存服务在推理进程间复用 KV|C500|历史实验|[评测](lmcache/bundle/EVALUATION.zh-CN.md) · [结果](lmcache/bundle/raw-evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/lmcache-maca.zip) · [仓库](https://github.com/MXPilot-coder/lmcache-maca)|
|[LMDeploy](lmdeploy/README.zh-CN.md)|因果注意力的分页缓存写入、预填与解码|C550|原版与补丁配对|[评测](lmdeploy/bundle/EVALUATION.zh-CN.md) · [结果](lmdeploy/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/lmdeploy-maca.zip) · [仓库](https://github.com/MXPilot-coder/lmdeploy-maca)|
|[Longformer](longformer/README.zh-CN.md)|双层局部与全局注意力、扩张窗口乘法和反向传播|C550|本机独立样本|[评测](longformer/bundle/EVALUATION.zh-CN.md) · [结果](longformer/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/longformer-maca.zip) · [仓库](https://github.com/MXPilot-coder/longformer-maca)|
|[Mooncake](mooncake/README.zh-CN.md)|两个进程通过主机中转和本机 TCP 传输张量|C500|历史实验|[评测](mooncake/bundle/EVALUATION.zh-CN.md) · [结果](mooncake/bundle/raw-tcp-evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/mooncake-maca.zip) · [仓库](https://github.com/MXPilot-coder/mooncake-maca)|
|[Quest](quest/README.zh-CN.md)|固定预算的分页 KV 缓存与多步解码|C550|原版与补丁配对|[评测](quest/bundle/EVALUATION.zh-CN.md) · [结果](quest/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/quest-maca.zip) · [仓库](https://github.com/MXPilot-coder/quest-maca)|

## 量化 (10)

|项目|功能|设备|证据|复现|单项下载|
|---|---|---|---|---|---|
|[Optimum Quanto](optimum-quanto/README.zh-CN.md)|INT2 和 INT4 设备解包与 Qwen3 混合量化|C500|独立 E2|[评测](optimum-quanto/bundle/EVALUATION.zh-CN.md) · [结果](optimum-quanto/bundle/evidence/result.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/optimum-quanto-maca.zip) · [仓库](https://github.com/MXPilot-coder/optimum-quanto-maca)|
|[bitsandbytes](bitsandbytes/README.zh-CN.md)|NF4 量化、Linear4bit 前向和状态重载|C550|开发复跑|[评测](bitsandbytes/bundle/EVALUATION.zh-CN.md) · [结果](bitsandbytes/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/bitsandbytes-maca.zip) · [仓库](https://github.com/MXPilot-coder/bitsandbytes-maca)|
|[GPTQ](gptq/README.zh-CN.md)|Quant3Linear 的 3 位权重解包与小型 OPT 推理|C550|原版与补丁配对|[评测](gptq/bundle/EVALUATION.zh-CN.md) · [结果](gptq/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/gptq-maca.zip) · [仓库](https://github.com/MXPilot-coder/gptq-maca)|
|[HQQ](hqq/README.zh-CN.md)|4 位分组打包、反量化和三层 FP16 推理|C550|开发复跑|[评测](hqq/bundle/EVALUATION.zh-CN.md) · [结果](hqq/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/hqq-maca.zip) · [仓库](https://github.com/MXPilot-coder/hqq-maca)|
|[Neural Compressor](neural-compressor/README.zh-CN.md)|RTN INT4 权重量化及 INC 格式权重重载|C550|开发复跑|[评测](neural-compressor/bundle/EVALUATION.zh-CN.md) · [结果](neural-compressor/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/neural-compressor-maca.zip) · [仓库](https://github.com/MXPilot-coder/neural-compressor-maca)|
|[QuaRot](quarot/README.zh-CN.md)|Hadamard 旋转与假量化前向|C550|原版与补丁配对|[评测](quarot/bundle/EVALUATION.zh-CN.md) · [结果](quarot/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/quarot-maca.zip) · [仓库](https://github.com/MXPilot-coder/quarot-maca)|
|[QuIP#](quip-sharp/README.zh-CN.md)|E8P12 权重解码、Hadamard 变换及两层推理|C550|开发复跑|[评测](quip-sharp/bundle/EVALUATION.zh-CN.md) · [结果](quip-sharp/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/quip-sharp-maca.zip) · [仓库](https://github.com/MXPilot-coder/quip-sharp-maca)|
|[SmoothQuant](smoothquant/README.zh-CN.md)|激活校准、权重平滑、W8A8 转换和小型 OPT 前向|C550|原版与补丁配对|[评测](smoothquant/bundle/EVALUATION.zh-CN.md) · [结果](smoothquant/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/smoothquant-maca.zip) · [仓库](https://github.com/MXPilot-coder/smoothquant-maca)|
|[SqueezeLLM](squeezellm/README.zh-CN.md)|4 位权重查表、稀疏残差和三层分类|C550|原版与补丁配对|[评测](squeezellm/bundle/EVALUATION.zh-CN.md) · [结果](squeezellm/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/squeezellm-maca.zip) · [仓库](https://github.com/MXPilot-coder/squeezellm-maca)|
|[Vector Quantize PyTorch](vector-quantize-pytorch/README.zh-CN.md)|分组残差向量量化、分级取码与重建|C550|原版与补丁配对|[评测](vector-quantize-pytorch/bundle/EVALUATION.zh-CN.md) · [结果](vector-quantize-pytorch/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/vector-quantize-pytorch-maca.zip) · [仓库](https://github.com/MXPilot-coder/vector-quantize-pytorch-maca)|

## 推理服务 (5)

|项目|功能|设备|证据|复现|单项下载|
|---|---|---|---|---|---|
|[LitServe](litserve/README.zh-CN.md)|单卡自动发现和 Banking77 批量分类|C500|独立 E2|[评测](litserve/bundle/EVALUATION.zh-CN.md) · [结果](litserve/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/litserve-maca.zip) · [仓库](https://github.com/MXPilot-coder/litserve-maca)|
|[LightLLM](lightllm/README.zh-CN.md)|单卡预填充共享内存与布尔掩码兼容性|C500|历史实验|[评测](lightllm/bundle/EVALUATION.zh-CN.md) · [结果](lightllm/bundle/holdout/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/lightllm-maca.zip) · [仓库](https://github.com/MXPilot-coder/lightllm-maca)|
|[SGLang-MetaX](sglang/README.zh-CN.md)|Qwen3 单卡 BF16 推理与 Triton 注意力|C500|历史实验|[评测](sglang/bundle/EVALUATION.zh-CN.md) · [结果](sglang/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/sglang-maca.zip) · [仓库](https://github.com/MXPilot-coder/sglang-maca)|
|[Transformers](transformers/README.zh-CN.md)|Qwen 本地服务的流式和普通 HTTP 响应|C500|历史实验|[评测](transformers/bundle/EVALUATION.zh-CN.md) · [结果](transformers/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/transformers-maca.zip) · [仓库](https://github.com/MXPilot-coder/transformers-maca)|
|[vLLM](vllm/README.zh-CN.md)|单卡服务和共享存储中的 KV 缓存复用|C500|历史实验|[评测](vllm/bundle/EVALUATION.zh-CN.md) · [结果](vllm/bundle/pd-evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/vllm-maca.zip) · [仓库](https://github.com/MXPilot-coder/vllm-maca)|

## 推理与解码 (6)

|项目|功能|设备|证据|复现|单项下载|
|---|---|---|---|---|---|
|[CTranslate2](ctranslate2/README.zh-CN.md)|C++ FP32 贪心翻译与 CPU 输出对照|C550|独立 E2|[评测](ctranslate2/bundle/EVALUATION.zh-CN.md) · [结果](ctranslate2/bundle/results/result.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/ctranslate2-maca.zip) · [仓库](https://github.com/MXPilot-coder/ctranslate2-maca)|
|[DeepInfer](deepinfer/README.zh-CN.md)|用 Qwen3 复现末层滑动窗口消费逻辑|C500|历史实验|[评测](deepinfer/bundle/EVALUATION.zh-CN.md) · [结果](deepinfer/bundle/evaluation-repeat.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/deepinfer-maca.zip)|
|[FlexLLMGen](flexllmgen/README.zh-CN.md)|小型 OPT 分层放置、批量生成和 KV 缓存读写|C550|原版与补丁配对|[评测](flexllmgen/bundle/EVALUATION.zh-CN.md) · [结果](flexllmgen/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/flexllmgen-maca.zip) · [仓库](https://github.com/MXPilot-coder/flexllmgen-maca)|
|[llama.cpp](llama-cpp/README.zh-CN.md)|GGML 的 mcBLAS 矩阵乘法和 HTTP 推理|C500|历史实验|[评测](llama-cpp/bundle/EVALUATION.zh-CN.md) · [结果](llama-cpp/bundle/qa/guard/smol/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/llama-cpp-maca.zip) · [仓库](https://github.com/MXPilot-coder/llama-cpp-maca)|
|[NanoChat](nanochat/README.zh-CN.md)|分离训练依赖并修正分块解码的缓存首词|C500|历史实验|[评测](nanochat/bundle/EVALUATION.zh-CN.md) · [结果](nanochat/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/nanochat-maca.zip) · [仓库](https://github.com/MXPilot-coder/nanochat-maca)|
|[Punica](punica/README.zh-CN.md)|Llama MLP 的 gate、up、down 分段 LoRA 投影|C550|原版与补丁配对|[评测](punica/bundle/EVALUATION.zh-CN.md) · [结果](punica/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/punica-maca.zip) · [仓库](https://github.com/MXPilot-coder/punica-maca)|

## 向量检索 (2)

|项目|功能|设备|证据|复现|单项下载|
|---|---|---|---|---|---|
|[FAISS](faiss/README.zh-CN.md)|原生 FP32 Flat 和 IVFFlat 向量检索|C500|独立 E2|[评测](faiss/bundle/EVALUATION.zh-CN.md) · [结果](faiss/bundle/release-replay/replay.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/faiss-maca.zip) · [仓库](https://github.com/MXPilot-coder/faiss-maca)|
|[Sentence Transformers](sentence-transformers/README.zh-CN.md)|显式选择沐曦设备并验证 MiniLM 检索|C500|历史实验|[评测](sentence-transformers/bundle/EVALUATION.zh-CN.md) · [结果](sentence-transformers/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/sentence-transformers-maca.zip) · [仓库](https://github.com/MXPilot-coder/sentence-transformers-maca)|

## 图像与视频 (4)

|项目|功能|设备|证据|复现|单项下载|
|---|---|---|---|---|---|
|[Deformable DETR](deformable-detr/README.zh-CN.md)|多尺度可变形注意力的设备后备路径及一阶梯度|C550|本机独立样本|[评测](deformable-detr/bundle/EVALUATION.zh-CN.md) · [结果](deformable-detr/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/deformable-detr-maca.zip) · [仓库](https://github.com/MXPilot-coder/deformable-detr-maca)|
|[MMagic](mmagic/README.zh-CN.md)|BasicVSRNet 四倍视频放大与卷积精度恢复|C550|本机独立样本|[评测](mmagic/bundle/EVALUATION.zh-CN.md) · [结果](mmagic/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/mmagic-maca.zip) · [仓库](https://github.com/MXPilot-coder/mmagic-maca)|
|[PyTorch3D](pytorch3d/README.zh-CN.md)|无原生扩展时的张量点云 ICP 刚体配准|C550|开发复跑|[评测](pytorch3d/bundle/EVALUATION.zh-CN.md) · [结果](pytorch3d/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/pytorch3d-maca.zip) · [仓库](https://github.com/MXPilot-coder/pytorch3d-maca)|
|[PyTracking](pytracking/README.zh-CN.md)|ATOM 候选框评分、迭代优化与位置尺度更新|C550|开发复跑|[评测](pytracking/bundle/EVALUATION.zh-CN.md) · [结果](pytracking/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/pytracking-maca.zip) · [仓库](https://github.com/MXPilot-coder/pytracking-maca)|

## 音频与语音 (5)

|项目|功能|设备|证据|复现|单项下载|
|---|---|---|---|---|---|
|[HiFi-GAN](hifi-gan/README.zh-CN.md)|变长批量上采样、残差融合和 PCM 数值|C550|开发复跑|[评测](hifi-gan/bundle/EVALUATION.zh-CN.md) · [结果](hifi-gan/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/hifi-gan-maca.zip) · [仓库](https://github.com/MXPilot-coder/hifi-gan-maca)|
|[Tacotron 2](tacotron2/README.zh-CN.md)|变长文本 ID 到 Mel 的批量推理及门控停止|C550|原版与补丁配对|[评测](tacotron2/bundle/EVALUATION.zh-CN.md) · [结果](tacotron2/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/tacotron2-maca.zip) · [仓库](https://github.com/MXPilot-coder/tacotron2-maca)|
|[WaveGlow](waveglow/README.zh-CN.md)|FP32 可逆流的前向、反算及精度设置恢复|C550|原版与补丁配对|[评测](waveglow/bundle/EVALUATION.zh-CN.md) · [结果](waveglow/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/waveglow-maca.zip) · [仓库](https://github.com/MXPilot-coder/waveglow-maca)|
|[WaveRNN](wavernn/README.zh-CN.md)|梅尔条件上采样、双 GRU 生成、MOL 采样和 PCM 对照|C550|开发复跑|[评测](wavernn/bundle/EVALUATION.zh-CN.md) · [结果](wavernn/bundle/results.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/wavernn-maca.zip) · [仓库](https://github.com/MXPilot-coder/wavernn-maca)|
|[whisper.cpp](whisper-cpp/README.zh-CN.md)|使用 mcBLAS 的命令行语音转写|C500|历史实验|[评测](whisper-cpp/bundle/EVALUATION.zh-CN.md) · [结果](whisper-cpp/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/whisper-cpp-maca.zip) · [仓库](https://github.com/MXPilot-coder/whisper-cpp-maca)|

## 结构化生成 (5)

|项目|功能|设备|证据|复现|单项下载|
|---|---|---|---|---|---|
|[Guidance](guidance/README.zh-CN.md)|用 Transformers 和 LLGuidance 约束 JSON 生成|C500|历史实验|[评测](guidance/bundle/EVALUATION.zh-CN.md) · [结果](guidance/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/guidance-maca.zip) · [仓库](https://github.com/MXPilot-coder/guidance-maca)|
|[LLGuidance](llguidance/README.zh-CN.md)|将主机计算的语法位掩码应用到设备端 logits|C500|历史实验|[评测](llguidance/bundle/EVALUATION.zh-CN.md) · [结果](llguidance/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/llguidance-maca.zip) · [仓库](https://github.com/MXPilot-coder/llguidance-maca)|
|[LM Format Enforcer](lm-format-enforcer/README.zh-CN.md)|测试受 JSON 模式限制的贪心解码|C500|历史实验|[评测](lm-format-enforcer/bundle/EVALUATION.zh-CN.md) · [结果](lm-format-enforcer/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/lm-format-enforcer-maca.zip) · [仓库](https://github.com/MXPilot-coder/lm-format-enforcer-maca)|
|[Outlines](outlines/README.zh-CN.md)|使用固定模式约束 JSON 输出|C500|历史实验|[评测](outlines/bundle/EVALUATION.zh-CN.md) · [结果](outlines/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/outlines-maca.zip) · [仓库](https://github.com/MXPilot-coder/outlines-maca)|
|[XGrammar](xgrammar/README.zh-CN.md)|在主机应用语法掩码，设备端运行 Qwen|C500|历史实验|[评测](xgrammar/bundle/EVALUATION.zh-CN.md) · [结果](xgrammar/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/xgrammar-maca.zip) · [仓库](https://github.com/MXPilot-coder/xgrammar-maca)|

## 客户端与智能体 (5)

|项目|功能|设备|证据|复现|单项下载|
|---|---|---|---|---|---|
|[Instructor](instructor/README.zh-CN.md)|检查结构化整数输出与严格类型校验|C500|历史实验|[评测](instructor/bundle/EVALUATION.zh-CN.md) · [结果](instructor/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/instructor-maca.zip) · [仓库](https://github.com/MXPilot-coder/instructor-maca)|
|[LangChain OpenAI](langchain/README.zh-CN.md)|验证本机对话调用和流式输出|C500|历史实验|[评测](langchain/bundle/EVALUATION.zh-CN.md) · [结果](langchain/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/langchain-maca.zip) · [仓库](https://github.com/MXPilot-coder/langchain-maca)|
|[OpenAI Agents SDK](openai-agents-python/README.zh-CN.md)|本机对话请求、用量与模型调用记录|C500|历史实验|[评测](openai-agents-python/bundle/EVALUATION.zh-CN.md) · [结果](openai-agents-python/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/openai-agents-python-maca.zip)|
|[OpenAI Python](openai-python/README.zh-CN.md)|测试本地兼容端点的模型发现和流式对话|C500|历史实验|[评测](openai-python/bundle/EVALUATION.zh-CN.md) · [结果](openai-python/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/openai-python-maca.zip)|
|[Pydantic AI](pydantic-ai/README.zh-CN.md)|验证本地 Qwen 服务的类型化输出|C500|历史实验|[评测](pydantic-ai/bundle/EVALUATION.zh-CN.md) · [结果](pydantic-ai/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/pydantic-ai-maca.zip) · [仓库](https://github.com/MXPilot-coder/pydantic-ai-maca)|

## 开发工具 (1)

|项目|功能|设备|证据|复现|单项下载|
|---|---|---|---|---|---|
|[NVBench](nvbench/README.zh-CN.md)|MACA 编译探测、设备计时和数据复制校验|C500|独立 E2|[评测](nvbench/bundle/EVALUATION.zh-CN.md) · [结果](nvbench/bundle/evaluation.json)|[ZIP](https://raw.githubusercontent.com/MXPilot-coder/mxpilot/61d1b7eabe2059ca243322cfa15bcdf75b73cabf/nvbench-maca.zip) · [仓库](https://github.com/MXPilot-coder/nvbench-maca)|

## 文件与授权

每个项目的 `bundle/` 与原始公开交付的 Git 文件树完全相同。原说明中提到的交付根目录即此目录。部分项目使用补丁或适配脚本，需根据说明取得固定上游代码。25 个 C550 研究版的 `adapted/` 提供修改后的完整源文件。各项目的上游许可、数据来源和外部权重分别适用对应条款。
