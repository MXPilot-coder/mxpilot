# MXPilot 项目目录

[简体中文](C550-projects.md) · [English](C550-projects.en.md) · [JSON](C550-projects.json) · [MXPilot](../README.md)

2026-12-28 · 52 个公开上游项目。其中 25 个是本次发布的 C550 研究版，27 个是历史项目。按统一评测要求，历史项目中有 6 个可计入 50 项目标。

## 从哪里开始

- **只看结果**。从下表选择一个新项目，打开 `README.zh-CN.md`，再看 `EVALUATION.zh-CN.md` 的用例表。每行都链接到具体的数值记录。
- **离线核对**。以下示例使用 DuoAttention，克隆后只需 Python 3.10+。
- **复跑或应用补丁**。按项目首页下载固定上游归档并核对 SHA-256 摘要。先运行 `--check-patch`，再用 `--export` 创建新的补丁源码目录。实卡测试需项目指定的厂商环境。

~~~bash
git clone https://www.gitlink.org.cn/MXPilot/maca-duo-attention-4c14327b.git
cd maca-duo-attention-4c14327b
python3 -IB evaluate.py --verify
~~~

看到 `VERIFIED` 表示文件和已有记录核对成功。只有在 C550 上使用 `--run` 才会执行补丁测试。

## 25 个 C550 研究版

这批均为限定范围的本机实测。4 个项目使用独立样本，13 个项目配对复跑了原版与补丁，8 个项目完成了开发阶段重复测试。均未获正式 E2/E3。每项提供中英文说明、上游许可、补丁、测试输入生成脚本、结果与复核命令。

### 注意力与 KV 缓存

