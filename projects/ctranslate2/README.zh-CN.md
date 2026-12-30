# CTranslate2 · MetaX C550

[English](README.md) · [简体中文](README.zh-CN.md) · [评测与复跑](bundle/EVALUATION.zh-CN.md) · [全部项目](../README.zh-CN.md) · [MXPilot](../../README.md)

**C++ FP32 贪心翻译与 CPU 输出对照**

限定 Aren 音译模型。21 项检查包含留出样本、批处理和模型缺失对照，未测 AWQ。

> 已通过独立 E2 功能验收。结论限定于所列设备、输入和运行方式。

## 检查本地文件

安装 Git 和 Python 3.10 或更新版本。下载后可断网操作，无需模型和显卡。

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/ctranslate2
python3 -IB verify.py
```

看到 `OK` 表示发布文件与记录的 SHA-256 相符。此命令不执行模型推理。再执行下面的命令核对 21 条记录，预期退出码为 0。

```bash
(cd bundle && python3 -IB scripts/verify_result.py)
```

## 从代码到结果

|要查什么|文件|
|---|---|
|适配代码与复跑材料|[ctranslate2-maca-fp32.patch](bundle/ctranslate2-maca-fp32.patch) · [REPLAY.md](bundle/REPLAY.md) · [scripts/build_c550_bundle.py](bundle/scripts/build_c550_bundle.py) · [model-manifest.json](bundle/model-manifest.json)|
|输入与通过条件|[test-suite.json](bundle/test-suite.json) · [EVALUATION.zh-CN.md](bundle/EVALUATION.zh-CN.md)|
|评测入口|[scripts/verify_result.py](bundle/scripts/verify_result.py)|
|实测记录|[results/result.json](bundle/results/result.json)|
|试验背景|[README.zh-CN.md](bundle/README.zh-CN.md) · [release.json](release.json)|

## 在沐曦设备复跑

先从项目目录复制一份原始交付包，避免复跑覆盖已保存的结果。下方命令使用 Bash，目标目录必须尚未创建。

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

在这个副本中按[评测说明](bundle/EVALUATION.zh-CN.md)准备工具链、依赖及固定输入，并执行其中的命令。说明中的交付根目录指这个副本。外部权重和厂商 SDK 需按说明单独准备。

固定上游 · [OpenNMT/CTranslate2 @ af9cb4e85b0a](https://github.com/OpenNMT/CTranslate2/tree/af9cb4e85b0a25f9e8fcf743fca1d3675be4cb3f) · [MIT](bundle/LICENSE)
