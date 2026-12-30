# 手动导入研究来源

在“项目发现”点击“导入来源”，粘贴公开 HTTPS 链接或 DOI。保存后进入“我的来源”，可搜索标题、作者、仓库、DOI 或 commit，按代码仓库/论文筛选，每页显示 12 条。

支持的输入：

| 来源 | 示例 | 元数据读取 |
| --- | --- | --- |
| GitHub 仓库根地址 | `https://github.com/NVIDIA/cuda-samples` | GitHub 公开 API，读取仓库、许可证和默认分支或指定版本的 commit。 |
| arXiv | `https://arxiv.org/abs/2205.14135`、对应 PDF 链接、`arxiv:2205.14135` | arXiv Atom API，读取标题、作者与摘要。 |
| DOI | DOI 标识符、`doi:` 前缀或 `https://doi.org/...` | Crossref / DataCite 元数据。 |
| 论文网页 | 公开 HTTPS 页面 | citation / Open Graph / HTML title 元数据。 |

补充标题独立保存为 `user_title`，界面明确标注为用户填写。仓库版本填写在独立的“分支、标签或 commit”字段中。论文可关联一个 GitHub 仓库；系统核对仓库公开可访问，论文与代码的对应关系仍属于用户提供的信息。

导入只是登记来源，不创建运行、不克隆代码、不调用模型或远程 GPU。来源标题可读取不等于 CUDA 相关性、代码安全、可执行性或迁移正确性已经验证。

## 保存和去重

来源库独立保存在 `.data/source-library.json`，刷新网页和重新启动本地服务后仍保留。原来的 74 条检索档案、远端项目/运行、SSH 配置、发布记录均使用原有存储，不被导入覆盖。

GitHub 按仓库去重，忽略大小写、尾部 `/` 与 `.git`；arXiv 的 abs/PDF 和版本链接按论文 ID 去重；DOI 按规范化标识符去重；普通网页按去掉 fragment 的完整 URL 去重。重复导入返回原记录，不替换原标题、版本或元数据，也不重新访问来源。两种不同入口指向同一论文时，首版不会自动跨 DOI/arXiv/网页合并。

网络故障、限流或缺少可解析元数据时，可保存的来源明确标为 `pending_metadata`；未知字段保留为空。已确认不存在的 GitHub/arXiv 来源会报错，关联仓库无法核实也会阻止保存。DOI 在某个注册机构查不到不等于 DOI 不存在。首版没有自动重试或元数据刷新任务。

写入串行、带锁并使用临时文件原子替换；损坏文件返回 `SOURCE_LIBRARY_INVALID`，不会清空重建。若异常退出遗留 `.data/source-library.json.lock` 并持续显示 `SOURCE_LIBRARY_BUSY`，先备份整个 `.data`，确认没有服务正在写来源库，再清理遗留锁；不要在活跃写入期间删除锁。

## 本地接口

这些是 Local Bridge 接口，独立于远程 `console-api-v1-draft`，Legacy 或远端离线时也能使用：

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/local/v1/source-library` | 返回完整 `items`，`schema_version: 1`。 |
| POST | `/local/v1/source-library/preview` | 校验并获取元数据，不保存。 |
| POST | `/local/v1/source-library/import` | 首次保存返回 201；已存在或幂等重放返回 200。 |

写入示例：

```json
{
  "url": "https://github.com/NVIDIA/cuda-samples",
  "requested_ref": "master"
}
```

`url` 必填；`title`、论文的 `repository_url`、仓库的 `requested_ref` 可选。所有接口需要本机会话，写操作还要求同源、`X-CSRF-Token` 与 `Idempotency-Key`。同一个幂等键用于不同请求返回 409。

导入返回 `{item, duplicate, created, execution_authorized:false, demo:false}`。记录包含来源 URL、规范键、标题/用户标题、作者、commit、许可证、获取时间、元数据来源、检查结果、警告及 `ingestion: "metadata_only"`。没有实测结果或迁移评分。

仅访问公开 HTTPS 标准端口，拒绝 URL 凭据、敏感查询参数和内网地址；每次重定向重新验证，DNS 解析地址经检查后固定用于连接，请求有时间、内容大小与重定向次数限制。不转发本机会话、SSH 或 Gitlink 凭据。

## 验证边界

`tests/source-library.test.js` 覆盖来源规范化、元数据解析、去重、持久化和网络/文件安全边界；`tests/source-library-bridge.test.js` 用隔离临时数据目录检查会话、同源、CSRF、幂等、离线独立工作及原档案不变；`tests/source-library-ui.test.js` 检查筛选、分页、未知状态和 HTML 转义。测试注入的数据不进入日常工作台。

新后端模块需要正常重启本地 Bridge 才会生效。更新静态页面本身不会让已经运行的旧 Node.js 进程加载新接口。

2026-11-18 已经用户授权正常重启并完成浏览器验收：真实导入 NVIDIA/cuda-samples 与 FlashAttention DOI；变体仓库链接返回“已保存”且仍为两条记录，搜索、类型筛选与网页刷新保存均通过。原配置、74 条档案、旧模拟记录、发布记录和 known_hosts 与重启前备份的 SHA256 一致。验收明细见 [本地验收记录](SOURCE_LIBRARY_VERIFICATION.json)，外部接口观测见 [真实联网记录](SOURCE_LIBRARY_NETWORK_CHECK.json)。本次 arXiv API 超时，未声称成功取得其元数据。
