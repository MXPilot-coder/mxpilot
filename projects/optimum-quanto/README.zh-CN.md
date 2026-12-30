# Optimum Quanto · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [评测与复跑](bundle/EVALUATION.zh-CN.md) · [全部项目](../README.zh-CN.md) · [MXPilot](../../README.md)

**INT2 和 INT4 设备解包与 Qwen3 混合量化**

两种位宽各检查 256 个输入，并以 CPU 对照下一词 logits。上游源码须使用指定的 git archive 格式。

> 已通过独立 E2 功能验收。结论限定于所列设备、输入和运行方式。

## 检查本地文件

安装 Git 和 Python 3.10 或更新版本。下载后可断网操作，无需模型和显卡。

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/optimum-quanto
python3 -IB verify.py
```

看到 `OK` 表示发布文件与记录的 SHA-256 相符。此命令不执行模型推理。

## 从代码到结果

|要查什么|文件|
|---|---|
|适配代码与复跑材料|[quanto-maca.patch](bundle/quanto-maca.patch)|
|输入与通过条件|[test-suite.json](bundle/test-suite.json) · [EVALUATION.zh-CN.md](bundle/EVALUATION.zh-CN.md)|
|评测入口|[evaluate.py](bundle/evaluate.py)|
|实测记录|[evidence/result.json](bundle/evidence/result.json)|
|试验背景|[README.zh-CN.md](bundle/README.zh-CN.md) · [release.json](release.json)|

## 在沐曦设备复跑

先从项目目录复制一份原始交付包，避免复跑覆盖已保存的结果。下方命令使用 Bash，目标目录必须尚未创建。

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

在这个副本中按[评测说明](bundle/EVALUATION.zh-CN.md)准备工具链、依赖及固定输入，并执行其中的命令。说明中的交付根目录指这个副本。外部权重和厂商 SDK 需按说明单独准备。

固定上游 · [huggingface/optimum-quanto @ d0b252b64a93](https://github.com/huggingface/optimum-quanto/tree/d0b252b64a93df68594cf8674818df509737c77b) · [Apache-2.0](bundle/LICENSE)
