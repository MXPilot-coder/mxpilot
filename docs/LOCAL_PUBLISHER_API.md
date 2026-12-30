# 本机 Publisher API

此接口由 Windows 本地 Local Bridge 提供，前缀为 `/local/v1/publisher`，不属于远端 `/api/v1` OpenAPI 的发布能力。切换 Mock、Legacy、V1 不会把本机 Publisher 变成远端控制面的 Publisher；本机启用发布策略后会访问真实 GitLink，界面必须明确这一点。`GET /local/v1/publisher/status` 的 `scope` 固定为 `local_publisher`。

当前流程：显式导入文本产物 → 校验内容、来源和摘要 → 本机用户确认审核 → 根据已启用策略排队 → 建立或核对仓库 → 推送固定研究分支 → 查询远端 commit。未实现远端产物监听、定时取件或 PR 创建；不会把 Mock 产物发布为真实结果。API 与源码依据另见 [GitLink 调查](GITLINK_API_RESEARCH.md)；文件清单规则见 [publish-bundle.mjs](../backend/publish-bundle.mjs)。

## 会话、CSRF 与幂等

服务仅接受本机 `127.0.0.1:<port>` 或 `localhost:<port>` Host；提供 Origin 时必须同源，跨站请求被拒绝。

1. `GET /local/v1/session` 取得 `csrf_token`，浏览器保存服务设置的 `mxpilot_session` cookie（HttpOnly、SameSite=Strict）。其他本机 API 请求须带该会话 cookie。
2. 所有写请求（包括 `POST /test`）必须携带 `X-CSRF-Token` 和 `Idempotency-Key`。幂等键长度为 8–200 字符；同一逻辑请求重试使用原键。同一键换 method、route 或 body 返回 409 `IDEMPOTENCY_CONFLICT`。
3. 请求体为 JSON，Local Bridge 整个 body 上限 **1 MiB**。虽然底层 bundle 校验器有 2 MiB 单文件、12 MiB 总文件限制，通过本机 HTTP 导入仍受 1 MiB body 限制。该限制包含 JSON 转义和元数据。
4. 会话与 CSRF token 用于本机请求校验。Gitlink 发布令牌只经 `POST /credential` 或 `npm run gitlink:bind` 的 stdin 传入，保存到当前 Windows 用户的 DPAPI。状态接口返回凭据是否已配置。其它发布接口拒绝令牌、密码和私钥字段。

浏览器调用示例（与当前 Console 同源）：

```js
const session = await fetch('/local/v1/session', {
  credentials: 'same-origin'
}).then(response => response.json());

const response = await fetch('/local/v1/publisher/test', {
  method: 'POST', credentials: 'same-origin',
  headers: {
    'Content-Type': 'application/json',
    'X-CSRF-Token': session.csrf_token,
    'Idempotency-Key': crypto.randomUUID()
  },
  body: '{}'
});
const result = await response.json();
if (!response.ok) throw new Error(result.error?.code);
```

## 接口

成功响应直接返回下表对象，不统一包裹为 `data`。失败由 Bridge 返回 `{error:{code,message,details,...}}`，HTTP 状态表示本机操作结果；上游 HTTP 200 业务错误会转换为错误。

| 方法与路径（统一前缀 `/local/v1/publisher`） | Body | 成功响应 |
| --- | --- | --- |
| `GET /status` | 无 | 200，`credential`, `account`, `policy`, `bundles`, `publications`, `capabilities` |
| `POST /credential` | `{token}` | 200，核对账号后以 DPAPI 加密保存，返回账号和 `write_permission:"not_tested"` |
| `POST /test` | `{}` | 200，`{account,authenticated:true,write_permission:"not_tested"}`；核验已绑定凭据身份，不建仓、不推送 |
| `PUT /policy` | 见下节 | 200，新策略对象；每次成功保存版本加 1 |
| `POST /bundles` | `{manifest:{...}}` | 201，公开 bundle 元数据；不会返回文件 `content` 或 `sourcePath` |
| `GET /bundles/:id` | 无 | 200，`{id,version,manifest_sha256,manifest,review}`；manifest 包含显式文件 `content`，用于审核实际内容，同样要求本机会话与同源权限 |
| `POST /bundles/:id/approve` | `expected_version`, `manifest_sha256`, `policy_version`, `license_confirmed:true`, `content_reviewed:true` | 200，审核后的 bundle；策略已启用时自动生成并启动发布 |
| `POST /publications` | `bundle_id`, `policy_version` | 202，发布对象；只接受已审核、摘要固定且策略允许的 bundle |
| `POST /publications/:id/retry` | `expected_version` | 202，原发布对象重新入队；要求当前状态 `failed` 且原 `policy_version` 仍有效 |

