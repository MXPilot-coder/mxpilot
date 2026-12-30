# LitServe · 公开提交实卡复现

从 Gitlink 公开默认分支提交 `0a75b512cbc53e2a6149988ab45f255abe088437` 生成发布归档，并以同一上游提交 `68c4943be1eeabd18561ac6704b6043459d6fa40` 重建适配。复跑使用单张 MetaX C500、MACA 3.3.0.15、mcPyTorch 2.8.0+metax3.3.0.2。 [公开仓库](https://www.gitlink.org.cn/MXPilot/maca-litserve-32d71703) · [执行脚本](run.sh)

第一次复跑因 Windows 归档中的工作树换行转换在文件摘要检查退出，GPU 评测尚未开始。对同一提交使用 `git -c core.autocrlf=false archive` 重建归档后，32 个文件通过摘要检查。第二轮复跑在新目录和新 GPU 进程中通过全部 3 项检查。 [首次失败](replay-01.log) · [重跑日志](replay-02.log) · [终态](status.json) · [远端文件摘要](remote-evidence.sha256)

固定回归得到 CPU/C500 标签 24/24 一致，准确率 22/24，最大 logit 绝对误差 `1.049041748046875e-05`，18 条设备响应处于有填充的异长批次。设备侧 worker PID 为 929224，与 `mx-smi` 记录一致。原版自动选 CPU、适配版选 C500，隐藏卡时回到 CPU。CPU 和 C500 均拒绝两种非法请求并满足恢复断言。 [原始评测](evaluation.json) · [独立重算](recomputed.json)

独立样本轮使用另外四类 Banking77 工单，24 个输入摘要与公开回归完全不重叠。沿用相同代码、设备、0.03 logit 容差和 75% 质量门槛，全部 3 项检查通过。CPU/C500 标签 24/24 一致，准确率 24/24，最大 logit 绝对误差 `6.198883056640625e-06`，设备 worker PID 940675。 [独立样本计划](holdout-plan.json) · [独立样本轮回执](holdout-01/status.json) · [原始评测](holdout-01/result/evaluation.json) · [文件摘要](holdout-evidence.sha256)
