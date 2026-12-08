# 改动记录

## 2026-12-09 核心模块 MCP 同步预留（KB-70、R-11）

- MCP 工具从 18 个扩展到 31 个，stdio 与 Streamable HTTP 共用注册表；个人 Bearer 令牌、项目角色、资源归属和功能开关语义不变。
- `project_records_list` 支持六类记录与板块/任务/标签/关键词/时间筛选；新增 `record_create`，支持标签、关联任务和 `标准编码@版本:条款号` 引用。
- 新增 techexcel 任务、表格链接、评审标准检索与版本条款读取工具，任务保持只读。
- 新增结论文档查询、手工提交、AI 报告/评审记录转换和审核工具；转换结果统一待审核，审核要求 `confirmed: true`，不提供直接入库工具。
- 新增维度定义与快照工具；`GET /api/dimensions/snapshots` 供登录用户和 MCP 使用，普通成员只读所属项目级聚合，源负责人姓名以匿名键脱敏。
- 更新 `.codebuddy/skills/project-records-assistant/` 技能说明和完整工具参考；需求登记新增 N-13/R-11，开发计划新增 KB-70。
- `tests/mcp.mjs` 覆盖 31 个工具及核心模块权限，`tests/mcp-http.mjs` 覆盖远程 Bearer 与工具注册；`npm test` 已纳入 `test:mcp`。

## 2026-12-09 GVS 知识库第一阶段（优先级 4、5）：维度快照、开放接口与检索看板

### KB-30/31 维度定义与每日快照

- 新增 `server/dimensions.js`：项目、板块、类型、任务、负责人、时间、标签七类维度，同时生成全局与项目级聚合，指标包括记录、任务、未完成/完成任务和结论文档。
- 新增 `dimension_snapshots` 表，按 `(日期, 维度, 指标)` 唯一；`server/jobs.js` 每天自动生成，服务重启补齐当天，重复生成替换当日快照，失败仅记录日志不影响主服务。
- 管理员可在开放接口页手动生成快照；`GET /api/dimensions` 返回维度定义和最新日期。

### KB-32/33 只读开放接口与文档

- 新增 `open_api_tokens`：只保存 SHA-256 哈希，完整令牌仅创建时返回一次；支持项目范围、过期时间、停用和 1～1000 次/分钟限流；令牌管理严格限定 `sys_admin`，全项目权限必须显式勾选，空项目范围直接拒绝。
- 新增 `/api/open/v1/projects`、`/records`、`/tasks`、`/dimensions`、`/standards`、`/conclusion-docs`；Bearer 鉴权、项目范围裁剪、限流响应头和逐请求审计。
- 记录默认不返回作者 ID/姓名，任务不返回源负责人姓名，结论文档只返回已入库内容且不含提交/审核人；项目范围令牌不能读取其他项目参与形成的全局维度；未匹配负责人在维度中以不可逆 `sourceKey` 代替姓名；429 限流请求同样写审计。
- 管理端新增「开放接口」页：创建、停用/启用令牌、手动生成快照、接口入口说明；新增 `docs/open-api.md`（参数、返回示例、错误码、管理接口）。

### KB-50/51 检索与看板增强

- 记录检索已覆盖关键词、板块、类型、任务、时间、标签、排序和分页，并沿用项目与记录类型权限裁剪；`tests/ui-api.mjs`、`record-types.mjs` 补回归。
- 看板新增任务分类分布、记录标签分布和最新维度快照日期；指标文案统一为研发过程记录，不再仅限产品特征。

### 测试

- 新增 `tests/open-api.mjs`：快照重复生成、Bearer 令牌、项目范围、限流、审计、脱敏、标准和入库文档。
- `npm test` 七组全部通过，`npm run build` 通过；预览环境使用真实项目范围令牌核对开放接口，浏览器核对管理页和看板。

## 2026-12-08 GVS 知识库第一阶段（优先级 3、3.5）：评审标准库与结论文档审核入库

