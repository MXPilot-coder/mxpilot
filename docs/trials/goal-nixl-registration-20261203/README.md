# NIXL 的 MACA UCX 注册预检

候选是 NIXL 0.8.0，初估 66.25。固定上游在 Dynamo v0.8.0 的依赖范围。先在目标 C500 的 SDK UCX 上确认其 GPU 内存注册前提，再进入 NIXL 插件和独立进程传输。 [固定上游](https://github.com/ai-dynamo/nixl/tree/08d6094ab1e49240bcc6476be42ea1b04925ba06)

SSH 任务 `nixl-c500-20261203` 的第一次注册探针在 MACA 3.3.0.15 上运行成功。程序分别注册 64 KiB 主机内存和设备内存，校验地址和长度，查询到 `host` 与 `maca` 两种内存类型，并打包出 11 字节和 139 字节的注册键。探针使用节点自带 UCX。 [源码](register.cpp) · [入口](run.sh) · [原始输出](raw/device.log) · [回执](raw/status.json)

未修改的 NIXL 0.8.0 使用固定依赖和 SDK UCX 1.14.0 构建出核心库与 UCX 插件。单张 C500 上，两进程实际分配设备内存，经 NIXL WRITE 双向传了 4 KiB 和 256 KiB。两个接收进程在正常用例均为零差异，故意改一字节时各检出一处差异，缺少对端时进程以约定状态退出。UCX 对 GPU 到 GPU 的 WRITE 采用 `software emulation | tcp/lo`，设备直传门槛失败。 [冻结计划](two-process/plan.json) · [构建回执](two-process/build-02/status.json) · [矩阵](two-process/transfer-06/matrix.csv) · [UCX 日志](two-process/transfer-06/vram-small/rank0.log)

保持同一库和 256 KiB 负载，再对照 UCX 协议选项。启用新协议时，日志显示 `maca_ipc` 已加入端点的 `rma_bw` lane，实际 WRITE 仍由 `tcp/lo` 处理。指定 `UCX_RNDV_SCHEME=put_zcopy` 后结论相同。切到旧协议时两个进程均以 139 退出，堆栈含 `uct_tcp_ep_am_bcopy`。 [对照回执](two-process/stock-path-01/result.json) · [两进程结果](two-process/stock-path-01/matrix.csv)

直接调用 SDK 的 `ucp_put_nbx` 可在省去 NIXL 的情况下复现软件传输。普通 PUT、带发送缓冲区注册句柄的 PUT、再加 `MULTI_SEND` 的 PUT 均完成 256 KiB 双向校验。开启 peer 错误处理时设备到设备 WRITE 选中 `tcp/lo`，关闭时选中 `sysv/memory`。从白名单移除 TCP 并保留共享内存后，仍走 `sysv/memory`。两轮验证了 18 份进程日志的完整字节检查和实际协议。下一轮可用 MACA Runtime 的 IPC 句柄，验证驱动层能否在独立进程之间导入分配，再决定是否适配 NIXL 传输路径。稳定连接上的断开处理仍需验证。 [直接 UCX 回执](two-process/ucp-put-01/result.json) · [探针源码](two-process/ucp-put-control.cpp)
