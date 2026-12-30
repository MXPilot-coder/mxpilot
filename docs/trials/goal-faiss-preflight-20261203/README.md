# FAISS · 60 分选题门槛预检

固定上游 e09c72d189af70cdad6015cdd84178c80c2ca77c，MIT，目标是 C500 原生 GpuIndexIVFFlat 查询。立项初估 62.50，尚无索引负载实测评分。预检限定 checkout、配置、对象编译，没有占用 GPU 运行推理。 [选题记录](../../migration-goal/selection-20261203.md) · [固定计划](plan.json)

- 节点直接 fetch 超时，改用本地生成且核对提交和 SHA-256 的 Git 归档，保持同一上游。 [首次退出](../goal-llama-gguf-20261203/raw/faiss-preflight/run-01/status.json)
- 原始 CMake 找不到 CUDA 编译器。通过 MACA cu-bridge 可识别编译器，但未限制 OpenMP 组件的查找试图探测 OpenMP_CUDA，配置退出 1。 [配置日志](../goal-llama-gguf-20261203/raw/faiss-preflight-retry/run-01/maca-configure.log)
- 将 OpenMP 查找限定到实际链接的 CXX 组件后配置通过。GPU 对象编译只有 3 个对象产出，PTX 寄存器约束和缺失的 thrust::cuda 命名空间导致 make 退出 2。包装器输出的退出码为 0，与底层失败冲突。保留原回执，并以构建日志及产物判为失败。 [原回执](openmp-retry/raw/status.json) · [编译日志](openmp-retry/raw/maca-build.log) · [对象数量](openmp-retry/raw/actual-object-count.txt)

完整试验将在可编译和可链接的原生索引后端就绪后进行。下一处源码核对是 PTX 工具和 Thrust 设备执行策略。