### KB-40～43 评审标准库

- 新增 `standards`、`standard_versions`、`standard_clauses` 三层模型；标准条款编号在版本内唯一，新增版本不覆盖旧条款，`current_version` 可切换，标准可停用。
- 管理员可单条维护标准和条款，支持 Markdown、UTF-8 CSV 和 `.xlsx` 批量导入；导入已存在标准时生成新版本，相同版本号拒绝。
- 记录创建/编辑支持 `standardRefs`，引用格式为 `标准编码@版本:条款号`；服务端逐条校验标准与条款，历史版本引用可回查，停用标准不能产生新引用。
- 新增 `server/standards.js` 和 `#/standards` 页面：成员检索浏览，管理员维护、导入和切换版本；记录编辑器支持搜索选择条款，时间轴显示引用详情。

### KB-45～47 结论文档与人工审核入库

- 新增 `conclusion_docs`：风险分析报告、评审结论、项目复盘结论、其他结论四类；保留手工、AI 报告、评审记录三种来源及回链。
- 新文档统一 `pending_review`；项目经理、产品经理、系统管理员审核，通过后 `archived`，驳回必须填写意见并置为 `rejected`；作者可编辑待审核/驳回文档并重新送审。
- 只有已入库文档进入公共检索，支持类型、项目、标签、关键词和分页；待审核与驳回内容仅作者及有审核资格的角色可见，所有提交与审核动作写审计。
- 新增 `#/conclusions` 页面；AI 报告和评审结论记录均可一键转为结论文档。

### 测试

- 新增 `tests/standards.mjs`：标准维护、版本保留与切换、Markdown/CSV/XLSX 导入、记录引用、停用和越权。
- 新增 `tests/conclusion-docs.mjs`：三种来源、审核驳回重送、入库可见性、权限与审计。
- `npm test`（六组）与 `npm run build` 全部通过；预览容器逐页核对标准库、记录引用与审核页面。

## 2026-12-08 GVS 知识库第一阶段（优先级 2）：记录类型扩展、表格链接与采集指引

### KB-20 记录类型扩展

- 记录类型从「产品特征」扩展为六类：产品特征、设计决策、问题与处理、测试结果、评审结论、设计变更；`knowledge_experience` 归阶段 3，继续关闭。
- `server/features.js` 改为类型注册表驱动，每种类型独立功能开关（`record.<type>.write`、`record.<type>.read.mine`、`timeline.<type>.read.all`），默认开放；项目/用户/全局三级覆盖沿用原机制。
- `records` 新增 `source`、`source_ref`、`tags`、`standard_refs`（为阶段 1 标准库引用预留）；创建/编辑支持标签（数组、去重、最多 10 个、单个 ≤20 字）。
- 记录列表支持 `type=all`、按类型筛选和 `tag` 过滤；AI 风险报告仍只取 `product_feature`。
- 前端：编辑器新增类型选择与标签输入；记录卡片显示类型徽章和标签；时间轴与我的板块增加类型筛选。

### KB-21 表格链接登记

- 新增 `spread_links` 表与接口：`GET/POST /api/projects/:code/spread-links`、`PUT/DELETE /api/spread-links/:id`，校验 http/https 链接、名称与备注长度、负责人必须是平台用户，全部写审计。
- 项目详情新增「表格链接」页签：登记、编辑、删除、跳转；项目内可写成员与项目经理可维护，其余成员只读。
- 看板新增滚动跟进表格统计与记录类型分布；`/api/dashboard` 统计范围从仅产品特征改为全部记录类型。

### KB-22 采集范围指引

- 新增 `#/guide` 静态指引页与侧栏入口：研发过程事实六类记录、techexcel 只读镜像、滚动跟进信息留表格、企微群由应用端采集、权限与功能开关说明。

### 测试

