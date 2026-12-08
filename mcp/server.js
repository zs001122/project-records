import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { PlatformClient, PlatformError } from './platform-client.js';

const projectCode = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/).describe('项目编码，例如 DEMO-001');
const confirmed = z.literal(true).describe('确认执行写操作；仅在用户明确同意当前参数后设为 true');
const owners = z.record(z.string(), z.object({ id: z.string().min(1), name: z.string().min(1) }))
  .describe('完整负责人映射，键为 software/hardware/structure/id/manager/product');
const text = value => JSON.stringify(value, null, 2);
const excerpt = (value, max) => {
  const content = String(value || '');
  return { content: content.slice(0, max), contentTruncated: content.length > max, contentLength: content.length };
};

export function createPlatformMcpServer(client = new PlatformClient()) {
  const server = new McpServer({ name: 'project-records-assistant', version: '1.0.0' });
  const register = (name, options, handler) => {
    server.registerTool(name, options, async args => {
      try {
        const result = await handler(args);
        return { content: [{ type: 'text', text: text(result) }], structuredContent: { result } };
      } catch (error) {
        const message = error instanceof PlatformError ? error.message : `平台使用助手执行失败：${error.message}`;
        return { content: [{ type: 'text', text: message }], isError: true };
      }
    });
  };

  register('workspace_get', {
    title: '获取我的工作区',
    description: '获取当前登录身份、可见项目、板块、项目权限和功能开关。执行其他操作前优先调用。',
    inputSchema: {}
  }, () => client.context());

  register('dashboard_get', {
    title: '获取项目看板',
    description: '获取当前身份权限范围内的项目统计、板块分布、七日趋势、活跃情况和最新动态。',
    inputSchema: {}
  }, () => client.dashboard());

  register('project_records_list', {
    title: '查询项目产品特征',
    description: '查询当前身份可见的项目记录。普通板块负责人只会获得本人记录；可按记录 ID 获取单条，或限制返回条数和内容长度。',
    inputSchema: {
      projectCode,
      type: z.enum(['product_feature', 'knowledge_experience']).optional(),
      recordId: z.number().int().positive().optional(),
      limit: z.number().int().min(1).max(100).optional(),
      contentMaxLength: z.number().int().min(0).max(20000).optional()
    }
  }, async args => {
    const data = await client.records(args.projectCode, args.type);
    const all = data.records || [];
    const selected = args.recordId ? all.filter(item => item.id === args.recordId) : all.slice(-(args.limit || 20)).reverse();
    const max = args.contentMaxLength ?? 1000;
    return {
      ...data,
      totalVisible: all.length,
      returned: selected.length,
      records: selected.map(record => ({ ...record, ...excerpt(record.content, max) }))
    };
  });

  register('product_feature_create', {
    title: '提交产品特征',
    description: '向指定项目板块提交一条文字产品特征。后端校验板块归属和填写开关；自动使用幂等键。',
    inputSchema: { projectCode, section: z.enum(['software', 'hardware', 'structure', 'id', 'manager', 'product']), content: z.string().trim().min(1).max(20000), confirmed }
  }, args => client.createRecord(args));

  register('project_reports_list', {
    title: '查询项目报告列表',
    description: '获取项目风险报告元数据和摘要；需要完整正文时再用 report_get 按 ID 查询。',
    inputSchema: { projectCode, limit: z.number().int().min(1).max(50).optional() }
  }, async args => {
    const data = await client.reports(args.projectCode);
    const reports = (data.reports || []).slice(0, args.limit || 10).map(report => {
      const { content, ...metadata } = report;
      return { ...metadata, contentExcerpt: String(content || '').slice(0, 500), contentLength: String(content || '').length };
    });
    return { projectCode: args.projectCode, total: (data.reports || []).length, returned: reports.length, reports };
  });

  register('report_get', {
    title: '读取单份风险报告',
    description: '按报告 ID 获取完整报告，仅返回当前身份有权查看的报告。',
    inputSchema: { reportId: z.number().int().positive() }
  }, args => client.report(args.reportId));

  register('report_generate', {
    title: '生成项目风险报告',
    description: '基于项目当前产品特征生成风险报告；需要报告生成权限，自动使用幂等键。',
    inputSchema: { projectCode, confirmed }
  }, args => client.generateReport(args.projectCode));

  register('admin_users_list', {
    title: '查询平台用户',
    description: '管理员查询可分配的活跃用户，支持按姓名、账号、职务或部门过滤。',
    inputSchema: { keyword: z.string().trim().max(100).optional(), limit: z.number().int().min(1).max(100).optional() }
  }, async args => {
    const data = await client.users();
    const keyword = String(args.keyword || '').toLowerCase();
    const users = (data.users || []).filter(user => !keyword || [user.name, user.accountName, user.id, user.title, user.department]
      .some(value => String(value || '').toLowerCase().includes(keyword)));
    const limit = args.limit || 30;
    return { totalMatched: users.length, returned: Math.min(limit, users.length), users: users.slice(0, limit) };
  });

  register('admin_users_sync', {
    title: '同步平台用户',
    description: '管理员从 Casdoor 全量同步用户资料和部门状态，可能改变用户的 active/inactive 状态。',
    inputSchema: { confirmed }
  }, async () => {
    const data = await client.syncUsers();
    return { ok: data.ok, count: data.count, activeUsers: data.users?.length };
  });

  register('project_create', {
    title: '创建项目',
    description: '管理员创建项目并设置完整负责人。负责人 ID 必须来自活跃用户。',
    inputSchema: { projectCode, name: z.string().trim().min(1).max(100), owners, confirmed }
  }, args => client.createProject(args));

  register('project_update', {
    title: '更新项目与负责人',
    description: '管理员更新项目名称和负责人。owners 是完整替换映射，未包含的板块会被清空；操作前先读取工作区中的现有值。',
    inputSchema: { projectCode, name: z.string().trim().min(1).max(100), owners, confirmed }
  }, args => client.updateProject(args.projectCode, args));

  register('project_grants_list', {
    title: '查询项目显式授权',
    description: '管理员查询指定项目的用户级显式授权及到期时间。',
    inputSchema: { projectCode }
  }, args => client.grants(args.projectCode));

  register('project_grant_set', {
    title: '设置项目显式授权',
    description: '管理员设置指定用户的项目能力。空 capabilities 会撤销该用户显式授权，不影响其负责人和系统角色权限。',
    inputSchema: {
      projectCode,
      userId: z.string().trim().min(1),
      capabilities: z.array(z.string().min(1)).max(30),
      expiresAt: z.string().datetime().nullable().optional(),
      confirmed
    }
  }, args => client.updateGrant(args.projectCode, args));

  register('admin_roles_get', {
    title: '查询角色与权限',
    description: '管理员获取业务角色、角色能力、用户角色绑定和允许配置的能力清单。',
    inputSchema: { includeUsers: z.boolean().optional() }
  }, async args => {
    const data = await client.roles();
    if (!args.includeUsers) delete data.users;
    return data;
  });

  register('admin_user_roles_set', {
    title: '设置用户系统角色',
    description: '管理员完整替换指定用户的系统角色。空 roles 会清空系统角色；先调用 admin_roles_get 核对现有绑定。',
    inputSchema: { userId: z.string().trim().min(1), roles: z.array(z.string().min(1)).max(20), confirmed }
  }, args => client.updateUserRoles(args.userId, args.roles));

  register('admin_role_permissions_set', {
    title: '设置角色能力',
    description: '管理员完整替换指定角色的能力。空 capabilities 会清空角色能力；先调用 admin_roles_get 核对现有配置。',
    inputSchema: { role: z.string().trim().min(1), capabilities: z.array(z.string().min(1)).max(30), confirmed }
  }, args => client.updateRolePermissions(args.role, args.capabilities));

  register('admin_features_get', {
    title: '查询功能开关',
    description: '功能管理员获取功能默认值、中文名称和全局/项目/用户级覆盖配置。',
    inputSchema: { includeUsers: z.boolean().optional() }
  }, async args => {
    const data = await client.features();
    if (!args.includeUsers) delete data.users;
    return data;
  });

  register('admin_feature_set', {
    title: '设置功能开关',
    description: '功能管理员设置功能开放策略。scope 为 global 时 targetKey 留空；project 填项目编码；user 填本地用户 ID。',
    inputSchema: {
      key: z.string().trim().min(1),
      scope: z.enum(['global', 'project', 'user']),
      targetKey: z.string().trim().max(100).optional(),
      enabled: z.boolean(),
      confirmed
    }
  }, args => client.updateFeature(args.key, args));

  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const server = createPlatformMcpServer();
    await server.connect(new StdioServerTransport());
    console.error('项目记录平台使用助手 MCP 已启动');
  } catch (error) {
    console.error(`项目记录平台使用助手 MCP 启动失败：${error.message}`);
    process.exitCode = 1;
  }
}
