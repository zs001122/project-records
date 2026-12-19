import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { PlatformClient, PlatformError } from './platform-client.js';

const projectCode = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/).describe('项目编码，例如 DEMO-001');
const RECORD_TYPES = ['product_feature', 'decision', 'issue', 'test_result', 'review_note', 'change_note'];
const recordType = z.enum([...RECORD_TYPES, 'knowledge_experience', 'all']).optional();
const docType = z.enum(['risk_report', 'review_summary', 'project_retro', 'custom']);
const dimensionType = z.enum(['project', 'section', 'type', 'task', 'assignee', 'time', 'tag']).optional();
const page = {
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(1).max(100).optional()
};
const confirmed = z.literal(true).describe('确认执行写操作；仅在用户明确同意当前参数后设为 true');
const owners = z.record(z.string(), z.object({ id: z.string().min(1), name: z.string().min(1) }))
  .describe('完整负责人映射，键为 software/hardware/structure/id/manager/product');
const text = value => JSON.stringify(value, null, 2);
const excerpt = (value, max) => {
  const content = String(value || '');
  return { content: content.slice(0, max), contentTruncated: content.length > max, contentLength: content.length };
};

export function createPlatformMcpServer(client = new PlatformClient()) {
  const server = new McpServer({ name: 'project-records-assistant', version: '1.1.0' });
  const register = (name, options, handler) => {
    // Any tool that exposes the confirmed literal is a mutation. Keep this guard
    // centralized so a future write tool cannot accidentally execute without
    // an explicit confirmation from the caller.
    const mutation = Object.prototype.hasOwnProperty.call(options.inputSchema || {}, 'confirmed');
    server.registerTool(name, options, async args => {
      try {
        if (mutation && args?.confirmed !== true) {
          throw new PlatformError('该操作会修改平台数据，必须先明确确认并传入 confirmed=true');
        }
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
    title: '查询项目研发过程记录',
    description: '查询当前身份可见的六类记录。支持类型、板块、任务、标签、关键词和时间筛选；普通板块负责人只会获得本人记录。',
    inputSchema: {
      projectCode,
      type: recordType,
      section: z.enum(['software', 'hardware', 'structure', 'id', 'manager', 'product']).optional(),
      taskId: z.string().trim().max(40).optional(),
      tag: z.string().trim().max(20).optional(),
      q: z.string().trim().max(200).optional(),
      from: z.string().date().optional(),
      to: z.string().date().optional(),
      recordId: z.number().int().positive().optional(),
      limit: z.number().int().min(1).max(100).optional(),
      contentMaxLength: z.number().int().min(0).max(20000).optional()
    }
  }, async args => {
    const query = {
      type: args.recordId ? 'all' : (args.type || 'product_feature'),
      section: args.section, taskId: args.taskId, tag: args.tag, q: args.q,
      from: args.from, to: args.to, order: 'desc', pageSize: args.recordId ? 100 : (args.limit || 20)
    };
    const data = await client.records(args.projectCode, query);
    const all = data.records || [];
    const selected = args.recordId ? all.filter(item => item.id === args.recordId) : all;
    const max = args.contentMaxLength ?? 1000;
    return {
      ...data,
      totalVisible: data.total ?? all.length,
      returned: selected.length,
      records: selected.map(record => ({ ...record, ...excerpt(record.content, max) }))
    };
  });

  register('product_feature_create', {
    title: '提交产品特征',
    description: '向指定项目板块提交一条文字产品特征。后端校验板块归属和填写开关；自动使用幂等键。',
    inputSchema: { projectCode, section: z.enum(['software', 'hardware', 'structure', 'id', 'manager', 'product']), content: z.string().trim().min(1).max(20000), confirmed }
  }, args => client.createRecord(args));

  register('record_create', {
    title: '提交六类研发过程记录',
    description: '提交产品特征、设计决策、问题与处理、测试结果、评审结论或设计变更；支持标签、关联任务和标准条款引用，后端校验类型开关与板块权限。',
    inputSchema: {
      projectCode,
      section: z.enum(['software', 'hardware', 'structure', 'id', 'manager', 'product']),
      type: z.enum(RECORD_TYPES),
      content: z.string().trim().min(1).max(20000),
      tags: z.array(z.string().trim().min(1).max(20)).max(10).optional(),
      taskId: z.string().trim().max(40).nullable().optional(),
      standardRefs: z.array(z.string().trim().regex(/^[^\s@]+@[^\s@:]+:[^\s@:]+$/)).max(20).optional()
        .describe('标准条款引用，格式 标准编码@版本:条款号，例如 HW-SCH@V1.0:2.1'),
      confirmed
    }
  }, args => client.createTypedRecord(args));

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

  register('project_tasks_list', {
    title: '查询项目 techexcel 任务',
    description: '读取项目任务只读镜像，支持状态、负责人、关键词、排序和分页；不能通过 MCP 修改任务。',
    inputSchema: {
      projectCode,
      status: z.string().trim().max(40).optional(),
      assignee: z.string().trim().max(64).optional(),
      q: z.string().trim().max(200).optional(),
      sort: z.enum(['title', 'status', 'plan_end', 'actual_end', 'spent_hours', 'est_hours', 'techexcel_bug_id']).optional(),
      dir: z.enum(['asc', 'desc']).optional(),
      ...page
    }
  }, args => client.tasks(args.projectCode, args));

  register('project_spread_links_list', {
    title: '查询项目滚动跟进表格链接',
    description: '查询项目登记的共享表格名称、链接、负责人和备注；平台不读取表格内容。',
    inputSchema: { projectCode }
  }, args => client.spreadLinks(args.projectCode));

  register('standards_list', {
    title: '检索评审标准',
    description: '按编码、名称、分类或条款内容检索启用中的评审标准，返回当前版本和条款数量。',
    inputSchema: {
      q: z.string().trim().max(200).optional(),
      category: z.string().trim().max(100).optional()
    }
  }, args => client.standards(args));

  register('standard_get', {
    title: '读取标准版本与条款',
    description: '读取指定标准的版本清单和条款正文；version 为空时使用当前版本，历史版本条款也可回查。',
    inputSchema: {
      code: z.string().trim().min(1).max(64),
      version: z.string().trim().max(32).optional()
    }
  }, args => client.standard(args.code, args.version));

  register('conclusion_docs_list', {
    title: '查询结论文档',
    description: '查询已入库文档、我提交的文档或待我审核的文档；公共入库范围不含待审核和驳回内容。',
    inputSchema: {
      scope: z.enum(['archived', 'mine', 'review']).optional(),
      projectCode: projectCode.optional(),
      docType: docType.optional(),
      tag: z.string().trim().max(20).optional(),
      q: z.string().trim().max(200).optional(),
      contentMaxLength: z.number().int().min(0).max(50000).optional(),
      ...page
    }
  }, async args => {
    const data = await client.conclusionDocs(args);
    const max = args.contentMaxLength ?? 1000;
    return { ...data, docs: (data.docs || []).map(doc => ({ ...doc, ...excerpt(doc.content, max) })) };
  });

  register('conclusion_doc_get', {
    title: '读取结论文档详情',
    description: '按 ID 读取结论文档全文、来源、状态和审核信息；仅返回当前身份可见的文档。',
    inputSchema: { id: z.number().int().positive() }
  }, args => client.conclusionDoc(args.id));

  register('conclusion_create', {
    title: '手工提交结论文档',
    description: '手工编写并提交结论文档，新文档一律待审核，不会直接入库。',
    inputSchema: {
      projectCode,
      docType,
      title: z.string().trim().min(1).max(200),
      content: z.string().trim().min(1).max(50000),
      section: z.enum(['software', 'hardware', 'structure', 'id', 'manager', 'product']).optional(),
      tags: z.array(z.string().trim().min(1).max(20)).max(10).optional(),
      confirmed
    }
  }, args => client.createConclusionDoc(args));

  register('conclusion_from_report', {
    title: '从风险报告生成结论文档',
    description: '把当前身份可读的 AI 风险报告转为待审核结论文档，保留报告来源；重复调用不会产生重复文档。',
    inputSchema: { reportId: z.number().int().positive(), confirmed }
  }, args => client.conclusionFromReport(args.reportId));

  register('conclusion_from_record', {
    title: '从评审记录生成结论文档',
    description: '把当前身份可读的评审结论记录转为待审核结论文档，保留记录来源和标准引用；重复调用不会产生重复文档。',
    inputSchema: { recordId: z.number().int().positive(), confirmed }
  }, args => client.conclusionFromRecord(args.recordId));

  register('conclusion_review', {
    title: '审核结论文档',
    description: '项目经理、产品经理或系统管理员审核待审核文档；approve 入库，reject 必须填写审核意见。',
    inputSchema: {
      id: z.number().int().positive(),
      decision: z.enum(['approve', 'reject']),
      note: z.string().trim().max(1000).optional(),
      confirmed
    }
  }, args => client.reviewConclusion(args.id, args.decision, args.note));

  register('dimensions_get', {
    title: '获取维度定义',
    description: '获取项目、板块、类型、任务、负责人、时间、标签七类维度定义和最新快照日期。',
    inputSchema: {}
  }, () => client.dimensions());

  register('dimension_snapshots_list', {
    title: '查询每日维度快照',
    description: '查询权限范围内的每日维度统计；普通成员只读所属项目的项目级聚合，管理员可读取全局聚合。',
    inputSchema: {
      projectCode: projectCode.optional(),
      dimension: dimensionType,
      date: z.string().date().optional()
    }
  }, args => client.dimensionSnapshots(args));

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
