# LMCache · MetaX C500

[English](README.md) · [简体中文](README.zh-CN.md) · [评测与复跑](bundle/EVALUATION.zh-CN.md) · [全部项目](../README.zh-CN.md) · [MXPilot](../../README.md)

**通过本地缓存服务在推理进程间复用 KV**

使用沐曦发行包与本机 TCP，解码复用 128 个词元，九个输出词元与冷启动一致。

> 历史实测记录，未计入统一 E2/E3 目标。

## 检查本地文件

安装 Git 和 Python 3.10 或更新版本。下载后可断网操作，无需模型和显卡。

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/lmcache
python3 -IB verify.py
```

看到 `OK` 表示发布文件与记录的 SHA-256 相符。此命令不执行模型推理。

## 从代码到结果

|要查什么|文件|
|---|---|
|适配代码与复跑材料|[run_trial.py](bundle/run_trial.py) · [install-lmcache.sh.txt](bundle/install-lmcache.sh.txt) · [install-vllm.sh.txt](bundle/install-vllm.sh.txt) · [model-manifest.json](bundle/model-manifest.json)|
|输入与通过条件|[test-suite.json](bundle/test-suite.json) · [EVALUATION.zh-CN.md](bundle/EVALUATION.zh-CN.md)|
|评测入口|[evaluate_lmcache.py](bundle/evaluate_lmcache.py)|
|实测记录|[raw-evaluation.json](bundle/raw-evaluation.json)|
|试验背景|[README.zh-CN.md](bundle/README.zh-CN.md) · [release.json](release.json)|

## 在沐曦设备复跑

先从项目目录复制一份原始交付包，避免复跑覆盖已保存的结果。下方命令使用 Bash，目标目录必须尚未创建。

```bash
work=$(mktemp -d)
cp -R bundle "$work/run" && cd "$work/run"
```

在这个副本中按[评测说明](bundle/EVALUATION.zh-CN.md)准备工具链、依赖及固定输入，并执行其中的命令。说明中的交付根目录指这个副本。外部权重和厂商 SDK 需按说明单独准备。

固定上游 · [LMCache/LMCache @ 0b4c03720a3e](https://github.com/LMCache/LMCache/tree/0b4c03720a3e04accfcb2283fc3c22c55581776a) · [Apache-2.0](bundle/LICENSE)
