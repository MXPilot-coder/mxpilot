# LightLLM · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [评测与复跑](bundle/EVALUATION.zh-CN.md) · [全部项目](../README.zh-CN.md) · [MXPilot](../../README.md)

**单卡预填充共享内存与布尔掩码兼容性**

对 v1.1.0 的兼容性回移。独立样本仅答对 5/8，低于 6/8 门槛，CPU 复核也是 5/8。

> 历史实测记录，未计入统一 E2/E3 目标。

## 检查本地文件

安装 Git 和 Python 3.10 或更新版本。下载后可断网操作，无需模型和显卡。

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/lightllm
python3 -IB verify.py
```

看到 `OK` 表示发布文件与记录的 SHA-256 相符。此命令不执行模型推理。

## 从代码到结果

|要查什么|文件|
|---|---|
|适配代码与复跑材料|[lightllm-prefill.patch](bundle/lightllm-prefill.patch) · [lightllm-scatter-mask.patch](bundle/lightllm-scatter-mask.patch) · [holdout/independent-review.json](bundle/holdout/independent-review.json) · [squad/evaluation.json](bundle/squad/evaluation.json)|
|输入与通过条件|[test-suite.json](bundle/test-suite.json) · [EVALUATION.zh-CN.md](bundle/EVALUATION.zh-CN.md)|
|评测入口|[squad/evaluate_scope.py](bundle/squad/evaluate_scope.py)|
|实测记录|[holdout/evaluation.json](bundle/holdout/evaluation.json)|
|试验背景|[README.zh-CN.md](bundle/README.zh-CN.md) · [release.json](release.json)|

## 在沐曦设备复跑

先从项目目录复制一份原始交付包，避免复跑覆盖已保存的结果。下方命令使用 Bash，目标目录必须尚未创建。

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

在这个副本中按[评测说明](bundle/EVALUATION.zh-CN.md)准备工具链、依赖及固定输入，并执行其中的命令。说明中的交付根目录指这个副本。外部权重和厂商 SDK 需按说明单独准备。

固定上游 · [ModelTC/lightllm @ 0f5d0ccf98b6](https://github.com/ModelTC/lightllm/tree/0f5d0ccf98b654e77fe9b0d9de81bda19cb907ad) · [Apache-2.0](bundle/LICENSE)
