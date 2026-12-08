// UI 重构配套接口测试：项目列表检索、记录筛选分页、任务排序与负责人聚合、看板聚合。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 39800 + (process.pid % 100);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-ui-api-${process.pid}`;
const NODE_BINARY = process.env.NODE_BINARY || process.execPath;
let server;
let logs = '';

async function call(pathname, { user, method = 'GET', body } = {}) {
  const r = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(user ? { 'X-Userid': user } : {})
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

async function waitReady() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${BASE}/api/auth/config`);
      if (r.ok) return;
    } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('测试服务启动超时');
}

function seed() {
  const seed = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  try {
    const t = new Date().toISOString();
    const insertUser = seed.prepare(`INSERT OR IGNORE INTO local_users
      (id, casdoor_sub, account_name, display_name, status, created_at, updated_at)
      VALUES (?, NULL, ?, ?, 'active', ?, ?)`);
    for (const [id, name] of [['pm', '项目经理'], ['sw', '软件负责人'], ['hw', '硬件负责人']]) {
      insertUser.run(id, id, name, t, t);
    }
    const insertTask = seed.prepare(`INSERT INTO tasks
      (project_code, techexcel_bug_id, title, category, status, priority, milestone, milestone_stage,
       business_unit, assignee_ids, assignee_names, plan_start, plan_end, actual_end, est_hours, spent_hours,
       source_updated_at, synced_at)
      VALUES (?, ?, ?, '项目任务', ?, '2', '', '', '云产品线', ?, ?, '2026-01-01', ?, ?, 10, 8, ?, ?)`);
    insertTask.run('PRJ-001', '1001', '任务B', '新任务', '["sw"]', '["软件负责人"]', '2026-02-01', null, '2026-02-01T00:00:00', t);
    insertTask.run('PRJ-001', '1002', '任务A', '任务完成', '["pm"]', '["项目经理"]', '2026-01-20', '2026-01-20', '2026-01-20T00:00:00', t);
    insertTask.run('PRJ-002', '2001', '其他项目任务', '新任务', '[]', '[]', '2026-03-01', null, '2026-03-01T00:00:00', t);
  } finally {
    seed.close();
  }
}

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
  seed();

  const owners = { software: { id: 'sw', name: '软件负责人' }, manager: { id: 'pm', name: '项目经理' } };
  assert.equal((await call('/api/projects', { user: 'admin', method: 'POST', body: { projectCode: 'PRJ-001', name: '项目一', owners } })).status, 201);
  assert.equal((await call('/api/projects', { user: 'admin', method: 'POST', body: { projectCode: 'PRJ-002', name: '项目二', owners: { manager: { id: 'pm', name: '项目经理' } } } })).status, 201);

  // 项目列表：搜索、分页、负责人筛选、权限裁剪
  const search = await call('/api/projects?q=PRJ-001', { user: 'admin' });
  assert.equal(search.data.total, 1);
  assert.equal(search.data.projects[0].code, 'PRJ-001');
  assert.equal(search.data.projects[0].taskCount, 2);
  assert.equal(search.data.projects[0].openTaskCount, 1);
  const paged = await call('/api/projects?page=1&pageSize=1', { user: 'admin' });
  assert.equal(paged.data.projects.length, 1);
  assert.equal(paged.data.total, 2);
  assert.equal((await call('/api/projects?owner=sw', { user: 'admin' })).data.total, 1);
  assert.equal((await call('/api/projects', { user: 'sw' })).data.total, 1);
  assert.equal((await call('/api/projects', { user: 'hw' })).data.total, 0);

  // 记录：创建、筛选、排序、分页、只看本人
  const record1 = await call('/api/records', { user: 'sw', method: 'POST', body: { projectCode: 'PRJ-001', section: 'software', content: '依赖已确认，风险降低', taskId: '1001', tags: ['依赖', '联调'] } });
  assert.equal(record1.status, 201);
  await call('/api/records', { user: 'sw', method: 'POST', body: { projectCode: 'PRJ-001', section: 'software', content: '接口联调排期', tags: ['联调'] } });
  await call('/api/records', { user: 'pm', method: 'POST', body: { projectCode: 'PRJ-001', section: 'manager', content: '本周评审风险' } });

  const all = await call('/api/projects/PRJ-001/records', { user: 'pm' });
  assert.equal(all.data.total, 3);
  assert.equal((await call('/api/projects/PRJ-001/records?section=manager', { user: 'pm' })).data.total, 1);
  assert.equal((await call('/api/projects/PRJ-001/records?q=依赖', { user: 'pm' })).data.total, 1);
  assert.equal((await call('/api/projects/PRJ-001/records?taskId=1001', { user: 'pm' })).data.total, 1);
  const latest = await call('/api/projects/PRJ-001/records?order=desc&pageSize=1&page=1', { user: 'pm' });
  const second = await call('/api/projects/PRJ-001/records?order=desc&pageSize=1&page=2', { user: 'pm' });
  assert.equal(latest.data.records.length, 1);
  assert.equal(second.data.records.length, 1);
  assert.notEqual(latest.data.records[0].id, second.data.records[0].id);
  const mineOnly = await call('/api/projects/PRJ-001/records?mine=1', { user: 'pm' });
  assert.equal(mineOnly.data.total, 1);
  assert.equal(mineOnly.data.records[0].author_id, 'pm');

  // 任务：排序与负责人聚合
  const sorted = await call('/api/projects/PRJ-001/tasks?sort=title&dir=asc', { user: 'pm' });
  assert.equal(sorted.data.tasks[0].title, '任务A');
  assert.ok(sorted.data.assignees.find(item => item.id === 'sw'));
  const hoursDesc = await call('/api/projects/PRJ-001/tasks?sort=techexcel_bug_id&dir=desc', { user: 'pm' });
  assert.equal(hoursDesc.data.tasks[0].techexcel_bug_id, '1002');

  // 看板：任务聚合、类型分布、时间范围
  const dashboard = await call('/api/dashboard?range=30', { user: 'admin' });
  assert.equal(dashboard.data.trend.length, 30);
  assert.equal(dashboard.data.totals.tasks, 3);
  assert.equal(dashboard.data.totals.openTasks, 2);
  assert.ok(dashboard.data.taskStatusDistribution.find(item => item.status === '新任务' && item.count === 2));
  assert.ok(dashboard.data.recordTypeDistribution.find(item => item.type === 'product_feature' && item.count === 3));
  assert.ok(dashboard.data.taskCategoryDistribution.find(item => item.category === '项目任务' && item.count === 3));
  assert.ok(dashboard.data.tagDistribution.find(item => item.tag === '联调' && item.count === 2));
  assert.ok(dashboard.data.tagDistribution.find(item => item.tag === '依赖' && item.count === 1));
  const projectDashboard = await call('/api/dashboard?projectCode=PRJ-001', { user: 'admin' });
  assert.equal(projectDashboard.data.totals.tasks, 2);
  assert.equal(projectDashboard.data.totals.projects, 1);

  console.log('UI 接口测试通过：项目检索/权限/记录筛选分页/任务排序聚合/看板聚合');
} catch (error) {
  console.error(logs.slice(-6000));
  throw error;
} finally {
  if (server && !server.killed) server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
