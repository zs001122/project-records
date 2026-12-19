import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 44000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-mcp-http-${process.pid}`;
process.env.DATA_DIR = DATA_DIR;
const { db } = await import('../server/db.js');
const timestamp = new Date().toISOString();
for (const [id, name] of [['admin', '管理员'], ['software', '软件负责人']]) {
  db.prepare("INSERT INTO local_users(id, account_name, display_name, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)").run(id, id, name, timestamp, timestamp);
}
db.prepare("INSERT INTO user_roles(user_id, role_key, scope, project_code, granted_by, created_at) VALUES ('admin', 'sys_admin', 'system', '', 'admin', ?)").run(timestamp);
db.prepare('INSERT INTO projects(code, name, owners) VALUES (?, ?, ?)').run('REMOTE-001', '远程 MCP 测试', JSON.stringify({ software: { id: 'software', name: '软件负责人' } }));
db.prepare("INSERT INTO meta(key, value) VALUES ('local_users_migrated_v1', ?)").run(timestamp);
db.close();

let appServer;
let logs = '';
const connections = [];
async function issueToken(userId) {
  const response = await fetch(`${BASE}/api/mcp/token`, { method: 'POST', headers: { 'X-Userid': userId } });
  assert.equal(response.status, 200);
  return (await response.json()).token;
}
async function connect(token) {
  const client = new Client({ name: 'remote-mcp-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } }
  });
  await client.connect(transport);
  connections.push({ client, transport });
  return client;
}
function result(response) {
  assert.notEqual(response.isError, true, response.content?.[0]?.text);
  return response.structuredContent.result;
}

try {
  appServer = spawn(process.execPath, ['--experimental-sqlite', 'server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT), DATA_DIR,
      CASDOOR_SERVER_URL: '', CASDOOR_CLIENT_ID: '', CASDOOR_CLIENT_SECRET: '',
      ALLOW_MOCK_LOGIN: 'true', BOOTSTRAP_ADMINS: '', AI_API_URL: '',
      MCP_PUBLIC_URL: 'https://example.test/pm/mcp'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  appServer.stdout.on('data', chunk => { logs += chunk; });
  appServer.stderr.on('data', chunk => { logs += chunk; });
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/api/auth/config`)).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, '隔离平台启动超时');

  const unauthorized = await fetch(`${BASE}/mcp`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  });
  assert.equal(unauthorized.status, 401);

  const configResponse = await fetch(`${BASE}/api/mcp/config`, { headers: { 'X-Userid': 'software' } });
  const config = await configResponse.json();
  assert.equal(config.url, 'https://example.test/pm/mcp');
  assert.equal(config.hasToken, false);

  const softwareToken = await issueToken('software');
  const adminToken = await issueToken('admin');
  assert.ok(softwareToken.startsWith('prmcp_'));
  assert.notEqual(softwareToken, adminToken);
  const { DatabaseSync } = await import('node:sqlite');
  const tokenDb = new DatabaseSync(path.join(DATA_DIR, 'records.db'), { readOnly: true });
  assert.equal(tokenDb.prepare('SELECT COUNT(*) AS count FROM mcp_tokens').get().count, 2);
  tokenDb.close();

  const software = await connect(softwareToken);
  const remoteTools = await software.listTools();
  assert.ok(remoteTools.tools.length >= 34);
  for (const name of ['ingest_messages_list', 'ingest_message_confirm', 'ingest_message_ignore']) {
    assert.ok(remoteTools.tools.some(tool => tool.name === name), `缺少 MCP 工具 ${name}`);
  }
  const workspace = result(await software.callTool({ name: 'workspace_get', arguments: {} }));
  assert.equal(workspace.user.id, 'software');
  const created = result(await software.callTool({
    name: 'product_feature_create',
    arguments: { projectCode: 'REMOTE-001', section: 'software', content: '通过远程 MCP 提交', confirmed: true }
  }));
  assert.ok(created.id);
  const denied = await software.callTool({ name: 'admin_users_list', arguments: {} });
  assert.equal(denied.isError, true);

  const admin = await connect(adminToken);
  const users = result(await admin.callTool({ name: 'admin_users_list', arguments: { keyword: '软件' } }));
  assert.equal(users.totalMatched, 1);
  console.log(`远程 MCP 集成测试通过：Bearer 认证、公网配置、${remoteTools.tools.length} 个工具、短期会话、成员提交和管理员权限均符合预期。`);
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  for (const { client, transport } of connections) await Promise.allSettled([client.close(), transport.close()]);
  if (appServer && !appServer.killed) {
    appServer.kill('SIGTERM');
    await new Promise(resolve => appServer.once('exit', resolve));
  }
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}

