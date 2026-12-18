// 企业微信智能机器人回调测试：GET 验证、加密 JSON、项目映射、幂等入库。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { encryptWecomMessage, wecomSignature } from '../server/wecom-bot.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 39900 + (process.pid % 100);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-wecom-${process.pid}`;
const TOKEN = 'wecom-bot-test-token';
const CORP_ID = 'ww-test-corp';
const AES_KEY = crypto.randomBytes(32).toString('base64').replace(/=+$/, '');
const PROJECT_CODE = `BOT-${process.pid}`;
let server;

async function waitReady() {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${BASE}/api/auth/config`)).ok) return; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('测试服务启动超时');
}
async function call(pathname, options = {}) {
  const response = await fetch(`${BASE}${pathname}`, options);
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data };
}
function seedUsers() {
  const seed = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  const timestamp = new Date().toISOString();
  try {
    seed.exec(`CREATE TABLE IF NOT EXISTS local_users (id TEXT PRIMARY KEY, casdoor_sub TEXT UNIQUE, account_name TEXT NOT NULL DEFAULT '', display_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    seed.prepare(`INSERT OR IGNORE INTO local_users (id, casdoor_sub, account_name, display_name, status, created_at, updated_at) VALUES (?, NULL, ?, ?, 'active', ?, ?)`).run('admin', 'admin', '管理员', timestamp, timestamp);
    seed.exec(`CREATE TABLE IF NOT EXISTS user_roles (user_id TEXT NOT NULL, role_key TEXT NOT NULL, scope TEXT NOT NULL, project_code TEXT NOT NULL DEFAULT '', granted_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, expires_at TEXT, PRIMARY KEY (user_id, role_key, scope, project_code))`);
    seed.exec(`CREATE TABLE IF NOT EXISTS roles (key TEXT PRIMARY KEY, name TEXT NOT NULL, scope TEXT NOT NULL, description TEXT NOT NULL DEFAULT '')`);
    seed.exec(`CREATE TABLE IF NOT EXISTS role_permissions (role_key TEXT NOT NULL, capability TEXT NOT NULL, project_code TEXT NOT NULL DEFAULT '', PRIMARY KEY (role_key, capability, project_code))`);
    seed.prepare(`INSERT OR IGNORE INTO role_permissions(role_key, capability, project_code) VALUES ('sys_admin', 'admin:project', '')`).run();
    seed.prepare(`INSERT OR IGNORE INTO user_roles (user_id, role_key, scope, project_code, granted_by, created_at, expires_at) VALUES ('admin', 'sys_admin', 'system', '', 'test', ?, NULL)`).run(timestamp);
  } finally { seed.close(); }
}

try {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  server = spawn(process.execPath, ['--experimental-sqlite', 'server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT), DATA_DIR, WECOM_BOT_TOKEN: TOKEN, WECOM_BOT_ENCODING_AES_KEY: AES_KEY,
      WECOM_BOT_CORP_ID: CORP_ID, WECOM_BOT_PROJECT_MAP: JSON.stringify({ 'chat-001': PROJECT_CODE }),
      CASDOOR_SERVER_URL: '', CASDOOR_CLIENT_ID: '', CASDOOR_CLIENT_SECRET: '', ALLOW_MOCK_LOGIN: 'true', BOOTSTRAP_ADMINS: 'admin', AI_API_URL: '', PUBLIC_BASE_URL: BASE
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await waitReady();
  seedUsers();

  const verification = 'verify-echo';
  const verifyTimestamp = String(Math.floor(Date.now() / 1000));
  const verifyNonce = 'nonce-verify';
  const encryptedEcho = encryptWecomMessage(verification, AES_KEY, CORP_ID, Buffer.alloc(16, 3));
  const verifySignature = wecomSignature(TOKEN, verifyTimestamp, verifyNonce, encryptedEcho);
  const verified = await call(`/api/wecom/bot/callback?msg_signature=${verifySignature}&timestamp=${verifyTimestamp}&nonce=${verifyNonce}&echostr=${encodeURIComponent(encryptedEcho)}`);
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  assert.equal(verified.data, verification);

  const project = await call('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Userid': 'admin' }, body: JSON.stringify({ projectCode: PROJECT_CODE, name: '机器人消息测试项目', owners: { manager: { id: 'admin' } } }) });
  assert.equal(project.status, 201, JSON.stringify(project.data));

  const payload = JSON.stringify({ msgid: 'bot-msg-001', chatid: 'chat-001', chattype: 'group', aibotid: 'ai-001', senderid: 'u-001', senderName: '张三', content: '评审发现硬件风险', create_time: Math.floor(Date.now() / 1000) });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = 'nonce-message';
  const encrypted = encryptWecomMessage(payload, AES_KEY, CORP_ID, Buffer.alloc(16, 4));
  const signature = wecomSignature(TOKEN, timestamp, nonce, encrypted);
  const postPath = `/api/wecom/bot/callback?msg_signature=${signature}&timestamp=${timestamp}&nonce=${nonce}`;
  const received = await call(postPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ encrypt: encrypted }) });
  assert.equal(received.status, 200, JSON.stringify(received.data));
  assert.equal(received.data.errcode, 0);
  const duplicate = await call(postPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ encrypt: encrypted }) });
  assert.equal(duplicate.status, 200, JSON.stringify(duplicate.data));
  assert.equal(duplicate.data.duplicated, true);
  const inbox = await call('/api/ingest/messages?status=pending', { headers: { 'X-Userid': 'admin' } });
  assert.equal(inbox.status, 200);
  assert.equal(inbox.data.total, 1);
  assert.equal(inbox.data.messages[0].source, 'wecom_bot');
  assert.equal(inbox.data.messages[0].projectCode, PROJECT_CODE);
  assert.equal(inbox.data.messages[0].chatId, 'chat-001');
  assert.equal(inbox.data.messages[0].aibotId, 'ai-001');
  console.log('企微机器人回调测试通过：GET 验证/加密 JSON/项目映射/msgid 幂等');
} finally {
  if (server && !server.killed) server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