- 新增 `tests/record-types.mjs`：六类创建、知识经验 403、未知类型 400、类型写开关与读开关、按类型/标签筛选、标签上限、链接 CRUD 与越权、看板聚合。
- `npm test`（冒烟 + techexcel + ui-api + record-types）全部通过；`npm run build` 通过。
- 预览容器核对：新类型与标签展示、表格链接登记保存、指引页。

## 2026-12-08 前端 UI 重构：设计系统、路由、列表检索与看板增强

### 设计系统与通用组件

- 新增 `web/src/styles/tokens.css`（配色、字号、间距、圆角、阴影 token）与 `base.css`（表格、工具栏、分页、弹窗、徽章、头像、空态、骨架屏样式）。
- 新增 `web/src/components/ui/`：`AppIcon`（内联 SVG 图标）、`UiTable`（排序/斑马纹/sticky 表头/骨架/空态）、`UiPager`、`UiToolbar`、`UiModal`、`UiToast`、`UiTabs`、`UiBadge`、`UiStatCard`、`UiSparkline`、`UiEmptyState`、`UserAvatar`。
- 新增 `web/src/domain/`：`recordTypes.js`（记录类型注册表，供后续 KB-20 扩展）、`format.js`、`toast.js`；不引入 UI/图标/图表依赖。

### 路由与骨架

- 新增 `web/src/router.js`：hash 路由 `#/dashboard`、`#/projects`、`#/projects/:code?tab=`、`#/admin/:section`，支持刷新、分享、前进后退；登录用 `?userid=` 与 `silentSignin` 逻辑不变。
- `App.vue` 改为路由驱动，侧栏导航 + 面包屑 + 用户区，移动端改为抽屉导航。

### 页面

- 项目工作台：新增 `GET /api/projects`（搜索、负责人/事业部筛选、排序、分页、权限裁剪），前端卡片/表格双视图 + 分页，新建与设置负责人改为弹窗。
- 项目详情：`GET /api/projects/:code/records` 增加板块/任务/关键词/时间/排序/分页与 `mine`；`GET /api/projects/:code/tasks` 增加排序与负责人聚合。四个页签与路由 `tab` 同步，记录与任务列表统一工具栏 + 表格 + 分页，编辑器与删除确认改为弹窗。
- 项目看板：`/api/dashboard` 追加任务状态分布、记录类型分布、任务总数与未完成任务数，支持 `range=7|30` 与 `projectCode`；前端改为 KPI 卡 + 趋势图 + 板块/任务分布 + 可排序项目活跃表 + 最新动态。
- 管理端：改为左侧子导航（功能开关/业务角色/techexcel 导入）；techexcel 规则编辑改为分区表单（编码分类、部门桶、导入窗口、状态、负责人），保留高级 JSON。

### 测试

- 新增 `tests/ui-api.mjs`：项目搜索/分页/负责人筛选/权限、记录筛选排序分页与只看本人、任务排序与负责人聚合、看板聚合与时间范围。
- `npm test` = 冒烟 + techexcel + UI 接口，全部通过；`npm run build` 通过。
- 预览：records-preview 容器（3411）逐页核对看板、项目列表检索、项目任务排序分页、时间轴筛选、记录编辑弹窗、管理端规则保存（版本 v1 → v2）。

## 2026-12-08 GVS 知识库第一阶段（优先级 1）：techexcel 项目与任务导入

### 拉取与处理层（`server/techexcel/`）

