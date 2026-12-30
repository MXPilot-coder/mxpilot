# 迁移选题初筛

从本批开始，立项以 **60/100** 为基准。沿用 v1 五维权重，每维先给出可查证的依据。初评分 ≥60 且各维至少 2 分的项目进入低成本预检。先核对上游、许可、现有适配和普通用户入口，运行限时配置、导入或小规模验证。复核有可复现的 MACA 缺口与可交付的改动后，才投入完整迁移及实卡验收。初估与已测评分分开保存。 [统一评测 v1](../MIGRATION_EVALUATION_STANDARD.md)

工作台台账从结构化选题清单重算初分、判定预检资格，并核对上游提交和证据路径格式。 [选题清单](selection.json)

五维依次为用户场景、MACA 缺口、预计源码贡献、复用、可维护性。本轮分数是依据当前公开源码做的立项估计。

| 项目 | 初评分 | 放行判断 |
| --- | ---: | --- |
| FAISS · [固定源码](https://github.com/facebookresearch/faiss/tree/e09c72d189af70cdad6015cdd84178c80c2ca77c) | **62.50**（4/2/2/2/2） | 官方 GPU 索引覆盖向量检索及 IVF 系列，目标为独立且可复现的 GPU 索引查询。固定源码的默认 GPU 路径要求 CUDA SDK、cuBLAS，cuVS 可关闭。预检先比较原版和 MACA 工具链，再决定是否推进完整 GpuIndexIVFFlat 负载。 |
| GPTQModel · [固定源码](https://github.com/ModelCloud/GPTQModel/tree/287cbc6fc08c3fcf812a78669fb2bb864611dd6c) | **56.25**（3/2/2/3/1） | 初估 60 分。固定提交要求 Python ≥3.11、Torch ≥2.15 和 Transformers ≥5.25.1，现有 C500 实测栈为 Python 3.10 和 mcPyTorch 2.8。暂缓该版本，避免为一次试验更换整套依赖。 |
| LLM-AWQ · [固定源码](https://github.com/mit-han-lab/llm-awq/tree/d6e797a42b9ef7778de8ee2352116e0f48a78d61) | **56.25**（3/2/2/2/2） | CUDA 内核是明确入口，适配成本高，量化服务场景和 GPTQModel 重叠。等有独立负载或更清晰的移植路径再安排。 |

FAISS 的用户维度依据官方文档覆盖精确索引、IVF 及压缩检索等用途。cu-bridge 能识别 CUDA 编译器。把 OpenMP 查找限制到 CXX 后配置通过，进入 GPU 对象编译，再遇到 PTX 和 Thrust 兼容错误。底层 make 失败，包装器却返回 0，因此用日志和实际对象核定失败。 [FAISS 预检](../trials/goal-faiss-preflight-20261203/README.md)

最长预检只跑到导入、配置或目标编译诊断。完整跑卡要求事先冻结官方样本、同卡原版和 CPU 查询参考、设备进程、精度指标和负例。一个项目的多次运行沿用同一个规范上游身份。

下一批筛查覆盖 NIXL、NVBench、GGNN、MatX 和 ExLlamaV3。前三项达到 60 分选题线。NIXL 按 Dynamo 的依赖范围固定版本并探测了节点 UCX；NVBench 和 GGNN 有限时配置回执；MatX 和 ExLlamaV3 暂缓。 [候选依据与记录](../trials/goal-selection-wave-20261203/README.md)

离 60 分只差少数可核实条件的项目可以先补证。登记原分、拟提升维度和复评所需的证据。达到 60 且每维至少 2 才进入常规预检。GPTQModel 已通过节点依赖复核对比两个较早版本，当前仍需解决缺失的可复跑依赖。 [复评记录](../trials/goal-near-threshold-20261203/README.md)
