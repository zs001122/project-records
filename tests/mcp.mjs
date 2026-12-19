import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPlatformMcpServer } from '../mcp/server.js';
import { PlatformClient } from '../mcp/platform-client.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 43000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-mcp-${process.pid}`;
process.env.DATA_DIR = DATA_DIR;
const { db } = await import('../server/db.js');
const timestamp = new Date().toISOString();
for (const [id, name] of [['admin', '管理员'], ['manager', '项目经理'], ['software', '软件负责人']]) {
  db.prepare("INSERT INTO local_users(id, account_name, display_name, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)").run(id, id, name, timestamp, timestamp);
}
db.prepare("INSERT INTO user_roles(user_id, role_key, scope, project_code, granted_by, created_at) VALUES ('admin', 'sys_admin', 'system', '', 'admin', ?)").run(timestamp);
const owners = {
  manager: { id: 'manager', name: '项目经理' },
  software: { id: 'software', name: '软件负责人' }
};
db.prepare('INSERT INTO projects(code, name, owners) VALUES (?, ?, ?)').run('MCP-001', 'MCP 权限测试', JSON.stringify(owners));
db.prepare("INSERT INTO records(project_code, section, type, content, images, author_id, author_name, created_at, updated_at) VALUES ('MCP-001', 'software', 'product_feature', '经理记录', '[]', 'manager', '项目经理', ?, ?)").run(timestamp, timestamp);
db.prepare("INSERT INTO records(project_code, section, type, content, images, author_id, author_name, created_at, updated_at) VALUES ('MCP-001', 'software', 'product_feature', '软件本人记录', '[]', 'software', '软件负责人', ?, ?)").run(timestamp, timestamp);
db.prepare("INSERT INTO tasks(project_code, techexcel_bug_id, title, category, status, assignee_ids, assignee_names, synced_at) VALUES ('MCP-001', '101', '数据中心设计', '项目任务', '任务执行中', '[\"software\"]', '[\"软件负责人\"]', ?)").run(timestamp);
db.prepare("INSERT INTO spread_links(project_code, name, url, owner_id, note, created_by, created_at, updated_at) VALUES ('MCP-001', '问题滚动表', 'https://docs.example.com/mcp', 'manager', '每周更新', 'manager', ?, ?)").run(timestamp, timestamp);
db.prepare("INSERT INTO standards(code, name, category, current_version, created_by, created_at, updated_at) VALUES ('HW-SCH', '硬件原理图设计规范', '硬件', 'V1.0', 'admin', ?, ?)").run(timestamp, timestamp);
db.prepare("INSERT INTO standard_versions(standard_code, version, created_by, created_at) VALUES ('HW-SCH', 'V1.0', 'admin', ?)").run(timestamp);
db.prepare("INSERT INTO standard_clauses(standard_code, version, clause_no, title, content, sort_order, created_at, updated_at) VALUES ('HW-SCH', 'V1.0', '2.1', '电源入口保护', '电源入口应设置保护。', 10, ?, ?)").run(timestamp, timestamp);
db.prepare("INSERT INTO meta(key, value) VALUES ('local_users_migrated_v1', ?)").run(timestamp);
db.close();

