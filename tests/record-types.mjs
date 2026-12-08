// KB-20/21 测试：记录类型扩展与开关、标签、表格链接登记、看板聚合。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 39700 + (process.pid % 90);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-types-${process.pid}`;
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

function seedUsers() {
  const seed = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  try {
    const t = new Date().toISOString();
    const insert = seed.prepare(`INSERT OR IGNORE INTO local_users
      (id, casdoor_sub, account_name, display_name, status, created_at, updated_at)
      VALUES (?, NULL, ?, ?, 'active', ?, ?)`);
    for (const [id, name] of [['pm', '项目经理'], ['sw', '软件负责人'], ['hw', '硬件负责人']]) insert.run(id, id, name, t, t);
  } finally {
    seed.close();
  }
}

const createRecord = (user, type, extra = {}) => call('/api/records', {
  user,
  method: 'POST',
  body: { projectCode: 'PRJ-001', section: 'software', content: `${type} 内容`, type, ...extra }
});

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
  seedUsers();

  assert.equal((await call('/api/projects', {
    user: 'admin', method: 'POST',
    body: {
      projectCode: 'PRJ-001',
      name: '类型测试项目',
      owners: { software: { id: 'sw', name: '软件负责人' }, manager: { id: 'pm', name: '项目经理' } }
    }
  })).status, 201);

  // 六类开放类型均可创建；知识经验仍关闭
  for (const type of ['product_feature', 'decision', 'issue', 'test_result', 'review_note', 'change_note']) {
    const created = await createRecord('sw', type, { tags: type === 'issue' ? ['数据中心', '接口联调'] : [] });
    assert.equal(created.status, 201, type);
    assert.equal(created.data.type, type);
  }
  assert.equal((await createRecord('sw', 'knowledge_experience')).status, 403);
  assert.equal((await createRecord('sw', 'unknown_type')).status, 400);

  // 关闭 issue 写开关：仅该类型被拒绝，其他类型不受影响
  await call('/api/admin/features/record.issue.write', {
    user: 'admin', method: 'PUT', body: { scope: 'project', targetKey: 'PRJ-001', enabled: false }
  });
  const blocked = await createRecord('sw', 'issue');
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.error, '功能未开放');
  assert.equal((await createRecord('sw', 'decision')).status, 201);
  await call('/api/admin/features/record.issue.write', {
    user: 'admin', method: 'PUT', body: { scope: 'project', targetKey: 'PRJ-001', enabled: true }
  });

  // 关闭 decision 时间轴读开关：项目经理不能再读该类型，issue 仍可读
  await call('/api/admin/features/timeline.decision.read.all', {
    user: 'admin', method: 'PUT', body: { scope: 'project', targetKey: 'PRJ-001', enabled: false }
  });
  assert.equal((await call('/api/projects/PRJ-001/records?type=decision', { user: 'pm' })).status, 403);
  assert.equal((await call('/api/projects/PRJ-001/records?type=issue', { user: 'pm' })).status, 200);
  await call('/api/admin/features/timeline.decision.read.all', {
    user: 'admin', method: 'PUT', body: { scope: 'project', targetKey: 'PRJ-001', enabled: true }
  });

  // 按类型与标签筛选
  const all = await call('/api/projects/PRJ-001/records?type=all', { user: 'pm' });
  assert.equal(all.data.total, 7);
  const issues = await call('/api/projects/PRJ-001/records?type=issue', { user: 'pm' });
  assert.equal(issues.data.total, 1);
  assert.deepEqual(issues.data.records[0].tags, ['数据中心', '接口联调']);
  assert.equal((await call('/api/projects/PRJ-001/records?type=all&tag=数据中心', { user: 'pm' })).data.total, 1);
  assert.equal((await call('/api/projects/PRJ-001/records?type=all&tag=不存在', { user: 'pm' })).data.total, 0);
  const tooManyTags = await createRecord('sw', 'issue', { tags: Array.from({ length: 11 }, (_, i) => `tag${i}`) });
  assert.equal(tooManyTags.status, 400);

  // 表格链接：登记、校验、权限、编辑、删除
  assert.equal((await call('/api/projects/PRJ-001/spread-links', {
    user: 'sw', method: 'POST', body: { name: '问题跟踪表', url: 'not-a-url' }
  })).status, 400);
  assert.equal((await call('/api/projects/PRJ-001/spread-links', {
    user: 'hw', method: 'POST', body: { name: '无权限', url: 'https://example.com/a' }
  })).status, 403);
  const link = await call('/api/projects/PRJ-001/spread-links', {
    user: 'sw', method: 'POST',
    body: { name: 'IoT 问题跟踪表', url: 'https://docs.example.com/sheet/1', ownerId: 'pm', note: '每周五更新' }
  });
  assert.equal(link.status, 201);
  const linkId = link.data.id;
  const linkList = await call('/api/projects/PRJ-001/spread-links', { user: 'pm' });
  assert.equal(linkList.data.links.length, 1);
  assert.equal(linkList.data.links[0].owner_name, '项目经理');
  assert.equal(linkList.data.editable, true);
  const updated = await call(`/api/spread-links/${linkId}`, {
    user: 'pm', method: 'PUT',
    body: { name: 'IoT 问题跟踪表（滚动）', url: 'https://docs.example.com/sheet/2', ownerId: 'sw', note: '' }
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.url, 'https://docs.example.com/sheet/2');
  assert.equal((await call(`/api/spread-links/${linkId}`, { user: 'hw', method: 'DELETE' })).status, 403);
  assert.equal((await call(`/api/spread-links/${linkId}`, { user: 'sw', method: 'DELETE' })).status, 200);

  // 看板：类型分布与表格链接统计
  const dashboard = await call('/api/dashboard', { user: 'admin' });
  assert.ok(dashboard.data.recordTypeDistribution.find(item => item.type === 'issue' && item.count === 1));
  assert.ok(dashboard.data.recordTypeDistribution.find(item => item.type === 'decision' && item.count === 2));
  assert.equal(dashboard.data.totals.spreadLinks, 0);
  await call('/api/projects/PRJ-001/spread-links', {
    user: 'pm', method: 'POST', body: { name: '进度表', url: 'https://docs.example.com/sheet/3' }
  });
  assert.equal((await call('/api/dashboard', { user: 'admin' })).data.totals.spreadLinks, 1);

  console.log('记录类型与表格链接测试通过：六类开放/知识经验关闭/类型开关/标签/链接 CRUD 与权限/看板聚合');
} catch (error) {
  console.error(logs.slice(-6000));
  throw error;
} finally {
  if (server && !server.killed) server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
