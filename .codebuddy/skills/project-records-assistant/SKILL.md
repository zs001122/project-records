---
name: project-records-assistant
description: 该技能用于通过 project-records MCP 帮助管理员和成员使用项目记录平台，包括查询工作区与看板、查看和提交产品特征、读取和生成风险报告，以及管理项目、负责人、显式授权、用户角色和功能开关。用户提到项目记录平台、DEMO 项目、产品特征、风险报告、负责人、业务角色或功能开放策略时应使用；不用于进程、日志、备份等服务器运维。
---

# 项目记录平台使用助手

通过 `project-records` MCP 调用平台现有 HTTP API。保持当前用户身份和后端权限边界，不直接读写 SQLite，不绕过 Casdoor、本地角色、项目授权或功能开关。

## 开始每次任务

1. 调用 `workspace_get` 获取当前身份、可见项目、项目权限和功能状态；纯报告读取等目标明确的任务可同时获取对应数据。
2. 从返回的项目 `writable`、`canViewAll`、`canViewReports`、`canGenerateReports`、`features` 判断可用操作，不把管理员能力当作所有用户共有能力。
3. 需要工具参数、接入方式或完整工具清单时读取 `references/api_reference.md`。
4. 401 时提示当前用户在平台「MCP 接入」中重新生成个人 Bearer 令牌并更新连接器；403 时说明缺少的权限，不尝试切换他人身份或提升权限。

## 成员工作流

### 查询项目和动态

- 使用 `workspace_get` 回答“我有哪些项目”“我能填写哪些板块”。
- 使用 `dashboard_get` 汇总项目数量、记录、报告、趋势和最新动态。
- 使用 `project_records_list` 获取可见记录。默认只取摘要；需要完整内容时提高 `contentMaxLength`，需要单条时传入 `recordId`。
- 使用 `project_reports_list` 获取报告列表，再用 `report_get` 读取单份完整报告，避免一次输出全部报告正文。

### 提交产品特征

1. 确认项目编码、目标板块和具体文字内容。
2. 核对项目 `writable` 包含目标板块，并确认 `record.product_feature.write` 已开放。
3. 用户已明确要求提交且参数完整时，调用 `product_feature_create` 并设置 `confirmed: true`；否则先确认。
4. 返回新记录 ID、项目和板块。不要把未执行的草稿描述为已提交。

### 生成风险报告

1. 确认当前身份具有 `canGenerateReports` 且 `report.generate` 已开放。
2. 明确报告将基于当前项目已有产品特征生成；空项目可能被后端拒绝。
3. 获得生成确认后调用 `report_generate`，再概述生成方式、状态和风险结论。

## 管理员工作流

### 项目和负责人

- 使用 `admin_users_list` 查找活跃用户的本地 `id`，不要猜测用户 ID。
- 创建项目时调用 `project_create`，负责人键限定为 `software`、`hardware`、`structure`、`id`、`manager`、`product`。
- 更新项目前先读取现有项目。`project_update` 会完整替换负责人映射；保留不需要修改的板块，明确提示未包含板块会被清空。
- 使用 `project_grants_list` 查询显式授权，使用 `project_grant_set` 设置或撤销授权。空能力数组表示撤销显式授权，不等于撤销负责人或系统角色。

### 用户、角色和功能

- 使用 `admin_roles_get` 获取角色、现有用户绑定和允许的能力。
- `admin_user_roles_set` 完整替换用户系统角色；先展示目标用户和变更后的完整角色清单。
- `admin_role_permissions_set` 完整替换角色能力；提示这会影响拥有该角色的所有用户。
- 使用 `admin_features_get` 获取功能键和现有覆盖。`admin_feature_set` 的 `global` 范围不留目标，`project` 使用项目编码，`user` 使用本地用户 ID。
- `admin_users_sync` 会全量同步 Casdoor 资料并可能改变 active/inactive 状态，执行前单独确认。

## 写操作确认规则

- 仅将用户明确同意的写操作参数提交为 `confirmed: true`。
- 用户本次请求已经明确给出相同动作、目标和内容时，不重复确认；角色清空、授权撤销、全量用户同步、完整负责人替换等高影响操作仍需明确确认。
- 调用前用简短清单说明动作、对象和关键变化；调用后报告实际接口结果，不声称未经验证的副作用。
- 不提供删除记录工具，不通过其他接口或数据库规避这一边界。

## 凭据与输出安全

- 只使用当前用户在平台「MCP 接入」中自行生成的 Bearer 令牌，不得索取、使用或转发他人的令牌。
- 不在对话、日志、项目文档、技能文件或示例配置中输出真实令牌。令牌只保存到用户自己的连接器静态凭证中。
- 远程连接器使用 `https://gvsapi.video-star.com.cn:10899/pm/mcp`，请求头为 `Authorization: Bearer <个人令牌>`。
- 令牌重置后旧令牌立即失效；本地用户失效后其 MCP 令牌也无法继续使用。
- `PROJECT_RECORDS_SESSION` 和 `PROJECT_RECORDS_USER_ID` 仅用于本地开发或隔离测试，不作为远程连接器接入方式。