- `schema.js`：源数据契约，固定 `view_new_EngineerLook_TD` 导出的 26 列；缺少必需列时整批拒绝，多余列忽略。
- `pull.js`：读取「按项目任务去重」CSV（UTF-8，带不带 BOM 均可）；非法编码、空文件、列缺失直接拒绝并说明原因；解析支持引号、字段内逗号/换行和 CRLF。
- `clean.js`：编码去空格并统一大写（`1K2235(a)` 这类后缀保留，只统一大写）、任务分类去掉「1、」序号前缀、日期与数值解析；空标题/非法任务号整行跳过，非法日期与数值计数后留空。
- `reshape.js`：映射到平台模型；部门桶按名单 + 非编码名称识别，默认跳过；同一编码多名称取最晚操作时间最新的名称；负责人按「别名 → 平台用户姓名」匹配，离职姓名只保留快照；按导入窗口裁剪（默认 `2025-01-01` 起 + 全部未完成任务）。
- `rules.js`：清洗与重构规则默认值 + 库内覆盖，规则版本递增；`load.js` 幂等 upsert 与 `sync_runs` 留痕；`index.js` 编排 拉取 → 清洗 → 重构 → 落地，支持试运行与强制重放。

### 数据模型与接口

- 新增 `tasks`（主键 `(project_code, techexcel_bug_id)`）、`sync_runs`、`techexcel_rules`、`name_aliases` 表；`projects` 增加 `techexcel_project_key`、`techexcel_name`、`business_unit`、`archived`；`records` 增加 `task_id`。
- `POST /api/admin/techexcel/import`：管理员上传 CSV，按文件 SHA-256 防重复导入，`force` 用调整后的规则重放；`GET /api/admin/techexcel/runs`、`GET/PUT /api/admin/techexcel/rules`、`GET/PUT /api/admin/techexcel/aliases`：导入记录、规则维护、姓名映射，均写审计。
- `GET /api/projects/:code/tasks`：按状态、负责人、关键词筛选并分页；新增功能开关 `task.read`。
- 记录创建/编辑支持可选 `taskId`，校验任务属于同一项目；记录列表和卡片返回任务标题。

### 界面

- 项目详情新增「项目任务」页签：状态筛选、负责人筛选、关键词搜索、分页，显示同步时间。
- 记录编辑器新增「关联任务」搜索与选择；记录卡片和时间轴显示任务号与标题。
- 「角色与功能」新增「techexcel 导入」页签：文件导入（含试运行、强制重放）、导入记录、处理规则编辑、负责人姓名映射（默认只显示有任务或标注离职的姓名，支持搜索）。

### 测试

- 新增 `tests/techexcel.mjs`（KB-61）：列缺失拒绝、清洗与后缀编码、部门桶跳过、导入窗口、标题含逗号换行、非法日期计数、同文件哈希去重、规则版本与强制重放、姓名别名回填、记录关联任务、功能开关关闭后拒绝。
- `tests/smoke.mjs` 适配本地用户模型（阶段 0 收口），`npm test` 依次跑冒烟与 techexcel 测试，均通过。
- 真实导出文件（58,824 行）导入耗时约 2.9 秒：写入 20,768 条任务、773 个项目，跳过部门桶 14,958 行与窗口外 23,098 行。

## 2026-12-03 独立角色菜单与项目看板

- 将「角色与功能」从项目列表移至左侧独立菜单，仅具备项目管理或功能管理权限的用户可见；项目列表只保留项目管理和项目入口。
- 新增「项目看板」：展示项目数、活跃项目、产品特征、风险报告和参与人员统计，以及板块分布、近 7 日提交趋势、负责人覆盖、项目活跃情况和最新动态。
- 看板项目和动态可直接跳转到对应项目；支持手动刷新和移动端布局。
- 新增 `GET /api/dashboard`，按当前用户的项目访问、本人/全部记录和报告查看权限裁剪统计数据，不返回无权查看的记录内容或报告数量。
- 验证：`npm run build` 通过，IDE lints 无错误；隔离冒烟测试通过未登录、管理员、项目经理、板块负责人和无关人员五种场景。
- 运行服务已加载新路由；未登录请求 `/api/dashboard` 返回 401，首页返回 200。真实浏览器视觉验收仍未执行。

## 2026-12-03 企业工作台 UI 重设计

