# GitLink API 官方依据与接入边界

核验日期：2026-11-17。本文仅使用公开官方 HTTP GET；没有登录、使用用户密钥、创建仓库、推送代码或创建 PR。

## 结论

GitLink 官网有自己的 Rails API；不能套用 GitHub/Gitea 的公网 endpoint。已找到正式文档 [GitLink API Reference](https://www.gitlink.org.cn/docs/api)，并与官方 [Gitlink/forgeplus](https://www.gitlink.org.cn/Gitlink/forgeplus) 后端源码交叉核对。

建议接入基址：`https://www.gitlink.org.cn`。API token 通过 `Authorization: Bearer <token>` 发送。身份查询使用 `GET /api/users/me.json`；创建项目使用 `POST /api/projects.json`，私有仓库必须显式设置顶层 `private: true`。这些写接口的路由与字段已查证，但本轮没有执行写入或验证具体用户的权限。

## Endpoint 与响应

| 用途 | 实际请求 | 字段/返回 | 官方依据 |
| --- | --- | --- | --- |
| 当前认证用户 | `GET /api/users/me.json` | 成功直接返回 `user_id`, `login`, `username`, `admin`, `image_url` 等；非统一 `data` 包装 | [文档](https://www.gitlink.org.cn/docs/api#1ae74893b1)，`config/routes.rb:307`、`users_controller.rb:7`、`views/users/me.json.jbuilder:1` |
| 网站用户状态 | `GET /api/users/get_user_info.json` | 未登录也返回 HTTP 200 游客，`login: ""`、`user_id: 2`；不能据 HTTP 状态或 user_id 判断已登录 | `routes.rb:297`、`users_controller.rb:263`；本轮匿名实测 |
| 创建私有项目/仓库 | `POST /api/projects.json`，JSON | 顶层 `user_id`, `name`, `repository_name`, `private: true`，可带 `description`, `project_category_id`, `project_language_id`, `license_id`, `ignore_id` 等；成功源码返回 `{id,name,identifier,login}` | [文档](https://www.gitlink.org.cn/docs/api#80f5dfd187)，`projects_controller.rb:58`、`:414`，`views/projects/create.json.jbuilder:1` |
| 查询仓库 | `GET /api/:owner/:repo.json` 或 `GET /api/:owner/:repo/detail.json` | `project_id`, `repo_id`, `full_name`, `identifier`, `private`, `clone_url`, `ssh_url`, `default_branch`, `empty`, `permission` 等；detail 还含介绍 | [基础文档](https://www.gitlink.org.cn/docs/api#0a366f0c25)、[detail 文档](https://www.gitlink.org.cn/docs/api#ba8983357c)，`routes.rb:564`、`:567` |
| 新版仓库查询 | `GET /api/v1/:owner/:repo.json` | `owner`, `full_name`, `ssh_url`, `clone_url`, `default_branch`, `empty`, `branch_count`, `tag_count` 等 | `config/routes/api.rb:107`、`:109`，`api/v1/projects_controller.rb:8`，`views/api/v1/projects/show.json.jbuilder:1`；本轮匿名实测官方公有仓库 |
| 列 PR | `GET /api/:owner/:repo/pulls.json` | `{status:0,message,open_count,close_count,issues:[...]}`；对象含本地 `pull_request_id` 与 `pull_request_number` | `routes.rb:637`，本轮实测 `/api/Gitlink/forgeplus/pulls` 返回 JSON |
| 创建 PR | `POST /api/:owner/:repo/pulls.json` | 必填 `title`, `head`（源分支）, `base`（目标分支）；显式 `is_original:false` 表示同仓分支，`body` 可选 | [文档](https://www.gitlink.org.cn/docs/api#035779233c)，`routes.rb:637`，`pull_requests_controller.rb:60`，`services/pull_requests/create_service.rb:164`、`:174` |

建仓例子仅用于说明契约，未执行：

```json
{
  "user_id": 123456,
  "name": "mxpilot-research-example",
  "repository_name": "mxpilot-research-example",
  "description": "CUDA to MACA migration research",
  "private": true
}
```

`user_id` 是当前用户 ID 或其拥有创建权限的组织 ID。`Projects::CreateService:43` 检查“自身用户或所属组织”。账号还须满足 `require_profile_completed`（`projects_controller.rb:8`），具体部署可能附加组织配额等限制。

文档把 `description`、分类和语言 ID 标记为必填；当前 master `Projects::CreateForm:7` 只对 `user_id`、`name`、`repository_name` 做 presence 校验，`BaseForm:13-22` 允许不传分类/语言、传入则检查存在性。该差异需要以部署行为为准，不能随意填假 ID。名称最多 50 字符、描述最多 200 字符；仓库标识 2–100 字符，具体正则以服务器校验为准。`Projects::CreateService:75-76` 将 `private:true` 映射为非公开；缺失时默认公开，因此发布器必须显式设置并在创建后查询确认 `private === true`。

PR 请求例子，未执行：

```json
{
  "title": "CUDA to MACA migration research",
  "body": "Source revision, changes, test evidence, limitations",
  "head": "mxpilot/source-sha/run-id",
  "base": "master",
  "is_original": false
}
```

PR 成功源码/文档格式：

```json
{
  "status": 0,
  "message": "响应成功",
  "pull_request_id": 169,
  "pull_request_number": 6,
  "pull_request_status": 0,
  "pull_request_head": "research-branch",
  "pull_request_base": "master",
  "pull_request_staus": "open",
  "id": 266,
  "name": "PR title"
}
```

注意官方字段确实拼为 `pull_request_staus`。`id` 是关联 issue ID，不能当 PR ID；`pull_request_id` 与底层 PR number 也不可混为一谈。同仓与 fork 请求语义不同；fork 还涉及 `fork_project_id`、`merge_user_login`，本项目首版优先使用专用仓库内部研究分支。源码会校验重复 PR、相同分支/无差异、用户权限与资料完整性（`CreateService:174-190`、`pull_requests_controller.rb:2-8`）。

## 认证与成功判定

官方 `ApplicationController#user_setup`（`app/controllers/application_controller.rb:306-337`）明确：

1. `Authorization` 以 `Bearer` 开头时，先尝试 Doorkeeper；否则按用户 `gitea_token` 查找，再尝试 Bot JWT。
2. `access_token` 参数也可查找 `gitea_token`。接入应使用请求头，避免把 token 放进 URL、日志或远程地址。
3. 网站 cookie/autologin 走另一条会话路径，不应把网页 cookie token 与 API token 混用。

本轮没有验证用户给出的密钥属于哪一种 token，也没有认证请求。源码中的 `POST /api/v1/users/access_token` 是已登录用户再验证密码后取 token 的接口（`api/v1/user_tokens_controller.rb:3-8`），不应当匿名 token 验证/登录入口使用。

成功判定必须同时检查 HTTP、Content-Type、JSON 业务错误与实体字段。GitLink 多个错误返回 HTTP 200：本轮 `GET /api/users/me.json` 无认证返回 `{"status":401,"message":"请登录后再操作"}`。`GET /api/v1/user` 返回 HTTP 200、JSON `status:404`；`/api/swagger.json` 等地址则 HTTP 200 返回 SPA HTML。不能把它们当身份核验成功或 API 文档。

仓库 detail 的 `status:1` 是项目状态，不能套用“所有非零 status 都失败”的规则。需按 endpoint 验证业务结果：whoami 应有非空 `login`/有效 `user_id`，仓库查询应匹配 `full_name`/ID，PR 创建须 `status:0` 且有 PR ID。

## 标准 Git push 认证边界

官方公有仓库查询实际返回：

```text
clone_url: https://gitlink.org.cn/Gitlink/forgeplus.git
ssh_url:   git@gitlink.org.cn:Gitlink/forgeplus.git
```

本轮对 `https://gitlink.org.cn/Gitlink/forgeplus.git/info/refs?service=git-upload-pack` 做匿名只读 GET，得到 HTTP 200、`application/x-git-upload-pack-advertisement`，HEAD 为 `9ec012a3829e76ec71a6bb768bd0b2499f369ea9`。这证明官方 clone URL 使用标准 Git smart HTTP；它不证明任何账号的 push 权限。

尚未找到足够直接的官方公开依据，证明当前线上部署接受“API token 作为 HTTPS Basic password”的确切方式、用户名要求或作用域。`forgeplus` README 明确其仓库引擎依赖 Gitea，但不能据此把 Gitea 默认 PAT/push 规则当线上已验证契约。`routes.rb:1138-1139` 有 `gitauth/*url` 回调，当前 master 公开目录未找到对应 `GitsController`，不能据该残留路由推断认证实现。

因此：API Bearer token 认证与 Git push 认证应独立验证；首次真实发布前用已批准的专用仓库、受控凭据 helper/SSH key 和普通非强制 push 验证。token 不写进 remote URL。首轮发布可以把“创建私有仓库并查询验证”和“推送研究分支”分阶段，push 未验证时准确报告待配置，不能自动假定成功。本轮没有调用 receive-pack，也没有执行 push/PR。

## 官方来源与本轮证据

源码基线：官方 master 当前根提交 `9ec012a3829e76ec71a6bb768bd0b2499f369ea9`，仓库页面显示 2026-11-04。研究时从官方 API 读取文件内容；源码可能与线上部署版本不同。

| 来源 | 链接/定位 |
| --- | --- |
| 正式 API 文档 | https://www.gitlink.org.cn/docs/api |
| 官方仓库与 README | https://www.gitlink.org.cn/Gitlink/forgeplus ，README.md:211 直接链接 API 文档 |
| 主要路由 | https://www.gitlink.org.cn/Gitlink/forgeplus/tree/master/config/routes.rb |
| v1 路由 | https://www.gitlink.org.cn/Gitlink/forgeplus/tree/master/config/routes/api.rb |
| 认证 | https://www.gitlink.org.cn/Gitlink/forgeplus/tree/master/app/controllers/application_controller.rb （306–337） |
| 建仓参数/权限 | https://www.gitlink.org.cn/Gitlink/forgeplus/tree/master/app/controllers/projects_controller.rb （7–8、58–64、414–417） |
| 建仓校验 | https://www.gitlink.org.cn/Gitlink/forgeplus/tree/master/app/forms/projects/create_form.rb （7–22） |
| 建仓服务 | https://www.gitlink.org.cn/Gitlink/forgeplus/tree/master/app/services/projects/create_service.rb （43–76） |
| 建仓返回 | https://www.gitlink.org.cn/Gitlink/forgeplus/tree/master/app/views/projects/create.json.jbuilder |
| PR 服务 | https://www.gitlink.org.cn/Gitlink/forgeplus/tree/master/app/services/pull_requests/create_service.rb （164–195） |
| PR 返回 | https://www.gitlink.org.cn/Gitlink/forgeplus/tree/master/app/views/pull_requests/create.json.jbuilder ，同目录 `_detail.json.jbuilder` |
| 实测公有仓库 JSON | https://www.gitlink.org.cn/api/Gitlink/forgeplus/detail.json |
| 实测匿名 whoami | https://www.gitlink.org.cn/api/users/me.json |

文件的公开 API 读取形式：`GET https://www.gitlink.org.cn/api/Gitlink/forgeplus/readme.json?ref=master&filepath=config/routes.rb`。其 `encoding` 字段标为 base64，但本轮 `content` 实际是明文；读取时应核对 `path`，不能重复解码或把默认 README 当请求文件。本文未保存官网全文或源码中与任务无关的敏感示例。