let appServer;
let logs = '';
const connections = [];
async function connect(userId) {
  const platform = new PlatformClient({ PROJECT_RECORDS_URL: BASE, PROJECT_RECORDS_USER_ID: userId });
  const mcp = createPlatformMcpServer(platform);
  const client = new Client({ name: 'mcp-integration-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(clientTransport), mcp.connect(serverTransport)]);
  connections.push({ client, mcp });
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
      ALLOW_MOCK_LOGIN: 'true', BOOTSTRAP_ADMINS: '', AI_API_URL: ''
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

  const software = await connect('software');
  const tools = await software.listTools();
  assert.equal(tools.tools.length, 31);
  const workspace = result(await software.callTool({ name: 'workspace_get', arguments: {} }));
  assert.equal(workspace.user.id, 'software');
  assert.equal(workspace.projects[0].writable[0], 'software');

  const records = result(await software.callTool({ name: 'project_records_list', arguments: { projectCode: 'MCP-001', contentMaxLength: 100 } }));
  assert.equal(records.totalVisible, 1);
  assert.equal(records.records[0].content, '软件本人记录');

  const unconfirmed = await software.callTool({
    name: 'product_feature_create',
    arguments: { projectCode: 'MCP-001', section: 'software', content: '未确认的写入应被阻止' }
  });
  assert.equal(unconfirmed.isError, true);
  assert.match(unconfirmed.content[0].text, /confirmed=true|明确确认|修改平台数据|expected true/);

  const created = result(await software.callTool({
    name: 'product_feature_create',
    arguments: { projectCode: 'MCP-001', section: 'software', content: '通过 MCP 提交的软件特征', confirmed: true }
  }));
  assert.ok(created.id);

  const tasks = result(await software.callTool({ name: 'project_tasks_list', arguments: { projectCode: 'MCP-001', status: '任务执行中' } }));
  assert.equal(tasks.total, 1);
  const links = result(await software.callTool({ name: 'project_spread_links_list', arguments: { projectCode: 'MCP-001' } }));
  assert.equal(links.links.length, 1);
  const standards = result(await software.callTool({ name: 'standards_list', arguments: { q: '电源' } }));
  assert.equal(standards.total, 1);
  const standard = result(await software.callTool({ name: 'standard_get', arguments: { code: 'HW-SCH', version: 'V1.0' } }));
  assert.equal(standard.clauses[0].clauseNo, '2.1');

  const reviewRecord = result(await software.callTool({
    name: 'record_create',
    arguments: {
      projectCode: 'MCP-001', section: 'software', type: 'review_note',
      content: '原理图评审通过，需补充测试证据。', tags: ['MCP', '评审'], taskId: '101',
      standardRefs: ['HW-SCH@V1.0:2.1'], confirmed: true
    }
  }));
  assert.equal(reviewRecord.type, 'review_note');
  assert.equal(reviewRecord.standard_ref_details[0].clauseNo, '2.1');
  const reviewRecords = result(await software.callTool({ name: 'project_records_list', arguments: { projectCode: 'MCP-001', type: 'review_note', tag: 'MCP' } }));
  assert.equal(reviewRecords.totalVisible, 1);

  const pendingDoc = result(await software.callTool({ name: 'conclusion_from_record', arguments: { recordId: reviewRecord.id, confirmed: true } }));
  assert.equal(pendingDoc.status, 'pending_review');
  const duplicateDoc = result(await software.callTool({ name: 'conclusion_from_record', arguments: { recordId: reviewRecord.id, confirmed: true } }));
  assert.equal(duplicateDoc.id, pendingDoc.id);
  assert.equal((await software.callTool({ name: 'conclusion_review', arguments: { id: pendingDoc.id, decision: 'approve', confirmed: true } })).isError, true);
  const manager = await connect('manager');
  const approvedDoc = result(await manager.callTool({ name: 'conclusion_review', arguments: { id: pendingDoc.id, decision: 'approve', note: '依据完整', confirmed: true } }));
  assert.equal(approvedDoc.status, 'archived');
  const archivedDocs = result(await software.callTool({ name: 'conclusion_docs_list', arguments: { scope: 'archived', projectCode: 'MCP-001' } }));
  assert.equal(archivedDocs.total, 1);
  const report = result(await manager.callTool({ name: 'report_generate', arguments: { projectCode: 'MCP-001', confirmed: true } }));
  const reportDoc = result(await manager.callTool({ name: 'conclusion_from_report', arguments: { reportId: report.id, confirmed: true } }));
  assert.equal(reportDoc.status, 'pending_review');

  await fetch(`${BASE}/api/admin/dimensions/snapshots/run`, { method: 'POST', headers: { 'X-Userid': 'admin', 'Content-Type': 'application/json' }, body: '{}' });
  const dimensionDefs = result(await software.callTool({ name: 'dimensions_get', arguments: {} }));
  assert.equal(dimensionDefs.dimensions.length, 7);
  const snapshots = result(await software.callTool({ name: 'dimension_snapshots_list', arguments: { projectCode: 'MCP-001', dimension: 'tag' } }));
  assert.ok(snapshots.items.some(item => item.dimension.tag === 'MCP'));
  assert.ok(snapshots.items.every(item => item.dimension.projectCode === 'MCP-001'));

  const denied = await software.callTool({ name: 'admin_users_list', arguments: {} });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /没有执行此操作的权限/);

  const admin = await connect('admin');
  const users = result(await admin.callTool({ name: 'admin_users_list', arguments: { keyword: '软件' } }));
  assert.equal(users.totalMatched, 1);
  assert.equal(users.users[0].id, 'software');

  const disabled = result(await admin.callTool({
    name: 'admin_feature_set',
    arguments: { key: 'record.product_feature.write', scope: 'user', targetKey: 'software', enabled: false, confirmed: true }
  }));
  assert.equal(disabled.ok, true);
  const blocked = await software.callTool({
    name: 'product_feature_create',
    arguments: { projectCode: 'MCP-001', section: 'software', content: '应被功能开关拦截', confirmed: true }
  });
  assert.equal(blocked.isError, true);
  assert.match(blocked.content[0].text, /功能未开放|权限/);

  const dashboard = result(await admin.callTool({ name: 'dashboard_get', arguments: {} }));
  assert.equal(dashboard.totals.records, 4);
  assert.equal(dashboard.totals.projects, 1);
  console.log('MCP 集成测试通过：31 个工具已注册；六类记录、任务、标准、结论文档审核、表格链接、维度快照与权限均符合预期。');
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  for (const { client, mcp } of connections) {
    await Promise.allSettled([client.close(), mcp.close()]);
  }
  if (appServer && !appServer.killed) {
    appServer.kill('SIGTERM');
    await new Promise(resolve => appServer.once('exit', resolve));
  }
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