- 整体改为左侧品牌导航 + 顶部用户区 + 内容工作区，桌面端和移动端分别布局。
- 项目列表增加可见项目、可填写项目、管理视角统计卡片；项目卡片重排负责人、权限标签和进入操作。
- 项目详情增加独立头部，统一分段 tabs、板块筛选、记录卡片、时间轴和报告阅读区样式。
- 记录编辑器增加字数提示、编辑/预览工具栏、截图粘贴区和图片计数。
- 报告历史列表补充生成方式；角色管理、项目表单、按钮、标签、空态、错误态统一设计规范。
- 负责人来源文案改为「平台已同步用户」。
- 新增移动端适配、触控尺寸、焦点态和减少动画支持。
- 验证：`npm run build` 通过，IDE lints 无错误。当前环境没有可用浏览器，未执行截图式视觉验收。

## 2026-12-03 本地用户主数据、Casdoor 字段同步与研发中心过滤

### 身份与用户主数据

- 新增 `local_users` 表：项目记录平台开始维护自己的用户主数据；Casdoor 只负责认证，并提供稳定的 `casdoor_sub` 绑定键。
- SSO 回调按 `sub` 查找或创建本地用户；会话只保存平台本地 `user_id`，不再直接保存 Casdoor `sub`。
- 一次性迁移历史身份键：把 `user_roles`、`project_grants`、`projects.owners`、`records.author_id`、`reports.creator_id`、`audit_logs.actor_id`、`image_assets.uploader_id`、`idempotency_keys.user_id`、`feature_flags` 中原先的 Casdoor sub / 账号名 / 中文姓名映射为本地 `user_id`；映射写入 `meta.local_users_migrated_v1`。
- 旧格式会话全部失效；`silentSignin=1` 时先清除本服务旧会话，再重新走 Casdoor，避免本地旧 Cookie 串号。
- `ALLOW_MOCK_LOGIN=false` 时彻底禁止 `?userid=` 覆盖身份；Mock 身份也改为匹配本地用户，不再匹配 Casdoor 姓名。

### Casdoor 字段同步

- `local_users` 新增 `title`、`department`，分别对应 Casdoor 用户的 `title`、`affiliation`。
- 新增 `POST /api/users/sync`：管理员强制从 Casdoor 全量同步用户资料，写审计 `users.sync`。
- 启动时自动同步一次；用户 SSO 登录时按 `sub` 同步本人的姓名、账号、职务、部门。
- 新增 `LOCAL_USER_SYNC_DEPARTMENT_FILTER`：只同步部门路径中含 `研发中心` 的用户；其他用户置为 `inactive`（不删除，保留历史数据），平台 `sys_admin` 豁免以免管理员被锁在外面。
- 已按《董事长通讯录.xlsx》更新 587 个已存在 Casdoor 账号的职务和部门；21 个不存在的账号按约定跳过。

### 前端与管理

- 角色分配、用户级功能开关的用户选择改为可搜索选择器：支持姓名、账号、职务、部门搜索；下拉项显示「姓名（账号）· 职务 · 部门」。
- 管理后台“分配系统角色”区域新增“从 Casdoor 同步用户”按钮。
- `/api/users`、`/api/admin/roles`、`/api/admin/features` 返回平台本地用户列表。

### 验证

- `npm run build` 通过；`/api/auth/config` 与首页均返回 200。
- 同步后平台用户：`active=129`、`inactive=471`；吴树锌（管理员豁免）与任继光（研发中心）均为 active。
- 抽查职务/部门同步：吴树锌 `Ai应用工程师 / 视声智能/董事长/总裁/副总裁/总经办/信息技术部`；任继光 `KNX首席技术官 / 视声智能/董事长/总裁/研发中心;视声智能/董事长/总裁/产品设计运营中心`。

## 2026-12-03 本地业务角色、功能开放与权限闭环

### 身份与权限

