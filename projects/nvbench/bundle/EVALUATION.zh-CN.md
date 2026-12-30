# NVBench 单张 C500 评测

[English](EVALUATION.md)

[冻结计划](plan.json)记录构建和正确性门槛，[测试清单](test-suite.json)绑定命令、输入和逐项检查。发布复跑从固定依赖重新构建 NVBench 库，再独立编译[调用端](copy-benchmark.cu)。

Linux 节点需要在 `/opt/maca` 安装 MACA 3.3.0.15，并提供 GNU C++、CMake 3.31.10、Python 3、Git、Bash、curl 和 coreutils。CMake 不在 PATH 时，通过 `MXPILOT_CMAKE_BIN` 指定其目录。共享算力上将 `MXPILOT_GPU_LOCK` 指向节点已有的公共锁文件。专用节点可新建锁文件供各次运行复用。

```sh
bash fetch-inputs.sh.txt inputs
bash run-maca-build.sh.txt inputs replay
export MXPILOT_GPU_LOCK="$PWD/gpu-acceptance.lock"  # 仅用于专用节点
touch "$MXPILOT_GPU_LOCK"
bash run-copy-benchmark.sh.txt nvbench-build-replay replay
python3 evaluate.py nvbench-copy-replay
```

RAPIDS 25.12 归档按固定 SHA-256 校验。实测时分支对应提交 `edc8773f660e15fa2948324df5dc1a1bb7d9d1cc`。如果分支更新，使用与记录摘要一致的离线归档。下载脚本会拒绝内容不匹配的归档。

| 拷贝大小 | NVBench 均值 | 手动事件均值 | 每条路径样本数 |
| --- | ---: | ---: | ---: |
| 4 KiB | 17.792 μs | 14.864 μs | 16 |
| 64 MiB | 139.200 μs | 141.216 μs | 16 |

两条路径均逐字节回读校验。独立参考在同一 GPU 流上用手动事件计时同一异步设备拷贝。时间差只描述本次 C500 复跑，无计时校准和跨平台性能结论。

验收脚本要求两种格式的计时报告一致，检查篡改后退出码虽为 0、用例却标为跳过的情况，并核对无效设备和不支持的降频设置未产出通过的计时行。原始 JSON、CSV、退出码和日志随[评测摘要](evaluation.json)提供。[统一评测回执](assessment.json)记录未修改基线的失败与对照范围。
