# GVS 项目记录平台只读开放接口（v1）

面向研发横向评审和数据分析，提供项目、研发过程记录、techexcel 任务、每日维度快照、评审标准和已入库结论文档的只读接口。

## 1. 认证与安全

所有 `/api/open/v1/*` 接口都需要 Bearer 令牌：

```http
Authorization: Bearer <令牌>
```

系统管理员（`sys_admin`）在「角色与功能 → 开放接口」创建令牌。完整令牌只在创建时显示一次，平台只保存 SHA-256 哈希。仅拥有项目管理能力的非 `sys_admin` 角色不能管理开放接口。

- **项目范围**：`allProjects=true` 才表示全部项目；否则 `projectScopes` 必须至少包含一个项目编码，空选择会被拒绝，避免误发全量令牌。
- **限流**：每个令牌独立限流，默认 60 次/分钟，可配置 1～1000 次/分钟。
- **审计**：有效令牌的每次请求写入 `audit_logs`，包含令牌、路径、项目、HTTP 状态和是否触发限流。
- **脱敏**：记录不返回 `author_id` / `author_name`；任务不返回源负责人姓名；结论文档不返回提交人和审核人信息。
- **只读**：开放接口只提供 GET，不提供数据修改能力。
- **入库边界**：结论文档只返回 `archived`，待审核和驳回文档不会通过开放接口泄露。

响应包含限流头：

```http
X-RateLimit-Limit: 60
X-RateLimit-Remaining: 58
X-RateLimit-Reset: 1786800000
```

触发 429 时还返回 `Retry-After` 秒数。

## 2. 通用参数与返回

### 分页

支持分页的接口使用：

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `page` | 1 | 页码，从 1 开始 |
| `pageSize` | 50 | 每页 1～100 条 |

返回结构：

```json
{
  "items": [],
  "total": 123,
  "page": 1,
  "pageSize": 50
}
```

### 项目范围

`records`、`tasks`、`dimensions`、`conclusion-docs` 支持可选 `projectCode`：

- 不传时返回令牌范围内的全部项目数据。
- 传入时只返回该项目；项目不存在返回 404，超出令牌范围返回 403。
- 项目范围令牌调用 `dimensions` 时，只返回带 `projectCode` 的项目级维度，不返回其他项目参与形成的全局聚合值。

## 3. 接口

### 3.1 令牌信息

`GET /api/open/v1/meta`

返回令牌名称、项目范围、限流配置和最新快照日期。

### 3.2 项目清单

`GET /api/open/v1/projects`

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `q` | 否 | 按项目编码、名称或 techexcel 原名搜索 |
| `page`、`pageSize` | 否 | 分页 |

示例：

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "$BASE_URL/api/open/v1/projects?q=1A2601"
```

返回项：

```json
{
  "code": "1A2601",
  "name": "IoT 平台功能迭代",
  "techexcelName": "1A2601-IoT平台功能迭代",
  "businessUnit": "云产品线",
  "archived": false
}
```

### 3.3 研发过程记录

`GET /api/open/v1/records`

| 参数 | 说明 |
| --- | --- |
| `projectCode` | 项目编码 |
| `type` | 记录类型；`all` 或不传表示全部 |
| `section` | 板块：software / hardware / structure / id / manager / product |
| `taskId` | 关联的 techexcel 任务号 |
| `tag` | 精确匹配单个标签 |
| `from`、`to` | 创建日期范围，格式 YYYY-MM-DD |
| `q` | 记录内容关键词 |
| `page`、`pageSize` | 分页 |

返回项包含记录 ID、项目、板块、类型、正文、图片路径、标签、标准引用、任务号、来源和时间；不包含作者 ID 或姓名。

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "$BASE_URL/api/open/v1/records?projectCode=1A2601&type=issue&tag=%E7%94%B5%E6%BA%90&pageSize=20"
```

标准引用格式：`标准编码@版本:条款号`，例如 `HW-SCH@V1.0:2.1`。

### 3.4 techexcel 任务

`GET /api/open/v1/tasks`

| 参数 | 说明 |
| --- | --- |
| `projectCode` | 项目编码 |
| `status` | 任务状态，精确匹配 |
| `assignee` | 平台用户 ID；未匹配用户不会命中 |
| `q` | 任务标题或任务号关键词 |
| `page`、`pageSize` | 分页 |