- Casdoor 继续负责登录、用户身份和员工名单；业务权限改由本系统本地角色决定。
- 新增 `roles`、`user_roles`、`role_permissions`、`project_grants`、`feature_flags`、`audit_logs`、`image_assets`、`idempotency_keys` 表。
- 新增 `server/permissions.js`：合并系统级业务角色、项目 `owners`、项目显式授权和作者本人权限。
- 新增 `server/features.js`：支持全局、项目、用户三级功能开关，用户级覆盖项目级，项目级覆盖全局默认。
- `isAdmin` 由本地 `sys_admin` 角色计算，不再直接取 Casdoor 角色。
- 支持 `BOOTSTRAP_ADMINS` 初始化管理员；未配置时，首个带 `CASDOOR_ADMIN_ROLE` 的登录用户会一次性映射为本地 `sys_admin`，之后 Casdoor 角色不再参与运行时授权。
- 新增角色、用户角色、功能开关、项目显式授权管理接口；关键变更写入 `audit_logs`。
- 修复任意请求 body/query 里的 `code` 被当作 OAuth code 的问题；现在只有 Casdoor 回调路径的 query `code` 会触发登录交换。
- 兼容内网防火墙拦截 `PUT/DELETE`：前端自动改用 `POST + ?_method=PUT|DELETE`，后端还原方法，业务路由保持不变。
- `/api/context` 返回 `businessRoles`、全局 `features` 和每个项目的 `features`；`/api/features` 提供全局功能清单。

### 记录与图片

- 记录接口统一执行「身份 → 功能开关 → 项目 → 本地角色资格 → 资源归属」校验。
- 项目经理/产品经理通过 `timeline:append` 可追加到任意板块；平台管理员不自动获得填写和报告生成权限。
- 知识经验相关功能默认关闭。
- 图片上传先登记为 `pending`，保存记录后绑定为 `bound`；取消编辑可主动释放，24 小时未绑定由定时任务回收。
- 记录保存只能引用本人上传且待绑定的图片，或该记录原有图片；拦截引用他人图片和任意 `/uploads` 路径。
- 图片增加文件头、大小、数量校验；编辑/删除记录时清理图片，仍被其他记录引用的文件不删除。
- 新增记录和生成报告支持 `Idempotency-Key`，避免重复提交。

### 报告

- prompt 增加记录 ID；要求 AI 结论引用记录 ID，跨项目输入不再传作者姓名。
- AI 接口支持超时配置 `AI_TIMEOUT_MS`（默认 30000）；失败回退规则报告并在正文和元数据中明确标注。
- `reports` 增加 `model`、`prompt_version`、`input_record_count`、`input_project_count`、`status`、`error_message` 字段。
- 本项目没有任何产品特征时，生成报告返回 409。
- 新增 `GET /api/reports/:id` 单份报告接口。

### 前端

- 项目列表、项目详情、编辑器、时间轴、报告面板按本地角色和 `features` 渲染；功能关闭时隐藏入口或显示只读。
- 新增 `AdminPanel.vue`：管理系统角色、角色能力和全局/项目/用户功能开关。
- 编辑器跟踪 pending 图片，取消或关闭时清理；支持在客户端允许时直接读取剪贴板图片。
- 负责人表单在员工名单加载失败时禁止保存并提供重试，避免误清空负责人。
- 负责人选择支持回车/失焦确认唯一匹配项；只输入搜索词但未确认人员时显示提示并禁止保存。
- 报告面板展示生成方式、模型和输入快照。
- 登录交换统一由后端 Casdoor 回调完成，前端不再用业务接口提交 OAuth code。

### 配置与验证