`GET /status` 供主动刷新，没有本机发布专用 SSE 或 operation endpoint。`202` 表示排队成功；不能据此显示已推送。`POST /test` 会保存当前账号，账号返回字段为 `login`、`user_id`、`display_name`、`profile_completed`，不含邮箱、手机号或 token。账号资料状态来自同一身份的两次 GitLink 查询；身份不一致会停止。

## 策略

通过 `/credential` 绑定并验证账号，或用 `/test` 重新核验已绑定账号。更换为其它账号时需重新启用发布策略。策略只支持已认证账号的个人命名空间。产物可以在绑定凭据前导入并审核。

```json
{
  "expected_version": 1,
  "enabled": true,
  "namespace": "verified-account-login",
  "visibility": "private",
  "repo_prefix": "maca-"
}
```

- `expected_version` 必须等于当前 `policy.version`。
- `enabled` 仅严格布尔值 `true` 启用。
- `visibility` 只能是 `private` 或 `public`；公开自动发布额外要求本次 body 明确含 `public_reviewed_only:true`。
- `repo_prefix` 为 0–20 个小写字母、数字或连字符；省略时默认 `maca-`。
- 返回策略固定 `auto_create_repo:true`、`auto_push_branch:true`、`reviewed_only:true`。不提供放宽审核的开关。

初始策略 `enabled:false`。关闭或修改策略后，旧发布的 `policy_version` 不会自动升级；重试会返回 `PUBLISH_POLICY_CHANGED`。当前没有为旧 publication 重新授权的入口：需要生成新的 `run_id`、重新导入并审核新的 bundle，旧记录仍保留原策略。服务不会自动把旧授权迁移到新策略，也不能靠重复请求绕过。

## 显式 bundle

导入对象的 `manifest` 必须包含 `schema_version:1`、非空 `run_id`、固定 `source`、`evidence` 和 1–200 个文件。示例报告的内容摘要与 UTF-8 字节数相符：

```json
{
  "manifest": {
    "schema_version": 1,
    "run_id": "run-example",
    "source": {
      "repository_url": "https://github.com/example/project",
      "commit": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "license": "Apache-2.0"
    },
    "evidence": {
      "status": "not_measured",
      "outcome": "Validation pending"
    },
    "files": [{
      "path": "REPORT.md",
      "kind": "report",
      "content": "Validation pending.\n",
      "sha256": "05aabf67c8031f1aa55a940366dd9026a96264484e2f9f932d4d526ae8418464",
      "size_bytes": 20
    }]
  }
}
```

示例中的来源与 commit 仅展示字段结构；导入真实成果时必须替换为实际来源、完整 revision、许可证及如实证据。`evidence.status` 与 `outcome` 记录报告状态，发布器不把 `not_measured` 或失败结果改写为成功。

`source.repository_url` 只允许无凭据、无 query/hash 的 HTTP(S) 地址；`commit` 必须是完整 40–64 位十六进制 SHA；`license` 非空。可选 `subdirectory` 为规范相对路径。

每个文件必须提供 POSIX 相对 `path`、允许的 `kind`、UTF-8 字符串 `content`、正确 `sha256` 和精确 `size_bytes`。本机浏览器入口不接受 `sourcePath`，不会替远端 Agent 读取任意本机路径。禁止路径穿越、凭据文件、版本控制元数据、模型权重/归档二进制与检测到的秘密或签名 URL。允许 kind：`source_diff`, `source_code`, `benchmark_summary`, `correctness_report`, `manifest`, `report`, `license`, `documentation`, `environment`, `checkpoint`，仍须符合文本扩展名与内容限制。

可选顶层 `manifest_sha256` 必须与服务端规范化清单摘要一致；省略时服务端计算并返回。文件 `content` 不进入公开 bundle 响应，但实际文件 hash、大小、kind 与固定来源参与摘要。相同摘要再次导入返回已有 bundle ID，保留原审核状态。

审核请求：

```json
{
  "expected_version": 1,
  "manifest_sha256": "服务端返回的64位摘要",
  "policy_version": 2,
  "license_confirmed": true,
  "content_reviewed": true
}
```

审核前通过 `GET /bundles/:id` 展示实际文件文本，再取得当前策略版本。审核绑定具体 bundle 版本、摘要与 `policy_version`；策略已变化或缺少正确版本时返回 409 `PUBLISH_POLICY_CHANGED`，两个确认均须为布尔 `true`。这一步表示本机用户已审核实际发布内容及许可证。没有审核的 bundle 不能通过手动 `/publications` 绕过。

