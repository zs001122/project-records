// KB-40～43、KB-62：标准、条款、版本、批量导入与记录引用。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 39810 + (process.pid % 80);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-standards-${process.pid}`;
const NODE_BINARY = process.env.NODE_BINARY || process.execPath;
let server;
let logs = '';

async function call(pathname, { user, method = 'GET', body } = {}) {
  const r = await fetch(`${BASE}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user ? { 'X-Userid': user } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}
async function waitReady() {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`${BASE}/api/auth/config`); if (r.ok) return; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`测试服务启动超时\n${logs}`);
}
function seedUsers() {
  const seed = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  try {
    const t = new Date().toISOString();
    const insert = seed.prepare(`INSERT OR IGNORE INTO local_users
      (id, casdoor_sub, account_name, display_name, status, created_at, updated_at)
      VALUES (?, NULL, ?, ?, 'active', ?, ?)`);
    for (const [id, name] of [['pm', '项目经理'], ['sw', '软件负责人'], ['hw', '硬件负责人']]) insert.run(id, id, name, t, t);
  } finally { seed.close(); }
}

try {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  server = spawn(NODE_BINARY, ['--experimental-sqlite', 'server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_DIR, CASDOOR_SERVER_URL: '', CASDOOR_CLIENT_ID: '', CASDOOR_CLIENT_SECRET: '', ALLOW_MOCK_LOGIN: 'true', BOOTSTRAP_ADMINS: 'admin', AI_API_URL: '', PUBLIC_BASE_URL: BASE },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', chunk => { logs += chunk; });
  server.stderr.on('data', chunk => { logs += chunk; });
  await waitReady(); seedUsers();
  assert.equal((await call('/api/projects', {
    user: 'admin', method: 'POST',
    body: { projectCode: 'PRJ-001', name: '标准测试项目', owners: { software: { id: 'sw', name: '软件负责人' }, manager: { id: 'pm', name: '项目经理' } } }
  })).status, 201);

  const initial = {
    code: 'hw-sch', name: '硬件原理图设计规范', category: '硬件', description: '硬件评审条款', version: 'V1.0',
    clauses: [
      { clauseNo: '2.1', title: '电源入口保护', content: '电源入口应设置过流与反接保护。', sortOrder: 10 },
      { clauseNo: '2.2', title: '去耦电容', content: '每颗芯片电源引脚附近应设置去耦电容。', sortOrder: 20 }
    ]
  };
  assert.equal((await call('/api/admin/standards', { user: 'sw', method: 'POST', body: initial })).status, 403);
  const created = await call('/api/admin/standards', { user: 'admin', method: 'POST', body: initial });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.code, 'HW-SCH');
  assert.equal(created.data.currentVersion, 'V1.0');
  assert.equal(created.data.clauses.length, 2);
  const governance = await call('/api/admin/standards/governance', { user: 'admin' });
  assert.equal(governance.status, 200, JSON.stringify(governance.data));
  assert.equal(governance.data.totals.standards, 1);
  assert.equal(governance.data.totals.active, 1);
  assert.equal(governance.data.standards[0].clauseCount, 2);
  assert.equal((await call('/api/admin/standards', { user: 'admin', method: 'POST', body: initial })).status, 409);

  // 单条新增与编辑，编号在同版本内唯一
  assert.equal((await call('/api/admin/standards/HW-SCH/versions/V1.0/clauses/2.3', {
    user: 'admin', method: 'PUT', body: { title: '测试点', content: '关键信号应预留测试点。', sortOrder: 30 }
  })).status, 200);
  const edited = await call('/api/admin/standards/HW-SCH/versions/V1.0/clauses/2.1', {
    user: 'admin', method: 'PUT', body: { content: '电源入口必须设置过流、反接和浪涌保护。' }
  });
  assert.equal(edited.status, 200);
  assert.match(edited.data.content, /浪涌/);

  // 成员可浏览检索；记录引用精确到版本
  const list = await call('/api/standards?q=浪涌', { user: 'hw' });
  assert.equal(list.status, 200);
  assert.equal(list.data.total, 1);
  const ref = 'HW-SCH@V1.0:2.1';
  const record = await call('/api/records', {
    user: 'sw', method: 'POST',
    body: { projectCode: 'PRJ-001', section: 'software', type: 'review_note', content: '电源评审结论', standardRefs: [ref] }
  });
  assert.equal(record.status, 201, JSON.stringify(record.data));
  assert.deepEqual(record.data.standard_refs, [ref]);
  assert.equal(record.data.standard_ref_details[0].standardName, '硬件原理图设计规范');
  assert.match(record.data.standard_ref_details[0].content, /浪涌/);
  assert.equal((await call('/api/records', {
    user: 'sw', method: 'POST',
    body: { projectCode: 'PRJ-001', section: 'software', content: '错误引用', standardRefs: ['HW-SCH@V1.0:9.9'] }
  })).status, 400);

  // 新版本不覆盖旧条款；当前版本可切换；旧引用仍可回查
  const v2 = await call('/api/admin/standards/HW-SCH/versions', {
    user: 'admin', method: 'POST',
    body: { version: 'V2.0', note: '新增 EMC 条款', makeCurrent: true, clauses: [{ clauseNo: '2.1', title: '电源入口保护', content: 'V2 条款内容', sortOrder: 10 }, { clauseNo: '3.1', title: 'EMC', content: '应进行辐射发射评估。', sortOrder: 20 }] }
  });
  assert.equal(v2.status, 201, JSON.stringify(v2.data));
  assert.equal(v2.data.currentVersion, 'V2.0');
  const oldVersion = await call('/api/standards/HW-SCH?version=V1.0', { user: 'sw' });
  assert.equal(oldVersion.data.clauses.length, 3);
  assert.match(oldVersion.data.clauses.find(item => item.clauseNo === '2.1').content, /浪涌/);
  assert.equal((await call('/api/admin/standards/HW-SCH/versions', {
    user: 'admin', method: 'POST', body: { version: 'V2.0', clauses: [{ clauseNo: '1', content: '重复版本' }] }
  })).status, 409);
  assert.equal((await call('/api/admin/standards/HW-SCH', {
    user: 'admin', method: 'PUT', body: { currentVersion: 'V1.0' }
  })).data.currentVersion, 'V1.0');
  const recordAfter = await call(`/api/records/${record.data.id}`, { user: 'pm' });
  // 单条 GET 不存在时返回 404；通过列表验证历史引用仍保留详情
  const records = await call('/api/projects/PRJ-001/records?type=review_note', { user: 'pm' });
  assert.equal(records.data.records[0].standard_ref_details[0].content, '电源入口必须设置过流、反接和浪涌保护。');

  // Markdown 导入创建标准；CSV（Excel 另存）导入新增版本
  const md = await call('/api/admin/standards/import', {
    user: 'admin', method: 'POST',
    body: { code: 'SW-API', name: '软件接口设计规范', category: '软件', version: 'V1.0', format: 'markdown', content: '## 1.1 接口鉴权\n所有写接口必须鉴权。\n\n## 1.2 错误码\n错误返回统一结构。' }
  });
  assert.equal(md.status, 201, JSON.stringify(md.data));
  assert.equal(md.data.clauses.length, 2);
  const csv = await call('/api/admin/standards/import', {
    user: 'admin', method: 'POST',
    body: { code: 'SW-API', version: 'V1.1', format: 'csv', makeCurrent: true, content: '条款编号,条款标题,条款内容,排序\n1.1,接口鉴权,"所有写接口必须鉴权,并写审计",10\n1.3,幂等,创建接口应支持幂等键,20' }
  });
  assert.equal(csv.status, 201, JSON.stringify(csv.data));
  assert.equal(csv.data.currentVersion, 'V1.1');
  assert.equal(csv.data.clauses.length, 2);
  assert.equal(csv.data.clauses[0].content, '所有写接口必须鉴权,并写审计');
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
    { 条款编号: '2.1', 条款标题: '结构强度', 条款内容: '外壳应满足跌落测试要求。', 排序: 10 },
    { 条款编号: '2.2', 条款标题: '防水', 条款内容: '接口位置应评估防水等级。', 排序: 20 }
  ]), '条款');
  const xlsx = await call('/api/admin/standards/import', {
    user: 'admin', method: 'POST',
    body: { code: 'MECH-STD', name: '结构设计规范', version: 'V1.0', format: 'xlsx', content: XLSX.write(workbook, { type: 'base64', bookType: 'xlsx' }) }
  });
  assert.equal(xlsx.status, 201, JSON.stringify(xlsx.data));
  assert.equal(xlsx.data.clauses.length, 2);
  assert.equal(xlsx.data.clauses[0].clauseNo, '2.1');

  // 停用后不能产生新引用，历史记录仍可查看
  assert.equal((await call('/api/admin/standards/HW-SCH', { user: 'admin', method: 'PUT', body: { status: 'disabled' } })).status, 200);
  assert.equal((await call('/api/records', {
    user: 'sw', method: 'POST',
    body: { projectCode: 'PRJ-001', section: 'software', content: '停用标准引用', standardRefs: [ref] }
  })).status, 400);
  const editExistingRef = await call(`/api/records/${record.data.id}`, {
    user: 'sw', method: 'PUT',
    body: { content: '仅修改文字，保留历史条款引用', images: [], standardRefs: [ref] }
  });
  assert.equal(editExistingRef.status, 200, JSON.stringify(editExistingRef.data));
  assert.deepEqual(editExistingRef.data.standard_refs, [ref]);
  assert.equal((await call(`/api/records/${record.data.id}`, {
    user: 'sw', method: 'PUT',
    body: { content: '新增停用标准引用', images: [], standardRefs: [ref, 'HW-SCH@V1.0:2.2'] }
  })).status, 400);
  assert.equal((await call('/api/standards?status=active', { user: 'sw' })).data.standards.some(item => item.code === 'HW-SCH'), false);

  const check = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  const audits = check.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE target_type = 'standard'").get().count;
  check.close();
  assert.ok(audits >= 8);
  console.log('标准库测试通过：标准/条款维护、版本保留与切换、Markdown/CSV/XLSX 导入、记录引用、停用与权限');
} catch (error) {
  console.error(error);
  if (logs) console.error(logs.slice(-4000));
  process.exitCode = 1;
} finally {
  if (server) server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