- 推荐配置：`BOOTSTRAP_ADMINS=<casdoor_sub_1>,<casdoor_sub_2>`；生产保持 `ALLOW_MOCK_LOGIN=false`。
- 修复 Mock 登录时前端未把页面 URL 的 `userid` 转发给 `/api/context`，导致无痕窗口仍跳 Casdoor 的问题。
- Mock 登录支持用 Casdoor `sub`、账号名或显示名映射真实用户，并建立后续接口可用的会话，避免账号名与项目保存的 UUID 不一致。
- `DATA_DIR` 可用于指定隔离数据目录，便于测试。
- 验证通过：`npm run build`；使用 Node 22 运行 `tests/smoke.mjs`，覆盖本地角色、功能开关、权限矩阵、图片生命周期、记录 CRUD、报告和静态托管。
- 测试命令：`NODE_BINARY=/home/gvs/.nvm/versions/node/v22.23.1/bin/node node tests/smoke.mjs`。
- **未做**：未重启现网服务，未在真实企业微信/浏览器中逐项验收。

## 2026-11-30 改用 Casdoor 的用户、角色和员工名单

### 背景

系统原来用内置的 12 个示例用户和 3 个示例项目做演示，登录身份通过 `.env` 里的映射表（`CASDOOR_USER_MAP`）对应到这些示例用户。这次改为：

- 登录身份直接使用 Casdoor 的用户；
- 管理员由 Casdoor 的角色决定；
- 项目的各角色负责人从 Casdoor 的企业员工里选择；
- 示例用户、示例项目和示例数据全部移除。

### Casdoor 侧的改动

| 项 | 内容 |
|---|---|
| 新建角色 | `corp-users/project-records-admin`，显示名称「项目管理员」 |
| 角色成员 | `corp-users/WuShuXin` |

以后要增加管理员，在 Casdoor 的角色页把成员加进这个角色即可，业务系统不用改，但**对方需要重新登录才生效**。

### 业务系统的代码改动

| 文件 | 改动 |
|---|---|
| `server/db.js` | 移除示例用户表 `USERS` 和示例项目 `MOCK_PROJECTS`；新增 `createProject`、`updateProject`、`normalizeOwners`、`validateProjectInput`；启动时一次性清空示例数据（见下） |
| `server/auth.js` | 登录身份改为 Casdoor 的用户 ID、姓名和角色；移除映射表逻辑和对示例用户的依赖；新增 `fetchCasdoorRoles`、`hasAdminRole`、`listCasdoorUsers`；管理员可查看全部项目 |
| `server/index.js` | 新增 `withAdmin` 校验和 3 个仅管理员可用的接口；`/api/context` 返回的项目带上 `owners` |
| `web/src/api.js` | 移除 `demoUsers` 和 `switchUser`；新增 `users`、`createProject`、`updateProject` |
| `web/src/App.vue` | 移除演示身份切换下拉框；管理员名字旁显示「管理员」；项目变更后刷新上下文 |
| `web/src/views/ProjectList.vue` | 新增「新建项目」按钮和每张卡片的「设置负责人」；管理员可看到各角色负责人 |
| `web/src/components/ProjectForm.vue` | 新增。项目表单：项目编号、项目名称、6 个角色的负责人 |
| `web/src/components/UserSelect.vue` | 新增。可按姓名或账号搜索的员工选择框 |
| `web/src/style.css` | 新增表单相关样式 |
| `web/dist` | 重新构建 |

### 配置改动（`.env`）

| 变化 | 变量 | 说明 |
|---|---|---|
| 删除 | `CASDOOR_USER_MAP` | 不再需要映射表 |
| 新增 | `CASDOOR_ORGANIZATION=corp-users` | 员工名单所在的 Casdoor 组织 |
| 新增 | `CASDOOR_ADMIN_ROLE=project-records-admin` | 拥有这个 Casdoor 角色的人是管理员 |
| 不变 | `CASDOOR_ID_CLAIM=sub` | 用户 ID 取自令牌的 `sub` |

### 工作方式

**登录身份**

