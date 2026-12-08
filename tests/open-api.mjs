// KB-30～33、KB-62：维度快照、开放接口令牌、项目范围、限流、审计与脱敏。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 39500 + (process.pid % 90);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-openapi-${process.pid}`;
let server, logs = '';
async function call(pathname, { user, token, method = 'GET', body } = {}) {
  const r = await fetch(`${BASE}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user ? { 'X-Userid': user } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: r.status, data: await r.json().catch(() => ({})), headers: r.headers };
}
async function waitReady() {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`${BASE}/api/auth/config`); if (r.ok) return; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`测试服务启动超时\n${logs}`);
}
function seedUsers() {
  const seed = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  try {
    const t = new Date().toISOString();
    const insert = seed.prepare(`INSERT OR IGNORE INTO local_users(id, casdoor_sub, account_name, display_name, status, created_at, updated_at)
      VALUES (?, NULL, ?, ?, 'active', ?, ?)`);
    for (const [id, name] of [['pm', '项目经理'], ['sw', '软件负责人'], ['pa', '项目管理员']]) insert.run(id, id, name, t, t);
    seed.prepare("INSERT OR IGNORE INTO roles(key, name, scope, description) VALUES ('project_admin_only', '仅项目管理', 'system', '无开放接口管理权')").run();
    seed.prepare("INSERT OR IGNORE INTO role_permissions(role_key, capability, project_code) VALUES ('project_admin_only', 'admin:project', '')").run();
    seed.prepare("INSERT OR IGNORE INTO user_roles(user_id, role_key, scope, project_code, granted_by, created_at) VALUES ('pa', 'project_admin_only', 'system', '', 'admin', ?)").run(t);
  } finally { seed.close(); }
}
try {
  fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.mkdirSync(DATA_DIR, { recursive: true });
  server = spawn(process.execPath, ['--experimental-sqlite', 'server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_DIR, CASDOOR_SERVER_URL: '', CASDOOR_CLIENT_ID: '', CASDOOR_CLIENT_SECRET: '', ALLOW_MOCK_LOGIN: 'true', BOOTSTRAP_ADMINS: 'admin', AI_API_URL: '', PUBLIC_BASE_URL: BASE },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', chunk => { logs += chunk; }); server.stderr.on('data', chunk => { logs += chunk; });
  await waitReady(); seedUsers();
  for (const code of ['PRJ-001', 'PRJ-002']) {
    assert.equal((await call('/api/projects', { user: 'admin', method: 'POST', body: { projectCode: code, name: `${code} 项目`, owners: { software: { id: 'sw', name: '软件负责人' }, manager: { id: 'pm', name: '项目经理' } } } })).status, 201);
    assert.equal((await call('/api/records', { user: 'sw', method: 'POST', body: { projectCode: code, section: 'software', type: 'issue', content: `${code} 电源问题`, tags: ['电源', code], taskId: null } })).status, 201);
  }
  assert.equal((await call('/api/records', { user: 'sw', method: 'POST', body: { projectCode: 'PRJ-001', section: 'software', type: 'review_note', content: '评审通过', tags: ['评审'] } })).status, 201);
  assert.equal((await call('/api/admin/standards', { user: 'admin', method: 'POST', body: { code: 'HW-SCH', name: '硬件规范', version: 'V1.0', clauses: [{ clauseNo: '2.1', title: '电源', content: '入口应有保护。' }] } })).status, 201);
  const doc = await call('/api/conclusion-docs', { user: 'sw', method: 'POST', body: { projectCode: 'PRJ-001', title: '复盘结论', content: '接口需提前冻结。', tags: ['复盘'] } });
  assert.equal(doc.status, 201);
  assert.equal((await call(`/api/conclusion-docs/${doc.data.id}/review`, { user: 'pm', method: 'PUT', body: { decision: 'approve' } })).status, 200);
  assert.equal((await call('/api/conclusion-docs', { user: 'sw', method: 'POST', body: { projectCode: 'PRJ-001', title: '待审核秘密', content: '不应开放' } })).status, 201);

  const seed = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  const t = new Date().toISOString();
  for (const code of ['PRJ-001', 'PRJ-002']) {
    seed.prepare(`INSERT INTO tasks(project_code, techexcel_bug_id, title, category, status, assignee_ids, assignee_names, synced_at)
      VALUES (?, '101', ?, '1、软件开发', '任务执行中', ?, ?, ?)`)
      .run(code, `${code} 数据中心任务`, JSON.stringify(['sw']), JSON.stringify(['软件负责人']), t);
  }
  seed.prepare(`INSERT INTO tasks(project_code, techexcel_bug_id, title, category, status, assignee_ids, assignee_names, synced_at)
    VALUES ('PRJ-001', '102', '未匹配负责人任务', '项目任务', '任务执行中', '[]', '["未匹配人"]', ?)`).run(t);
  seed.close();

  // 快照可重复生成，结果数量保持一致
  const snapshot1 = await call('/api/admin/dimensions/snapshots/run', { user: 'admin', method: 'POST', body: {} });
  const snapshot2 = await call('/api/admin/dimensions/snapshots/run', { user: 'admin', method: 'POST', body: {} });
  assert.equal(snapshot1.status, 200, JSON.stringify(snapshot1.data));
  assert.equal(snapshot2.data.count, snapshot1.data.count);
  assert.ok(snapshot1.data.count > 10);
  assert.ok((await call('/api/dimensions', { user: 'sw' })).data.latestSnapshotDate);

  // 未明确选择全部项目时，空范围直接拒绝；非 sys_admin 不能创建开放令牌
  assert.equal((await call('/api/admin/open-api/tokens', { user: 'admin', method: 'POST', body: { name: '空范围', projectScopes: [] } })).status, 400);
  assert.equal((await call('/api/admin/open-api/tokens', { user: 'pa', method: 'POST', body: { name: '越权全量', allProjects: true, projectScopes: [] } })).status, 403);

  const created = await call('/api/admin/open-api/tokens', { user: 'admin', method: 'POST', body: { name: '研发只读', projectScopes: ['PRJ-001'], rateLimitPerMin: 60 } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const token = created.data.token;
  assert.ok(token.startsWith('gvs_open_'));
  assert.equal(created.data.tokenHash, undefined);
  assert.equal((await call('/api/open/v1/projects')).status, 401);
  assert.equal((await call('/api/open/v1/projects', { token: 'invalid' })).status, 401);
  assert.equal((await call('/api/open/v1/meta', { token })).data.allProjects, false);

  const projects = await call('/api/open/v1/projects', { token });
  assert.equal(projects.status, 200);
  assert.deepEqual(projects.data.items.map(item => item.code), ['PRJ-001']);
  const records = await call('/api/open/v1/records?projectCode=PRJ-001&type=issue&tag=电源', { token });
  assert.equal(records.status, 200);
  assert.equal(records.data.total, 1);
  assert.equal(records.data.items[0].author_name, undefined);
  assert.equal(records.data.items[0].author_id, undefined);
  assert.equal((await call('/api/open/v1/records?projectCode=PRJ-002', { token })).status, 403);
  assert.equal((await call('/api/open/v1/records', { token })).data.items.every(item => item.projectCode === 'PRJ-001'), true);

  const tasks = await call('/api/open/v1/tasks?projectCode=PRJ-001', { token });
  assert.equal(tasks.data.total, 2);
  assert.equal(tasks.data.items[0].assignee_names, undefined);
  assert.deepEqual(tasks.data.items[0].assigneeIds, ['sw']);
  const dimensions = await call('/api/open/v1/dimensions?projectCode=PRJ-001&dimension=tag', { token });
  assert.equal(dimensions.status, 200);
  assert.ok(dimensions.data.items.length > 0);
  assert.ok(dimensions.data.items.every(item => item.dimension.projectCode === 'PRJ-001'));
  assert.ok(dimensions.data.items.some(item => item.dimension.tag === '电源'));
  const scopedDimensions = await call('/api/open/v1/dimensions', { token });
  assert.ok(scopedDimensions.data.items.every(item => item.dimension.projectCode === 'PRJ-001'));
  const assigneeDimensions = await call('/api/open/v1/dimensions?projectCode=PRJ-001&dimension=assignee', { token });
  assert.ok(assigneeDimensions.data.items.some(item => item.dimension.sourceKey));
  assert.equal(JSON.stringify(assigneeDimensions.data).includes('未匹配人'), false);
  assert.equal(JSON.stringify(assigneeDimensions.data).includes('sourceName'), false);

  const standards = await call('/api/open/v1/standards?code=HW-SCH', { token });
  assert.equal(standards.data.total, 1);
  assert.equal(standards.data.items[0].clauses.length, 1);
  const conclusions = await call('/api/open/v1/conclusion-docs?projectCode=PRJ-001', { token });
  assert.equal(conclusions.data.total, 1);
  assert.equal(conclusions.data.items[0].title, '复盘结论');
  assert.equal(conclusions.data.items[0].author_name, undefined);
  assert.equal(conclusions.data.items.some(item => item.title === '待审核秘密'), false);

  // 全范围令牌可读全局维度；项目范围令牌不能读其他项目
  const allToken = (await call('/api/admin/open-api/tokens', { user: 'admin', method: 'POST', body: { name: '全量只读', allProjects: true, projectScopes: [] } })).data.token;
  assert.equal((await call('/api/open/v1/projects', { token: allToken })).data.total, 2);
  assert.ok((await call('/api/open/v1/dimensions?dimension=tag', { token: allToken })).data.items.some(item => !item.dimension.projectCode));

  // 每分钟限流与响应头
  const limited = await call('/api/admin/open-api/tokens', { user: 'admin', method: 'POST', body: { name: '限流测试', allProjects: true, projectScopes: [], rateLimitPerMin: 2 } });
  const limitedToken = limited.data.token;
  assert.equal((await call('/api/open/v1/meta', { token: limitedToken })).status, 200);
  assert.equal((await call('/api/open/v1/meta', { token: limitedToken })).status, 200);
  const third = await call('/api/open/v1/meta', { token: limitedToken });
  assert.equal(third.status, 429);
  assert.equal(third.data.code, 'OPEN_API_RATE_LIMITED');
  assert.ok(third.headers.get('retry-after'));

  await new Promise(resolve => setTimeout(resolve, 30));
  const check = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  const audits = check.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'open_api.request'").get().count;
  const limitedAudits = check.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'open_api.request' AND detail LIKE '%\"rateLimited\":true%'").get().count;
  check.close();
  assert.ok(audits >= 10);
  assert.ok(limitedAudits >= 1);
  assert.equal((await call(`/api/admin/open-api/tokens/${created.data.id}`, { user: 'admin', method: 'PUT', body: { status: 'disabled' } })).status, 200);
  assert.equal((await call('/api/open/v1/projects', { token })).status, 403);
  console.log('开放接口测试通过：每日快照、Bearer 令牌、项目范围、限流、审计、脱敏、标准与入库文档');
} catch (error) {
  console.error(error); if (logs) console.error(logs.slice(-5000)); process.exitCode = 1;
} finally {
  if (server) server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