返回任务标题、分类、状态、优先级、里程碑、平台负责人 ID、计划/实际时间、工时和同步时间。源负责人姓名默认不返回。

### 3.5 每日维度快照

`GET /api/open/v1/dimensions`

| 参数 | 说明 |
| --- | --- |
| `date` | 快照日期，默认最新日期，格式 YYYY-MM-DD |
| `dimension` | project / section / type / task / assignee / time / tag |
| `projectCode` | 只返回该项目的项目级维度 |

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "$BASE_URL/api/open/v1/dimensions?projectCode=1A2601&dimension=tag"
```

返回示例：

```json
{
  "date": "2026-12-08",
  "items": [
    {
      "dimension": { "projectCode": "1A2601", "tag": "电源" },
      "dimensionType": "tag",
      "metric": "record_count",
      "value": 3
    }
  ],
  "total": 1
}
```

指标包括 `record_count`、`task_count`、`open_task_count`、`task_completed_count`、`conclusion_count`、`conclusion_archived_count`。未出现的组合表示数量为零。负责人维度中，已匹配平台用户使用 `assigneeId`，未匹配的源姓名不会返回，而是用不可逆的 `sourceKey` 作为匿名对齐键。

快照由服务每天自动生成，也可由管理员在开放接口管理页手动生成。重复生成同一天会替换该日快照，不产生重复行。

### 3.6 评审标准

`GET /api/open/v1/standards`

| 参数 | 说明 |
| --- | --- |
| `code` | 标准编码；传入后返回该标准的版本和条款 |
| `version` | 查看的历史版本，默认当前版本 |
| `includeClauses` | 为 1 时返回版本和条款；`code` 不为空时默认包含 |

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "$BASE_URL/api/open/v1/standards?code=HW-SCH&version=V1.0"
```

只返回启用中的标准；历史记录仍可在平台内回查已停用标准的既有引用。

### 3.7 已入库结论文档

`GET /api/open/v1/conclusion-docs`

| 参数 | 说明 |
| --- | --- |
| `projectCode` | 项目编码 |
| `docType` | risk_report / review_summary / project_retro / custom |
| `tag` | 精确匹配单个标签 |
| `q` | 标题或正文关键词 |
| `page`、`pageSize` | 分页 |

只返回审核通过的文档，包含来源类型和来源 ID，便于回查 AI 报告或评审记录；不返回提交人、审核人及其 ID。

## 4. 错误码

错误返回：

```json
{
  "error": "错误说明",
  "code": "可选的机器可读错误码"
}
```

| HTTP | code | 场景 |
| --- | --- | --- |
| 401 | `OPEN_API_UNAUTHORIZED` | 缺少 Bearer 令牌或令牌无效 |
| 403 | `OPEN_API_TOKEN_INACTIVE` | 令牌停用或过期 |
| 403 | `PROJECT_SCOPE_DENIED` | 项目不在令牌范围内 |
| 404 | `PROJECT_NOT_FOUND` | 指定的项目不存在 |
| 429 | `OPEN_API_RATE_LIMITED` | 超过令牌每分钟限流 |

## 5. 管理接口

以下接口需要 `sys_admin` 系统管理员权限，不使用开放令牌：

| 接口 | 说明 |
| --- | --- |
| `GET /api/admin/open-api/tokens` | 令牌列表，不包含完整令牌和哈希 |
| `POST /api/admin/open-api/tokens` | 创建令牌，完整令牌只在此响应出现一次 |
| `PUT /api/admin/open-api/tokens/:id` | `status=active` 启用，`disabled` 停用 |
| `POST /api/admin/dimensions/snapshots/run` | 强制重新生成指定日期的快照，默认当天 |
| `GET /api/dimensions` | 维度定义和最新快照日期 |
| `GET /api/dimensions/snapshots` | 登录用户/MCP 读取快照；普通成员只看所属项目级聚合，sys_admin 可看全局聚合 |

创建令牌请求示例：

```json
{
  "name": "研发横向评审只读",
  "allProjects": false,
  "projectScopes": ["1A2601", "1K2235(A)"],
  "rateLimitPerMin": 60,
  "expiresAt": null
}
```
