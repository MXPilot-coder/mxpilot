# Gitlink 自动发布器

MXPilot 已加入一个本机 Publisher 边界。它把远程 Worker 的职责和 Gitlink 的发布凭据分开：Worker 只产生经过评测的 artifact，Publisher 在 Windows 本机重新校验字节、许可证、secret scan 和 manifest digest 后，才可以创建仓库和推送研究分支。

## 当前状态

- Gitlink 官方 API 已核对：`GET /api/users/me.json`、`GET /api/users/get_user_info.json`、`POST /api/projects.json`、仓库 detail 查询和 Pull Request 路由。
- 令牌通过 `Authorization: Bearer` 做账号核验；不会写进 URL、Git remote、日志或任务文件。
- 令牌保存在 Windows 当前用户 DPAPI 加密文件 `.data/publisher-credential.dpapi.json`。浏览器接口不接收 token 字段。
- `backend/publish-bundle.mjs` 只接受显式列出的源码、补丁和报告，校验固定 source commit、许可证、UTF-8、大小、SHA256、路径、符号链接和敏感内容。
- `backend/publisher.mjs` 提供本机 Publisher 状态、策略、产物提交、人工审核和发布重试接口。
- Git push 使用临时的进程内 credential helper 和 HTTPS smart protocol。2026-11-17 已在 `MXPilot` 个人命名空间完成真实公开建仓、推研究分支和远端 commit 校验；PR 尚未实现。

## 本次真实联调

- 产品源码：<https://www.gitlink.org.cn/MXPilot/mxpilot-console>，39 个显式审核文件，研究分支 `mxpilot/console/v020-20261117`，commit `8986d50437507748335d0925a2d361e2128c90a2`。
- 控制台自动创建的验收报告仓库：<https://www.gitlink.org.cn/MXPilot/maca-mxpilot-console-cdffbf00>，研究分支 `mxpilot/8986d5043750/86ff6f877955`，commit `7973f2c0a9bfebcf493924cbae35a53635ca5c0c`。
- 后者通过本机接口完成策略保存、显式 manifest 导入、摘要/策略版本审核、自动建仓与 push，状态为 `completed / remote_commit_verified`。
- 已匿名下载公开报告分支，重新计算 3 个输入文件 SHA256，并核对生成的 manifest digest；均一致。
- 完整本机测试 60/60 通过。公开源码快照附带测试 45/45 通过；两个包含刻意凭据或签名 URL 样本的测试文件保留本机，公开 README 已说明，没有放宽扫描器。

本次完成软件发布验证，没有派发远程模型或 GPU 任务，也没有新增 CUDA→MACA 正确性或提速结论。源码快照保留发布时的文档和范围；本地本文记录随后取得的真实验证结果。

## 绑定账号

在本机 PowerShell 交互输入令牌，令牌只通过 stdin 进入本机脚本：

```powershell
Set-Location S:\cuda-maca-workbench
$token = Read-Host 'Gitlink token' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($token)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  $plain | node scripts/bind-gitlink.mjs
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  $plain = $null
}
```

输出只包含账号名、账号 ID 和 DPAPI 状态。绑定会调用 `whoami`，游客响应、HTML 页面、HTTP 200 业务错误都不会被当作认证成功。

## 发布边界

公开发布策略只能绑定当前已认证账号自己的命名空间，并且要求 `public_reviewed_only=true`。发布顺序为：

1. Worker/Verifier 生成显式 artifact manifest。
2. Publisher 重新计算每个文件的大小和 SHA256，拒绝模型权重、数据集、私钥、签名 URL、`.env` 和 Mock 证据。
3. 本机操作方核对完整文件文本、许可证、公开内容和当前策略版本，固定 manifest digest；已获用户授权时可由代理协助审查。
4. Publisher 查询同名仓库；无法证明是本 Publisher 创建的仓库时停止，绝不覆盖或 force push。
5. 创建新仓库后只推送 `mxpilot/<source-sha>/<run-id>` 研究分支，并通过 `ls-remote` 核实远端 commit。
6. push 失败时重试复用同一仓库映射和同一 manifest digest；每次从重新验证的内容创建全新目录，以固定提交时间产生相同的无父提交，不复用旧 `.git` 或后来添加的文件。

历史报告、`not_measured`、`partial`、`no_gain` 和失败结果可以作为研究记录发布，但不会被改写成成功优化。公开发布不包含模型权重、大数据集或短期下载票据。

## 本机接口

经 Local Bridge 同源会话访问：

- `GET /local/v1/publisher/status`
- `POST /local/v1/publisher/test`
- `PUT /local/v1/publisher/policy`
- `POST /local/v1/publisher/bundles`
- `GET /local/v1/publisher/bundles/{id}`：返回供审核的实际文本内容。
- `POST /local/v1/publisher/bundles/{id}/approve`
- `POST /local/v1/publisher/publications`
- `POST /local/v1/publisher/publications/{id}/retry`

这些接口只接受结构化 manifest 和审核字段，不接受浏览器传入 token。审核绑定 `policy_version`、bundle 版本和固定摘要；策略、命名空间或可见性变化后必须重新审核。详细请求格式见 `LOCAL_PUBLISHER_API.md`。

## 证据与限制

当前账号的公开建仓与 Git HTTPS push 已分别实测通过。后续运行仍可能因权限、平台配额或网络变化失败，状态以每次发布的远端校验为准。

当前没有远端 artifact 自动监听，也没有 PR 或自动合并。策略版本变化后，旧失败发布不会自动继承新授权；需要新的 run_id/产物包并重新审核，详见本机 API 文档。

远程 Claude Code 不获得 Publisher 凭据。它只能向控制面提交 artifact；本机 Publisher 负责公开发布前的最后校验。