|项目|可以复现的功能|证据|
|---|---|---|
|[DuoAttention](https://www.gitlink.org.cn/MXPilot/maca-duo-attention-4c14327b)|Llama 混合 KV 缓存的分块预填与逐步解码|独立样本|
|[Fast Transformers](https://www.gitlink.org.cn/MXPilot/maca-fast-transformers-32c96a14)|变长分类的局部注意力乘积|配对复跑|
|[KIVI](https://www.gitlink.org.cn/MXPilot/maca-kivi-5dafedbb)|Llama 注意力中的 2 位 KV 缓存更新与连续解码|配对复跑|
|[LMDeploy](https://www.gitlink.org.cn/MXPilot/maca-lmdeploy-bab0399b)|因果注意力的分页缓存写入、预填与解码|配对复跑|
|[Longformer](https://www.gitlink.org.cn/MXPilot/maca-longformer-4f123d47)|双层局部与全局注意力、扩张窗口乘法和反向传播|独立样本|
|[Quest](https://www.gitlink.org.cn/MXPilot/maca-quest-3eeaee90)|固定预算的分页 KV 缓存与多步解码|配对复跑|

### 量化与低比特权重

|项目|可以复现的功能|证据|
|---|---|---|
|[bitsandbytes](https://www.gitlink.org.cn/MXPilot/maca-bitsandbytes-1820a707)|NF4 量化、Linear4bit 前向和状态重载|开发复跑|
|[GPTQ](https://www.gitlink.org.cn/MXPilot/maca-gptq-df3acaba)|Quant3Linear 的 3 位权重解包与小型 OPT 推理|配对复跑|
|[HQQ](https://www.gitlink.org.cn/MXPilot/maca-hqq-550e27d2)|4 位分组打包、反量化和三层 FP16 推理|开发复跑|
|[Neural Compressor](https://www.gitlink.org.cn/MXPilot/maca-neural-compressor-a4bc1668)|RTN INT4 权重量化及 INC 格式权重重载|开发复跑|
|[QuaRot](https://www.gitlink.org.cn/MXPilot/maca-quarot-f14f2c0d)|Hadamard 旋转与假量化前向|配对复跑|
|[QuIP#](https://www.gitlink.org.cn/MXPilot/maca-quip-sharp-0d062cd2)|E8P12 权重解码、Hadamard 变换及两层推理|开发复跑|
|[SmoothQuant](https://www.gitlink.org.cn/MXPilot/maca-smoothquant-eb9a98b7)|激活校准、权重平滑、W8A8 转换和小型 OPT 前向|配对复跑|
|[SqueezeLLM](https://www.gitlink.org.cn/MXPilot/maca-squeezellm-21fd49f9)|4 位权重查表、稀疏残差和三层分类|配对复跑|
|[Vector Quantize PyTorch](https://www.gitlink.org.cn/MXPilot/maca-vector-quantize-pytorch-92a38e34)|分组残差向量量化、分级取码与重建|配对复跑|

### 生成与推理

|项目|可以复现的功能|证据|
|---|---|---|
|[FlexLLMGen](https://www.gitlink.org.cn/MXPilot/maca-flexllmgen-fb90a79e)|小型 OPT 分层放置、批量生成和 KV 缓存读写|配对复跑|
|[Punica](https://www.gitlink.org.cn/MXPilot/maca-punica-68ce9af7)|Llama MLP 的 gate、up、down 分段 LoRA 投影|配对复跑|

### 视觉与三维

|项目|可以复现的功能|证据|
|---|---|---|
|[Deformable DETR](https://www.gitlink.org.cn/MXPilot/maca-deformable-detr-38a0a487)|多尺度可变形注意力的设备后备路径及一阶梯度|独立样本|
|[MMagic](https://www.gitlink.org.cn/MXPilot/maca-mmagic-fba3cbb0)|BasicVSRNet 四倍视频放大与卷积精度恢复|独立样本|
|[PyTorch3D](https://www.gitlink.org.cn/MXPilot/maca-pytorch3d-dc021e28)|无原生扩展时的张量点云 ICP 刚体配准|开发复跑|
|[PyTracking](https://www.gitlink.org.cn/MXPilot/maca-pytracking-94092564)|ATOM 候选框评分、迭代优化与位置尺度更新|开发复跑|

### 语音与音频

|项目|可以复现的功能|证据|
|---|---|---|
|[HiFi-GAN](https://www.gitlink.org.cn/MXPilot/maca-hifi-gan-e91b0502)|变长批量上采样、残差融合和 PCM 数值|开发复跑|
|[Tacotron 2](https://www.gitlink.org.cn/MXPilot/maca-tacotron2-2e6ddc7b)|变长文本 ID 到 Mel 的批量推理及门控停止|配对复跑|
|[WaveGlow](https://www.gitlink.org.cn/MXPilot/maca-waveglow-41e7263d)|FP32 可逆流的前向、反算及精度设置恢复|配对复跑|
|[WaveRNN](https://www.gitlink.org.cn/MXPilot/maca-wavernn-ab288ad1)|梅尔条件上采样、双 GRU 生成、MOL 采样和 PCM 对照|开发复跑|

**已知限制**。Longformer 只支持记录中的源码模块用法，整包导入仍失败。MMagic 和 WaveGlow 使用进程级精度控制，请隔离运行。各项目只声明列出的功能范围。

## 6 个已通过独立 E2 的公开项目

这 6 项属于原有 27 项。验收以固定范围为准。CTranslate2 补齐了执行脚本和留出输入的要求路径，21 项保存结果均通过离线核验，保留原实卡结论。

|仓库|验收范围|历史分数|
|---|---|---:|
|[huggingface/optimum-quanto](https://www.gitlink.org.cn/MXPilot/maca-optimum-quanto-bdd8d091)|INT2/INT4 解包与混合量化|77.50|
|[NVIDIA/nvbench](https://www.gitlink.org.cn/MXPilot/maca-nvbench-58f65bad)|GPU 事件计时与设备拷贝|73.75|
|[facebookresearch/faiss](https://www.gitlink.org.cn/MXPilot/maca-faiss-fcf34f80)|单卡 Flat 与 IVFFlat 检索|71.25|
|[Lightning-AI/LitServe](https://www.gitlink.org.cn/MXPilot/maca-litserve-32d71703)|批量工单分类服务|71.25|
|[psmarter/mini-infer](https://www.gitlink.org.cn/MXPilot/maca-mini-infer-132f9119)|单卡双进程、主机中转 KV|67.50|
|[OpenNMT/CTranslate2](https://www.gitlink.org.cn/MXPilot/maca-ctranslate2-675c7abf)|C++ FP32 贪心音译|61.25|

## 其他 21 个历史项目

这些仓库保留兼容性实验和历史评测。项目出现在此处只表示可以公开访问。各项目以仓库内的原始验收范围和限制为准。

### 推理、缓存与基础库

- [ggml-org/llama.cpp](https://www.gitlink.org.cn/MXPilot/maca-llama-cpp-1850b235)
- [ModelTC/lightllm](https://www.gitlink.org.cn/MXPilot/maca-lightllm-d6cedf65)
- [MetaX-MACA/sglang](https://www.gitlink.org.cn/MXPilot/maca-sglang-5c52ca40)
- [ggml-org/whisper.cpp](https://www.gitlink.org.cn/MXPilot/maca-whisper-cpp-b3f9f8da)
- [karpathy/nanochat](https://www.gitlink.org.cn/MXPilot/maca-nanochat-f0a12fb0)
- [MetaX-MACA/Mooncake](https://www.gitlink.org.cn/MXPilot/maca-mooncake-12beffaa)
- [mlc-ai/xgrammar](https://www.gitlink.org.cn/MXPilot/maca-xgrammar-6e37fb36)
- [huggingface/transformers](https://www.gitlink.org.cn/MXPilot/maca-transformers-e5346d3a)

### 服务、集成与结构化输出

- [guidance-ai/guidance](https://www.gitlink.org.cn/MXPilot/maca-guidance-11f2950f)
- [huggingface/sentence-transformers](https://www.gitlink.org.cn/MXPilot/maca-sentence-transformers-28f400cd)
- [vllm-project/vllm](https://www.gitlink.org.cn/MXPilot/maca-vllm-590a2bad)
- [dottxt-ai/outlines](https://www.gitlink.org.cn/MXPilot/maca-outlines-9bd220e9)
- [LMCache/LMCache](https://www.gitlink.org.cn/MXPilot/maca-lmcache-516adbd3)
- [microsoft/llguidance](https://www.gitlink.org.cn/MXPilot/maca-llguidance-a8facc25)
- [noamgat/lm-format-enforcer](https://www.gitlink.org.cn/MXPilot/maca-lm-format-enforcer-0e075ecf)
- [pydantic/pydantic-ai](https://www.gitlink.org.cn/MXPilot/maca-pydantic-ai-d7df01fd)
- [instructor-ai/instructor](https://www.gitlink.org.cn/MXPilot/maca-instructor-4febaa47)
- [langchain-ai/langchain](https://www.gitlink.org.cn/MXPilot/maca-langchain-b2e91015)
- [openai/openai-agents-python](https://www.gitlink.org.cn/MXPilot/maca-openai-agents-python-788131d4)
- [openai/openai-python](https://www.gitlink.org.cn/MXPilot/maca-openai-python-478b5bc7)
- [deepseek-ai/DeepInfer](https://www.gitlink.org.cn/MXPilot/maca-deepinfer-5c74adfc)

## 如何核对版本

在各仓库运行 `git rev-parse HEAD`，将结果与 [JSON 目录](C550-projects.json) 的 `head` 核对。`commit` 指固定的上游版本。评测口径见[统一评测 v1](MIGRATION_EVALUATION_STANDARD.md)。
