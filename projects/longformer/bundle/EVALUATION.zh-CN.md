# Longformer · 评测方法

[简体中文](README.zh-CN.md) · [English](README.md) · [评测](EVALUATION.zh-CN.md) · [MXPilot](https://www.gitlink.org.cn/MXPilot/mxpilot)

## 样本和判定

输入由以下脚本和固定种子生成。用例表给出进程起始种子，实际种子及张量统计见每行的 JSON。

[holdout.py](tests/holdout.py) · [judge.py](tests/judge.py) · [regression.py](tests/regression.py) · [test-suite.json](test-suite.json)

设备结果必须在第 0 个可见设备上，参考在 CPU。要求形状相同、非空、有限，逐元素绝对误差不超过 `1e-4 + 1e-3 × abs(CPU)`，指定精确字段要求完全相等。

原版和只修导入的对照需复现记录的错误。下表的通过表示符合预期，占位空格表示该进程没有数值对照。

|用例|代码|种子|退出码|比较元素|最大绝对误差|判定|
|---|---|---:|---:|---:|---:|---|
|[b2-upstream](records/b2-upstream.json)|stock|2829251|1|0|—|符合|
|[b2-imports](records/b2-imports.json)|imports|2829251|1|0|—|符合|
|[regression-1](records/regression-1.json)|candidate|2829251|0|27|3.612e-08|符合|
|[regression-2](records/regression-2.json)|candidate|2829379|0|27|7.213e-08|符合|
|[independent-1](records/independent-1.json)|candidate|2826073|0|221,700|3.553e-15|符合|
|[independent-2](records/independent-2.json)|candidate|2827181|0|221,700|7.105e-15|符合|
|[package-import](records/package-import.json)|candidate|2829251|1|0|—|可选项失败|
|[independent-3](records/independent-3.json)|candidate|2843823|0|221,700|5.329e-15|符合|

## 复跑一个用例

先按[项目首页](README.zh-CN.md)准备环境与源码。以下命令只复跑一个补丁用例。


```bash
python3 -IB evaluate.py --run --archive upstream.tar.gz --case regression-1
```


## 常见问题

- 归档摘要不同请核对提交和归档来源，保留原验收文件。
- 若有多张可见卡，请在已分配的单设备环境运行。
- 找不到模块时先确认激活了虚拟环境并安装厂商基础包。避免用通用 PyTorch 替换沐曦版。

## 证据边界

请按源码模块运行。整包导入仍缺 transformers.modeling_bart。首轮独立测试存在不连续张量失败，修订轮限定连续输入。 含重复比较。此处记录的是功能结果，正式 E2/E3 和性能评估仍待完成。

公开脚本接受普通非特权用户。原始执行器的摘要、退出码和数值统计来自本机回执。为避免泄露机器路径，本仓保留结构化结果和日志摘要。

价值参考 · 76.25/100 · 3/3/4/3/2 · 用户场景、MACA 缺口、交付增量、复用、可维护性。
