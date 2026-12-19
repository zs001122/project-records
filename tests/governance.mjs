// 治理设置接口测试：总览、企微配置状态、项目绑定汇总和审计分页。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 39800 + (process.pid % 100);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-governance-${process.pid}`;
let server;

async function call(pathname, { method = 'GET', body, user } = {}) {
  const response = await fetch(`${BASE}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user ? { 'X-Userid': user } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}
function seed() {
  const db = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  const t = new Date().toISOString();
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS local_users (
      id TEXT PRIMARY KEY, casdoor_sub TEXT UNIQUE, account_name TEXT NOT NULL DEFAULT '', display_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`);
    db.prepare(`INSERT OR IGNORE INTO local_users(id, account_name, display_name, status, created_at, updated_at)
      VALUES ('admin', 'admin', '管理员', 'active', ?, ?)`).run(t, t);
    db.exec(`CREATE TABLE IF NOT EXISTS roles(key TEXT PRIMARY KEY, name TEXT NOT NULL, scope TEXT NOT NULL, description TEXT NOT NULL DEFAULT '')`);
    db.exec(`CREATE TABLE IF NOT EXISTS role_permissions(role_key TEXT NOT NULL, capability TEXT NOT NULL, project_code TEXT NOT NULL DEFAULT '', PRIMARY KEY(role_key, capability, project_code))`);
    db.exec(`CREATE TABLE IF NOT EXISTS user_roles(user_id TEXT NOT NULL, role_key TEXT NOT NULL, scope TEXT NOT NULL, project_code TEXT NOT NULL DEFAULT '', granted_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, expires_at TEXT, PRIMARY KEY(user_id, role_key, scope, project_code))`);
    db.prepare(`INSERT OR IGNORE INTO role_permissions(role_key, capability, project_code) VALUES ('sys_admin', 'admin:project', '')`).run();
    db.prepare(`INSERT OR IGNORE INTO user_roles(user_id, role_key, scope, granted_by, created_at) VALUES ('admin', 'sys_admin', 'system', 'test', ?)`).run(t);
  } finally { db.close(); }
}
async function waitReady() {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${BASE}/api/auth/config`)).ok) return; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('治理测试服务启动超时');
}
try {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  server = spawn(process.execPath, ['--experimental-sqlite', 'server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_DIR, BOOTSTRAP_ADMINS: 'admin', ALLOW_MOCK_LOGIN: 'true',
      CASDOOR_SERVER_URL: '', CASDOOR_CLIENT_ID: '', CASDOOR_CLIENT_SECRET: '', AI_API_URL: '', PUBLIC_BASE_URL: BASE,
      WECOM_BOT_TOKEN: 'governance-token', WECOM_BOT_ENCODING_AES_KEY: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await waitReady();
  seed();
  const project = await call('/api/projects', { user: 'admin', method: 'POST', body: { projectCode: `GOV-${process.pid}`, name: '治理测试项目', owners: {} } });
  assert.equal(project.status, 201, JSON.stringify(project.data));
  const overview = await call('/api/admin/governance/overview', { user: 'admin' });
  assert.equal(overview.status, 200, JSON.stringify(overview.data));
  assert.equal(overview.data.bot.configured, true);
  assert.ok(overview.data.binding.total >= 1);
  assert.ok(['incomplete', 'complete', 'stale'].includes(overview.data.binding.projects[0].status));
  const bot = await call('/api/admin/wecom-bot/status', { user: 'admin' });
  assert.equal(bot.status, 200);
  assert.equal(bot.data.tokenConfigured, true);
  assert.equal(Object.hasOwn(bot.data, 'token'), false);
  const mappingProjectCode = `GOV-${process.pid}`;
  const mapping = await call('/api/admin/wecom-bot/mappings', {
    user: 'admin', method: 'PUT',
    body: { mappings: [{ keyType: 'chatid', keyValue: 'chat-governance', projectCode: mappingProjectCode }] }
  });
  assert.equal(mapping.status, 200, JSON.stringify(mapping.data));
  assert.equal(mapping.data.mappings.some(item => item.keyType === 'chatid' && item.keyValue === 'chat-governance' && item.projectCode === mappingProjectCode), true);
  const mappingRead = await call('/api/admin/wecom-bot/mappings', { user: 'admin' });
  assert.equal(mappingRead.status, 200);
  assert.equal(mappingRead.data.mappings.some(item => item.keyValue === 'chat-governance'), true);
  const summary = await call('/api/admin/project-bindings/summary', { user: 'admin' });
  assert.equal(summary.status, 200);
  assert.equal(summary.data.total, overview.data.binding.total);
  const audit = await call('/api/admin/audit-logs?pageSize=5', { user: 'admin' });
  assert.equal(audit.status, 200);
  assert.ok(audit.data.total >= 1);
  assert.ok(audit.data.rows.some(row => row.action === 'project.create'));
  const forbidden = await call('/api/admin/governance/overview', { user: 'nobody' });
  assert.equal(forbidden.status, 401);
  console.log('治理接口测试通过：总览/机器人状态/绑定汇总/审计分页/权限校验');
} finally {
  if (server && !server.killed) server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
