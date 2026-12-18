// 自包含冒烟测试：启动隔离服务与临时数据库，结束后清理。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 39000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-smoke-${process.pid}`;
const NODE_BINARY = process.env.NODE_BINARY || process.execPath;
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let server;
let logs = '';

async function call(pathname, { user, method = 'GET', body, headers = {} } = {}) {
  const r = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(user ? { 'X-Userid': user } : {}),
      ...headers
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

async function waitReady() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`${BASE}/api/auth/config`);
      if (r.ok) return;
    } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('测试服务启动超时');
}

// 身份模型已改为平台本地用户：先写入 active 用户，再用本地用户 ID 配置项目负责人。
// Casdoor 未配置时 Mock 登录按本地用户 ID 解析，所以这里直接建库记录即可。
function seedLocalUsers(users) {
  const seed = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  try {
    const insert = seed.prepare(`INSERT OR IGNORE INTO local_users
      (id, casdoor_sub, account_name, display_name, status, created_at, updated_at)
      VALUES (?, NULL, ?, ?, 'active', ?, ?)`);
    const t = new Date().toISOString();
    for (const [id, name] of users) insert.run(id, id, name, t, t);
  } finally {
    seed.close();
  }
}

const owners = {
  manager: { id: 'pm', name: '项目经理' },
  product: { id: 'pd', name: '产品经理' },
  software: { id: 'sw', name: '软件负责人' },
  hardware: { id: 'hw', name: '硬件负责人' }
};

