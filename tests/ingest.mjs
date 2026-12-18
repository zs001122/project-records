// 企业微信/应用端消息交接测试：服务令牌、msgid 幂等、权限确认和忽略留痕。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 39700 + (process.pid % 200);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-ingest-${process.pid}`;
const TOKEN = 'ingest-test-token';
const PROJECT_CODE = `INGEST-${process.pid}`;
let server;

async function call(pathname, { user, method = 'GET', body, token } = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(user ? { 'X-Userid': user } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
  const response = await fetch(`${BASE}${pathname}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

function seedUsers() {
  const seed = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  const timestamp = new Date().toISOString();
  try {
    seed.exec(`CREATE TABLE IF NOT EXISTS local_users (
      id TEXT PRIMARY KEY,
      casdoor_sub TEXT UNIQUE,
      account_name TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    const insert = seed.prepare(`INSERT OR IGNORE INTO local_users
      (id, casdoor_sub, account_name, display_name, status, created_at, updated_at)
      VALUES (?, NULL, ?, ?, 'active', ?, ?)`);
    for (const [id, name] of [['admin', '管理员'], ['pm', '项目经理'], ['sw', '软件负责人'], ['outsider', '外部人员']]) {
      insert.run(id, id, name, timestamp, timestamp);
    }
    seed.exec(`CREATE TABLE IF NOT EXISTS user_roles (
      user_id TEXT NOT NULL, role_key TEXT NOT NULL, scope TEXT NOT NULL,
      project_code TEXT NOT NULL DEFAULT '', granted_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, expires_at TEXT,
      PRIMARY KEY (user_id, role_key, scope, project_code)
    )`);
    seed.exec(`CREATE TABLE IF NOT EXISTS roles (key TEXT PRIMARY KEY, name TEXT NOT NULL, scope TEXT NOT NULL, description TEXT NOT NULL DEFAULT '')`);
    seed.exec(`CREATE TABLE IF NOT EXISTS role_permissions (role_key TEXT NOT NULL, capability TEXT NOT NULL, project_code TEXT NOT NULL DEFAULT '', PRIMARY KEY (role_key, capability, project_code))`);
    seed.prepare(`INSERT OR IGNORE INTO role_permissions(role_key, capability, project_code) VALUES ('sys_admin', 'admin:project', '')`).run();
    seed.prepare(`INSERT OR IGNORE INTO user_roles
      (user_id, role_key, scope, project_code, granted_by, created_at, expires_at)
      VALUES ('admin', 'sys_admin', 'system', '', 'test', ?, NULL)`).run(timestamp);
  } finally { seed.close(); }
}

async function waitReady() {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/api/auth/config`)).ok) return; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('测试服务启动超时');
}

try {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  server = spawn(process.execPath, ['--experimental-sqlite', 'server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT), DATA_DIR, INGEST_SERVICE_TOKEN: TOKEN,
      CASDOOR_SERVER_URL: '', CASDOOR_CLIENT_ID: '', CASDOOR_CLIENT_SECRET: '',
      ALLOW_MOCK_LOGIN: 'true', BOOTSTRAP_ADMINS: 'admin', AI_API_URL: '', PUBLIC_BASE_URL: BASE
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await waitReady();
  seedUsers();

  assert.equal((await call('/api/ingest/messages', { token: 'bad', method: 'POST', body: { msgid: 'bad', content: 'x' } })).status, 401);
  const createdProject = await call('/api/projects', {
    user: 'admin', method: 'POST', body: {
      projectCode: PROJECT_CODE, name: '消息交接测试项目',
      owners: { manager: { id: 'pm' }, software: { id: 'sw' } }
    }
  });
  assert.equal(createdProject.status, 201, JSON.stringify(createdProject.data));
  const payload = { msgid: 'wecom-msg-001', projectCode: PROJECT_CODE, senderName: '软件负责人', content: '接口联调存在风险' };
  const received = await call('/api/ingest/messages', { token: TOKEN, method: 'POST', body: payload });
  assert.equal(received.status, 201, JSON.stringify(received.data));
  assert.equal(received.data.message.status, 'pending');
  const duplicate = await call('/api/ingest/messages', { token: TOKEN, method: 'POST', body: payload });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.data.duplicated, true);
  assert.equal((await call('/api/ingest/messages', { user: 'outsider' })).data.total, 0);

  const inbox = await call('/api/ingest/messages', { user: 'pm' });
  assert.equal(inbox.status, 200);
  assert.equal(inbox.data.total, 1);
  const confirmed = await call(`/api/ingest/messages/${received.data.message.id}/confirm`, {
    user: 'sw', method: 'PUT', body: { section: 'software', type: 'issue', tags: ['联调'] }
  });
  assert.equal(confirmed.status, 201);
  assert.equal(confirmed.data.source, 'wecom_group');
  assert.equal(confirmed.data.source_ref, payload.msgid);
  assert.equal((await call('/api/ingest/messages?status=pending', { user: 'pm' })).data.total, 0);
  assert.equal((await call(`/api/ingest/messages/${received.data.message.id}/confirm`, { user: 'sw', method: 'PUT', body: { section: 'software' } })).status, 409);

  const ignoredMessage = await call('/api/ingest/messages', { token: TOKEN, method: 'POST', body: { msgid: 'wecom-msg-002', content: '无关消息' } });
  assert.equal(ignoredMessage.status, 201);
  const ignored = await call(`/api/ingest/messages/${ignoredMessage.data.message.id}/ignore`, { user: 'admin', method: 'PUT', body: { note: '非项目消息' } });
  assert.equal(ignored.status, 200);
  assert.equal(ignored.data.status, 'ignored');
  console.log('消息交接测试通过：服务令牌/msgid 幂等/待归类/权限确认/忽略留痕');
} finally {
  if (server && !server.killed) server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
