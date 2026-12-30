# Deformable DETR · MetaX C550

[简体中文](README.zh-CN.md) · [English](README.md) · [评测](bundle/EVALUATION.zh-CN.md) · [全部项目](../README.zh-CN.md) · [MXPilot](../../README.md)

**多尺度可变形注意力的设备后备路径及一阶梯度**

本机独立样本复核 · 2026-12-28  
在补丁版的 4 组必测进程记录中，CPU 参考和设备输出共比较 82,552 个元素，零超差。含重复比较。此处记录的是功能结果，正式 E2/E3 和性能评估仍待完成。

> 用上游 PyTorch 辅助函数，覆盖点和框参考。没有检测精度或新定制内核结论。

## 先核对已有结果

电脑上只需 Git 和 Python 3.10+，克隆后无需联网、模型或显卡。

```bash
git clone https://github.com/MXPilot-coder/mxpilot.git
cd mxpilot/projects/deformable-detr
python3 -IB verify.py
cd bundle
python3 -IB evaluate.py --verify
```

看到 `VERIFIED` 表示文件摘要、测试清单和历史结果一致。查看[结果摘要](bundle/results.json)与[逐项记录](bundle/EVALUATION.zh-CN.md)。

## 阅读改动

[原始交付包](bundle/) 保留测试脚本、固定用例、补丁和实测记录。下方是按原路径导出的修改后完整文件。要生成包含未修改文件的源码树，请在上一步进入的 `bundle/` 中执行下一组命令。

- [`util/misc.py`](adapted/util/misc.py)
- [`models/ops/functions/ms_deform_attn_func.py`](adapted/models/ops/functions/ms_deform_attn_func.py)
- [`models/ops/modules/ms_deform_attn.py`](adapted/models/ops/modules/ms_deform_attn.py)

## 取得上游代码和补丁

[Apache-2.0](bundle/LICENSE) · [11169a60c33333af00a4849f1808023eba96a931](https://github.com/fundamentalvision/Deformable-DETR/tree/11169a60c33333af00a4849f1808023eba96a931) · [补丁](bundle/candidate.diff)

```bash
curl --fail --location --proto "=https" --proto-redir "=https" https://codeload.github.com/fundamentalvision/Deformable-DETR/tar.gz/11169a60c33333af00a4849f1808023eba96a931 -o upstream.tar.gz
python3 -IB evaluate.py --check-patch --archive upstream.tar.gz
python3 -IB evaluate.py --export patched-src --archive upstream.tar.gz
```

导出命令只写入全新的目录。测试器从相同压缩包单独解压和打补丁，不会读取或覆盖你的工作副本。

## 在 C550 上复跑

测试环境为单张 MetaX C550 切片、MACA 3.10.2.6、PyTorch 2.10.0+metax3.10.2.6 和 Python 3.12。在已安装沐曦版 PyTorch 的 Linux 环境中执行。用普通用户创建独立环境，保留厂商提供的基础包。

```bash
python3.12 -m venv --system-site-packages .venv
. .venv/bin/activate
python3 -m pip install --only-binary=:all: --no-deps --require-hashes -r requirements.txt
python3 -IB evaluate.py --run --archive upstream.tar.gz
```

每组成功会输出 `REPLAY_OK`。依赖文件仅含实测时额外安装的包，基础环境见 [environment.json](bundle/environment.json)。

## 与上游原文件对照

- [util/misc.py](https://github.com/fundamentalvision/Deformable-DETR/blob/11169a60c33333af00a4849f1808023eba96a931/util/misc.py)
- [models/ops/functions/ms_deform_attn_func.py](https://github.com/fundamentalvision/Deformable-DETR/blob/11169a60c33333af00a4849f1808023eba96a931/models/ops/functions/ms_deform_attn_func.py)
- [models/ops/modules/ms_deform_attn.py](https://github.com/fundamentalvision/Deformable-DETR/blob/11169a60c33333af00a4849f1808023eba96a931/models/ops/modules/ms_deform_attn.py)

[发布清单与逐文件摘要](release.json) · [测试脚本](bundle/tests/) · [原始记录](bundle/records/)

[独立仓库](https://github.com/MXPilot-coder/deformable-detr-maca)
