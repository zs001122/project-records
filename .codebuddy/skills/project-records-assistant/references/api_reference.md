# project-records MCP 参考

## 远程连接器接入

1. 登录 `https://gvsapi.video-star.com.cn:10899/pm/`，点击右上角「MCP 接入」。
2. 在智能助理的「添加连接器」中填写名称 `项目记录平台`，URL 填写 `https://gvsapi.video-star.com.cn:10899/pm/mcp`。
3. 回到平台弹窗生成当前用户自己的令牌。令牌只在生成时显示一次。
4. 静态凭证选择 Bearer Token 并粘贴令牌；如果页面要求自定义请求头，名称填 `Authorization`，值填 `Bearer <个人令牌>`。
5. 保存并连接后调用 `workspace_get`，确认返回的是当前用户本人及其可见项目。

令牌只保存到用户自己的连接器配置中，不要写入项目文件或发给他人。重置令牌后旧令牌立即失效。

## 本地开发接入

`mcp/config.example.json` 保留 stdio 开发方式，可使用 `PROJECT_RECORDS_SESSION` 调用本地平台；`PROJECT_RECORDS_USER_ID` 仅用于 Mock 明确开启的隔离测试。生产远程连接器不使用这两种身份配置。

## 成员工具

| 工具 | 用途 | 关键参数 |
| --- | --- | --- |
| `workspace_get` | 当前身份、可见项目、权限与功能 | 无 |
| `dashboard_get` | 权限范围内的看板统计 | 无 |
| `project_records_list` | 可见记录、单条记录或摘要 | `projectCode`、可选 `recordId/limit/contentMaxLength` |
| `product_feature_create` | 提交文字产品特征 | `projectCode/section/content/confirmed` |
| `project_reports_list` | 报告元数据和摘要 | `projectCode`、可选 `limit` |
| `report_get` | 单份完整报告 | `reportId` |
| `report_generate` | 生成风险报告 | `projectCode/confirmed` |

## 管理员工具

| 工具 | 用途 | 注意事项 |
| --- | --- | --- |
| `admin_users_list` | 搜索活跃用户 | 支持 `keyword/limit` |
| `admin_users_sync` | 全量同步 Casdoor 用户 | 可能改变用户状态 |
| `project_create` | 创建项目 | 负责人必须是活跃用户 |
| `project_update` | 更新项目 | 完整替换 owners |
| `project_grants_list` | 查询显式授权 | 按项目查询 |
| `project_grant_set` | 设置显式授权 | 空 capabilities 撤销授权 |
| `admin_roles_get` | 角色、能力、用户绑定 | `includeUsers: true` 时附用户列表 |
| `admin_user_roles_set` | 设置用户系统角色 | 完整替换 roles |
| `admin_role_permissions_set` | 设置角色能力 | 完整替换 capabilities |
| `admin_features_get` | 功能默认值和覆盖 | 可用 `includeUsers` 获取用户列表 |
| `admin_feature_set` | 设置功能策略 | `global/project/user` 三种范围 |

## 常用示例

查询自己的工作区：

```json
{"name":"workspace_get","arguments":{}}
```

提交软件板块产品特征：

```json
{
  "name":"product_feature_create",
  "arguments":{
    "projectCode":"DEMO-001",
    "section":"software",
    "content":"设备心跳超时时间需要调整为 30 秒，并补充断线重连策略。",
    "confirmed":true
  }
}
```

为项目关闭某用户的填写功能：

```json
{
  "name":"admin_feature_set",
  "arguments":{
    "key":"record.product_feature.write",
    "scope":"user",
    "targetKey":"本地用户 ID",
    "enabled":false,
    "confirmed":true
  }
}
```

## 错误处理

- `401`：个人令牌无效、已重置或本地用户已失效，在平台「MCP 接入」中重新生成并更新连接器。
- `403`：后端拒绝越权或功能已关闭，保留权限边界并说明原因。
- `404`：重新查询项目、报告或用户 ID，不猜测资源。
- `409`：常见于空项目报告等业务状态冲突，先补充产品特征或核对现有数据。
- 连接失败：核对平台 URL 和 MCP 连接状态；本技能不处理服务进程运维。

## 测试

使用 Node.js 22 执行 `npm run test:mcp`。测试会依次验证本地 stdio 和远程 Streamable HTTP 两种模式，覆盖 Bearer 认证、工具注册、成员可见范围、提交、管理员查询、功能开关和看板。测试使用隔离平台与临时 SQLite 数据库，结束后自动清理，不使用现网令牌或数据。