## 发布、重试与磁盘边界

同一 bundle 复用一个 publication ID；源仓库与本机 namespace 形成固定仓库映射。首次建仓前若发现同名仓库但缺少本发布器记录或创建标记，停止并报告碰撞；不会把无关现有仓库当成目标。创建后重新查询身份与可见性。

状态为 `queued`、`running`、`completed` 或 `failed`。`stage` 表示最近阶段，如 `validating`、`repository_lookup`、`creating_repository`、`preparing_git`、`pushing_branch`、`remote_commit_verified`。完成必须有远端 commit 核验；检查 `status === "completed"`、`remote_verified` 和 `commit`。失败保留脱敏 `error:{code,message,retryable}`。`retryable` 是提示，重试仍需原版本、审核与策略验证。

研究分支形式为 `mxpilot/<source-sha-prefix>/<run-digest-prefix>`，不合并、不 force push。每次尝试从固定审核内容写入新 checkout，隔离旧目录被修改或额外文件混入；使用 publication 的固定 `created_at` 作为 Git 时间以保持同产物重试的提交稳定。重试先查询原仓库/分支；已存在的不同提交不会被覆盖。

服务重启将原 `running` 记录改为 `failed`、`stage:"interrupted"`、`error.code:"PUBLISHER_INTERRUPTED"`，并持久化。`queued` 记录在策略仍启用时可继续排队。磁盘 `publisher-state.json` 保存脱敏账号、策略、显式文本 bundle、审核与发布元数据；令牌只保存在单独的 DPAPI 凭据文件，不放入该状态或 HTTP 响应。

## 主要错误

| HTTP | code | 处理 |
| --- | --- | --- |
| 400 / 401 / 403 | `IDEMPOTENCY_KEY_REQUIRED`, `SESSION_REQUIRED`, `CSRF_REJECTED`, `HOST_REJECTED`, `ORIGIN_REJECTED` | 恢复同源本机会话及请求头 |
| 409 | `IDEMPOTENCY_CONFLICT`, `VERSION_CONFLICT`, `BUNDLE_VERSION_CHANGED`, `PUBLISH_POLICY_CHANGED` | 刷新版本，核对请求与原授权；幂等冲突不能换 key 偷渡同一操作 |
| 403 / 422 | `LOCAL_PUBLISHING_DISABLED`, `PUBLISH_NAMESPACE_INVALID`, `PUBLISH_POLICY_INVALID`, `PUBLIC_REVIEW_REQUIRED` | 修正策略或显式确认公开审核边界 |
| 404 | `BUNDLE_NOT_FOUND`, `PUBLICATION_NOT_FOUND`, `LOCAL_PUBLISHER_ROUTE_NOT_FOUND` | 核对本机记录 ID 与路径 |
| 409 / 422 | `PUBLISH_REVIEW_REQUIRED`, `BROWSER_FILE_PATH_REJECTED`, `BUNDLE_*` | 审核摘要/许可证/实际内容，或修复 manifest、文件 hash/大小、内容与路径 |
| 401 / 503 | `GITLINK_AUTH_FAILED`, `GITLINK_ACCOUNT_CHANGED`, `GITLINK_CREDENTIAL_REQUIRED`, `PUBLISHER_VAULT_*` | 核对已绑定凭据与当前 Windows 用户环境 |
| 401 / 403 / 404 / 502 / 503 | `GITLINK_ACCESS_DENIED`, `GITLINK_NOT_FOUND`, `GITLINK_API_REJECTED`, `GITLINK_UNREACHABLE` | 查看脱敏错误；API 认证成功不等于已验证建仓或 push 权限 |
| 409 | `PUBLISH_REPOSITORY_COLLISION`, `PUBLISH_REPOSITORY_CHANGED`, `PUBLISH_MAPPING_CHANGED`, `GITLINK_VISIBILITY_MISMATCH` | 停止推送，核对仓库身份、创建记录与可见性 |
| 409 / 503 | `PUBLISH_BRANCH_EXISTS`, `GIT_PUBLICATION_FAILED`, `PUSH_NOT_VERIFIED` | 核对原研究分支/commit；恢复连接后重试同一 publication |

原始 Git 输出、上游错误正文或秘密不应出现在用户响应。UI 应展示 `code`、脱敏 message、失败阶段和可操作原因；`POST /test` 的 `authenticated:true` 只代表身份认证，仍须以 publication 的远端提交核验判断发布完成。
