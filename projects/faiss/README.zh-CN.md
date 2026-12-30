# FAISS · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [评测与复跑](bundle/EVALUATION.zh-CN.md) · [全部项目](../README.zh-CN.md) · [MXPilot](../../README.md)

**原生 FP32 Flat 和 IVFFlat 向量检索**

检查平方 L2 距离和分组投票掩码。复跑需要匹配的 MACA 编译器。

> 已通过独立 E2 功能验收。结论限定于所列设备、输入和运行方式。

## 检查本地文件

安装 Git 和 Python 3.10 或更新版本。下载后可断网操作，无需模型和显卡。

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/faiss
python3 -IB verify.py
```

看到 `OK` 表示发布文件与记录的 SHA-256 相符。此命令不执行模型推理。

## 从代码到结果

|要查什么|文件|
|---|---|
|适配代码与复跑材料|[faiss-primitives/maca-build-probe.patch](bundle/faiss-primitives/maca-build-probe.patch) · [vote-mask/vote-mask.patch](bundle/vote-mask/vote-mask.patch) · [replay.sh.txt](bundle/replay.sh.txt) · [vote-mask/device-trace/holdout-run-01/matrix.csv](bundle/vote-mask/device-trace/holdout-run-01/matrix.csv)|
|输入与通过条件|[test-suite.json](bundle/test-suite.json) · [EVALUATION.zh-CN.md](bundle/EVALUATION.zh-CN.md)|
|评测入口|[vote-mask/device-trace/check-pendigits.py](bundle/vote-mask/device-trace/check-pendigits.py)|
|实测记录|[release-replay/replay.json](bundle/release-replay/replay.json)|
|试验背景|[README.zh-CN.md](bundle/README.zh-CN.md) · [release.json](release.json)|

## 在沐曦设备复跑

先从项目目录复制一份原始交付包，避免复跑覆盖已保存的结果。下方命令使用 Bash，目标目录必须尚未创建。

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

在这个副本中按[评测说明](bundle/EVALUATION.zh-CN.md)准备工具链、依赖及固定输入，并执行其中的命令。说明中的交付根目录指这个副本。外部权重和厂商 SDK 需按说明单独准备。

固定上游 · [facebookresearch/faiss @ e09c72d189af](https://github.com/facebookresearch/faiss/tree/e09c72d189af70cdad6015cdd84178c80c2ca77c) · [MIT](bundle/LICENSE)
