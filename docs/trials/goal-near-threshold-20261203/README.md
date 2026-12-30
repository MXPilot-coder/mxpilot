# 接近 60 分的候选复评

差一项可验证证据的项目，可以做有上限的补证。优先选择能提高结果价值的改变，例如固定兼容依赖、验证一个真实下游，或复现缺口并证明候选改动与厂商方案的差异。先记旧分、拟提升维度、可接受证据和停止条件。补证后按原权重重评。

五维原始分每提高 1 级，对总分增加 6.25 分（用户与场景、MACA 缺口）、5 分（代码增量）或 3.75 分（复用、可维护性）。56.25 分的项目补足一个最低权重维度就能到 60 分。若某维仍低于 2 分，继续保留为待补证。 

## GPTQModel

保留原提交的 56.25 分。针对其中 1 分的可维护性，选择了两个更早的固定版本，用节点自身的 Python 3.10.10 环境按实际已安装版本读回依赖，不运行推理。

- v4.2.5 的 Python、mcPyTorch 2.8 和 Transformers 4.57.3 满足最低要求。17 条运行依赖中有 10 条未满足，包括已装 NumPy 1.26.4 低于 2.2.6。 [固定版本](https://github.com/ModelCloud/GPTQModel/tree/db41ae4b458ecd88a2e98b871216ed11ad6308af) · [节点回执](gptqmodel-environment.json)
- v2.2.0 的 NumPy 门槛与现有环境吻合。PyPI wheel-only 解析退出 1，未找到 `device-smi==0.4.1` 的匹配轮子。可维护性仍保留原分。若继续，先在隔离环境解决缺失依赖，确认设备枚举和量化后端测试入口可实际使用。 [固定版本](https://github.com/ModelCloud/GPTQModel/tree/ca9d634db6a933cfae2c2d8e8be3fe78f76b802d) · [节点回执](gptqmodel-v2-environment.json) · [解析日志](resolution-v2.log)

## LLM-AWQ

上游 TinyChat 有可识别的量化多模态使用场景，并明确支持 VILA、LLaVA 和 NVILA。可优先核对一个小模型的图文端到端链路与已有 MACA W4A16 方案的功能差异。固定源码的扩展也包括注意力、RoPE 和量化入口。初评仍为 56.25，提升条件是复现一个现有方案未覆盖的工作负载缺口，并确定有独立交付价值的小范围改动。 [TinyChat 上游](https://github.com/mit-han-lab/llm-awq/tree/d6e797a42b9ef7778de8ee2352116e0f48a78d61/tinychat) · [扩展构建源码](https://github.com/mit-han-lab/llm-awq/blob/d6e797a42b9ef7778de8ee2352116e0f48a78d61/awq/kernels/setup.py)