登录成功后，用户的 ID 取 Casdoor 令牌里的 `sub`，也就是 Casdoor 用户的唯一 ID；姓名取 Casdoor 的显示名称。绝大多数用户的 ID 是一串 36 位的随机码；最早的 3 个账号（`WuShuXin`、`YeBingJi`、`LiaoLiKe`）是老数据，ID 等于用户名。两种格式都能正常使用，员工名单和登录身份用的是同一个字段。

**管理员判定**

登录时业务系统调用 Casdoor 的 `/api/get-account` 读取该用户的角色。角色名（忽略大小写，可带 `组织/` 前缀）等于 `CASDOOR_ADMIN_ROLE` 的，就是管理员。管理员可以：

- 新建项目；
- 修改项目的名称和各角色负责人；
- 查看所有项目的全部时间轴并生成报告。

角色信息保存在登录会话里，会话有效期 7 天，所以**角色的增减要重新登录才生效**。

**员工名单**

「设置负责人」时的人员列表由 Casdoor 实时提供。业务系统用它自己的应用凭据（`CASDOOR_CLIENT_ID` 和 `CASDOOR_CLIENT_SECRET`）调用 Casdoor 的 `/api/get-users`，**没有在业务系统里存放任何管理员账号或密码**。结果在内存里缓存 60 秒。已被禁用的 Casdoor 用户不会出现在名单里。

**接口**

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/users` | 管理员 | 返回 Casdoor 员工名单 |
| POST | `/api/projects` | 管理员 | 新建项目，请求体：`projectCode`、`name`、`owners` |
| PUT | `/api/projects/:code` | 管理员 | 修改项目，请求体：`name`、`owners` |

`owners` 的格式是 `{ 角色: { id, name } }`，角色可选 `software`、`hardware`、`structure`、`id`、`manager`、`product`。未指定的角色没有人可以填写。

项目编号只能包含字母、数字、点、横线、下划线，长度 1 到 64；项目名称不能为空，不超过 100 个字符。

### 示例数据清空

`server/db.js` 启动时检查数据库里的标记 `meta.demo_data_cleared`。标记不存在时，会删除 `projects`、`records`、`reports` 三张表的数据和 `data/uploads` 下的全部文件，然后写入标记。**只执行一次**，之后重启不会再清。

本次已于 2026-11-30 17:55 重启服务时执行，清空后项目、记录、报告均为 0。

### 重启服务

服务运行的 Node 版本是 22.12.0，在项目根目录执行：

```
node --experimental-sqlite --env-file-if-exists=.env server/index.js
```

日志写入 `server.log`，进程号写入 `server.pid`。系统自带的 `node`（20.11）不支持这里用到的 SQLite 模块，不能用来启动。

### 验证情况

已在临时副本上（另一个端口、数据库副本）验证通过：

- 带角色的人登录后识别为管理员，不带角色的人不是；
- 未登录访问管理接口返回 401，非管理员返回 403；
- 非法的角色名、项目编号、空名称、重复编号都被拦截；
- 创建和修改项目成功，管理员能查看项目记录；
- 重启不会重复清空数据；
- 员工名单返回 600 人，无重复。

**未验证**：前端界面没有在真实浏览器里逐项点过，只确认了构建成功和页面能加载。

### 已知问题

1. `tests/smoke.mjs` 已失效。它依赖示例数据和模拟登录，现在运行会失败，需要按新逻辑重写。
2. 系统判断「是否在处理登录回调」的依据是请求里有没有 `code` 字段（`server/auth.js` 的 `resolveUser`）。所以**接口的请求体里不要使用 `code` 作为字段名**，否则会被当成登录回调处理而返回 401。新建项目接口因此用的是 `projectCode`。
3. 项目某角色未指定负责人时，该板块没有任何人可以填写。
4. 负责人如果后来在 Casdoor 被禁用，他仍然留在已设置好的项目里，但无法再登录。

### 回退

改动前的文件备份在 `/tmp/project-records-orig`（7 个源文件和 `.env`）。这是临时目录，机器重启后可能丢失。示例数据已清空，回退代码也无法恢复。