try {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  server = spawn(NODE_BINARY, ['--experimental-sqlite', 'server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR,
      CASDOOR_SERVER_URL: '',
      CASDOOR_CLIENT_ID: '',
      CASDOOR_CLIENT_SECRET: '',
      ALLOW_MOCK_LOGIN: 'true',
      BOOTSTRAP_ADMINS: 'admin',
      AI_API_URL: '',
      PUBLIC_BASE_URL: BASE
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', chunk => { logs += chunk; });
  server.stderr.on('data', chunk => { logs += chunk; });
  await waitReady();
  seedLocalUsers([['pm', '项目经理'], ['pm2', '经理二'], ['pd', '产品经理'], ['sw', '软件负责人'], ['hw', '硬件负责人'], ['st', '结构负责人'], ['idlead', 'ID负责人']]);

  // 未登录与本地管理员初始化
  assert.equal((await call('/api/context')).status, 401);
  const adminCtx = await call('/api/context', { user: 'admin' });
  assert.equal(adminCtx.status, 200);
  assert.equal(adminCtx.data.user.isAdmin, true);
  assert.ok(adminCtx.data.user.businessRoles.includes('sys_admin'));
  assert.equal(adminCtx.data.features['admin.project.manage'], true);

  // body 里的 code 不再触发 OAuth；创建项目
  const createdProject = await call('/api/projects', {
    user: 'admin', method: 'POST',
    body: { projectCode: 'PRJ-001', code: 'business-code-not-oauth', name: '权限测试项目', owners }
  });
  assert.equal(createdProject.status, 201);
  await call('/api/projects', {
    user: 'admin', method: 'POST',
    body: { projectCode: 'PRJ-EMPTY', name: '空项目', owners: { manager: { id: 'pm2', name: '经理二' } } }
  });

  const initialBindingContext = await call('/api/context', { user: 'sw' });
  const initialBindingProject = initialBindingContext.data.projects.find(project => project.code === 'PRJ-001');
  assert.equal(initialBindingProject.ownerBinding.status, 'incomplete');
  assert.ok(initialBindingProject.ownerBinding.missingRoles.includes('structure'));

  // 项目负责人绑定支持先预览再落地，默认保留已有负责人。
  const bindingPreview = await call('/api/admin/project-bindings/preview', {
    user: 'admin', method: 'POST', body: {
      rows: [{ project_code: 'PRJ-001', owner_software: 'hw', owner_structure: 'st', owner_id: 'idlead' }]
    }
  });
  assert.equal(bindingPreview.status, 200);
  assert.equal(bindingPreview.data.summary.applicable, 1);
  assert.deepEqual(bindingPreview.data.rows[0].preservedRoles, ['software']);
  assert.equal(bindingPreview.data.rows[0].proposedOwners.structure.id, 'st');
  const bindingApplied = await call('/api/admin/project-bindings/apply', {
    user: 'admin', method: 'POST', body: {
      rows: [{ project_code: 'PRJ-001', owner_software: 'hw', owner_structure: 'st', owner_id: 'idlead' }]
    }
  });
  assert.equal(bindingApplied.status, 200);
  assert.equal(bindingApplied.data.applied.length, 1);
  const bindingContext = await call('/api/context', { user: 'sw' });
  const boundProject = bindingContext.data.projects.find(project => project.code === 'PRJ-001');
  assert.equal(boundProject.ownerBinding.status, 'complete');

  const swCtx = await call('/api/context', { user: 'sw' });
  assert.equal(swCtx.status, 200);
  assert.equal(swCtx.data.user.isAdmin, false);
  assert.deepEqual(swCtx.data.projects[0].writable, ['software']);
  assert.equal(swCtx.data.projects[0].canViewAll, false);
  assert.equal(swCtx.data.projects[0].features['record.product_feature.write'], true);
  assert.equal(swCtx.data.projects[0].ownerBinding.status, 'complete');

  const pmCtx = await call('/api/context', { user: 'pm' });
  assert.equal(pmCtx.data.projects[0].canViewAll, true);
  assert.equal(pmCtx.data.projects[0].canAppend, true);
  assert.equal(pmCtx.data.projects[0].features['report.generate'], true);

  // 新增、幂等、板块越权、经理追加
  const createBody = { projectCode: 'PRJ-001', section: 'software', content: '软件接口存在延期风险，需要确认依赖。', images: [] };
  const created = await call('/api/records', { user: 'sw', method: 'POST', body: createBody, headers: { 'Idempotency-Key': 'record-1' } });
  assert.equal(created.status, 201);
  const recordId = created.data.id;
  const repeated = await call('/api/records', { user: 'sw', method: 'POST', body: createBody, headers: { 'Idempotency-Key': 'record-1' } });
  assert.equal(repeated.data.id, recordId);
  assert.equal((await call('/api/records', { user: 'sw', method: 'POST', body: { projectCode: 'PRJ-001', section: 'hardware', content: '越权' } })).status, 403);
  const appended = await call('/api/records', { user: 'pm', method: 'POST', body: { projectCode: 'PRJ-001', section: 'software', content: '经理补充：本周评审风险。' } });
  assert.equal(appended.status, 201);

  // 可见范围与本人编辑
  const swRecords = await call('/api/projects/PRJ-001/records', { user: 'sw' });
  assert.equal(swRecords.status, 200);
  assert.ok(swRecords.data.records.every(record => record.author_id === 'sw'));
  const pmRecords = await call('/api/projects/PRJ-001/records', { user: 'pm' });
  assert.equal(pmRecords.data.canViewAll, true);
  assert.ok(pmRecords.data.records.length >= 2);
  assert.equal((await call(`/api/records/${appended.data.id}`, { user: 'sw', method: 'PUT', body: { content: '擅改', images: [] } })).status, 403);
  const edited = await call(`/api/records/${recordId}`, { user: 'sw', method: 'PUT', body: { content: '依赖已确认，风险降低。', images: [] } });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.id, recordId);

  // 图片 pending、归属、绑定、删除与取消
  const uploaded = await call('/api/images', { user: 'sw', method: 'POST', body: { data: png } });
  assert.equal(uploaded.status, 201);
  assert.ok(uploaded.data.token);
  const stolen = await call('/api/records', { user: 'hw', method: 'POST', body: { projectCode: 'PRJ-001', section: 'hardware', content: '引用他人图片', images: [uploaded.data.path] } });
  assert.equal(stolen.status, 400);
  const withImage = await call('/api/records', { user: 'sw', method: 'POST', body: { projectCode: 'PRJ-001', section: 'software', content: '截图记录', images: [uploaded.data.path] } });
  assert.equal(withImage.status, 201);
  assert.equal((await fetch(`${BASE}${uploaded.data.path}`)).status, 401);
  assert.equal((await fetch(`${BASE}${uploaded.data.path}`, { headers: { 'X-Userid': 'sw' } })).status, 200);
  assert.equal((await call(`/api/records/${withImage.data.id}`, { user: 'sw', method: 'DELETE' })).status, 200);
  assert.equal((await fetch(`${BASE}${uploaded.data.path}`, { headers: { 'X-Userid': 'sw' } })).status, 404);

  const pending = await call('/api/images', { user: 'sw', method: 'POST', body: { data: png } });
  assert.equal((await call(`/api/images/${pending.data.token}`, { user: 'sw', method: 'DELETE' })).status, 200);
  assert.equal((await fetch(`${BASE}${pending.data.path}`, { headers: { 'X-Userid': 'sw' } })).status, 404);

  // 功能关闭后写接口拒绝，恢复后可用
  const flag = await call('/api/admin/features/record.product_feature.write', {
    user: 'admin', method: 'PUT', body: { scope: 'project', targetKey: 'PRJ-001', enabled: false }
  });
  assert.equal(flag.status, 200);
  const disabled = await call('/api/records', { user: 'sw', method: 'POST', body: createBody });
  assert.equal(disabled.status, 403);
  assert.equal(disabled.data.error, '功能未开放');
  await call('/api/admin/features/record.product_feature.write', {
    user: 'admin', method: 'PUT', body: { scope: 'project', targetKey: 'PRJ-001', enabled: true }
  });

  // 知识经验一期保持关闭；显式授权可扩大板块能力
  assert.equal((await call('/api/records', { user: 'sw', method: 'POST', body: { ...createBody, type: 'knowledge_experience' } })).status, 403);
  const grant = await call('/api/projects/PRJ-001/grants', {
    user: 'admin', method: 'PUT', body: { userId: 'hw', capabilities: ['section:software'] }
  });
  assert.equal(grant.status, 200);
  assert.equal((await call('/api/records', { user: 'hw', method: 'POST', body: { projectCode: 'PRJ-001', section: 'software', content: '硬件负责人被授权写软件板块' } })).status, 201);

  // 本地系统角色分配与撤销即时生效
  assert.equal((await call('/api/admin/users/pm/roles', { user: 'admin', method: 'PUT', body: { roles: ['sys_admin'] } })).status, 200);
  assert.equal((await call('/api/context', { user: 'pm' })).data.user.isAdmin, true);
  assert.equal((await call('/api/admin/users/pm/roles', { user: 'admin', method: 'PUT', body: { roles: [] } })).status, 200);
  assert.equal((await call('/api/context', { user: 'pm' })).data.user.isAdmin, false);

  // 报告：空项目 409，经理可生成，板块负责人不可生成，回退有标注且可追溯
  assert.equal((await call('/api/reports/generate', { user: 'pm2', method: 'POST', body: { projectCode: 'PRJ-EMPTY' } })).status, 409);
  assert.equal((await call('/api/reports/generate', { user: 'sw', method: 'POST', body: { projectCode: 'PRJ-001' } })).status, 403);
  const report = await call('/api/reports/generate', {
    user: 'pm', method: 'POST', body: { projectCode: 'PRJ-001' }, headers: { 'Idempotency-Key': 'report-1' }
  });
  assert.equal(report.status, 201);
  assert.equal(report.data.status, 'fallback');
  assert.ok(report.data.content.includes('规则生成'));
  assert.ok(report.data.content.includes(`记录 #${recordId}`));
  assert.ok(report.data.input_record_count >= 2);
  const reportRepeated = await call('/api/reports/generate', {
    user: 'pm', method: 'POST', body: { projectCode: 'PRJ-001' }, headers: { 'Idempotency-Key': 'report-1' }
  });
  assert.equal(reportRepeated.data.id, report.data.id);
  assert.equal((await call(`/api/reports/${report.data.id}`, { user: 'pm' })).status, 200);
  assert.equal((await call(`/api/reports/${report.data.id}`, { user: 'sw' })).status, 403);

  // 项目负责人移除后立即失去权限
  const update = await call('/api/projects/PRJ-001', {
    user: 'admin', method: 'PUT',
    body: { name: '权限测试项目', owners: { ...owners, software: undefined } }
  });
  assert.equal(update.status, 200);
  assert.equal((await call('/api/records', { user: 'sw', method: 'POST', body: createBody })).status, 403);

  // 防火墙兼容：实际发送 POST，通过 _method 还原 PUT/DELETE
  const overrideUpdate = await call('/api/projects/PRJ-EMPTY?_method=PUT', {
    user: 'admin', method: 'POST',
    body: { name: '空项目已更新', owners: { manager: { id: 'pm2', name: '经理二' } } }
  });
  assert.equal(overrideUpdate.status, 200);
  assert.equal(overrideUpdate.data.project.name, '空项目已更新');
  const overrideCreated = await call('/api/records', {
    user: 'pm2', method: 'POST',
    body: { projectCode: 'PRJ-EMPTY', section: 'manager', content: '方法覆盖测试' }
  });
  assert.equal(overrideCreated.status, 201);
  const overrideDeleted = await call(`/api/records/${overrideCreated.data.id}?_method=DELETE`, { user: 'pm2', method: 'POST' });
  assert.equal(overrideDeleted.status, 200);

  // 生产静态托管
  const home = await fetch(BASE);
  assert.equal(home.status, 200);
  assert.ok((await home.text()).includes('项目记录'));

  console.log('冒烟测试通过：本地角色/功能开关/权限矩阵/图片生命周期/记录CRUD/报告/静态托管');
} catch (error) {
  console.error(logs.slice(-8000));
  throw error;
} finally {
  if (server && !server.killed) server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
