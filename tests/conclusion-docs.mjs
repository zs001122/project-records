// KB-45～47：结论文档三种来源、人工审核、驳回重送与入库检索。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 39900 + (process.pid % 80);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-conclusions-${process.pid}`;
const NODE_BINARY = process.env.NODE_BINARY || process.execPath;
let server, logs = '';
async function call(pathname, { user, method = 'GET', body } = {}) {
  const r = await fetch(`${BASE}${pathname}`, {
    method, headers: { 'Content-Type': 'application/json', ...(user ? { 'X-Userid': user } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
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
    for (const [id, name] of [['pm', '项目经理'], ['sw', '软件负责人'], ['hw', '硬件负责人'], ['pd', '产品经理'], ['outsider', '非项目成员']]) insert.run(id, id, name, t, t);
  } finally { seed.close(); }
}
try {
  fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.mkdirSync(DATA_DIR, { recursive: true });
  server = spawn(NODE_BINARY, ['--experimental-sqlite', 'server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_DIR, CASDOOR_SERVER_URL: '', CASDOOR_CLIENT_ID: '', CASDOOR_CLIENT_SECRET: '', ALLOW_MOCK_LOGIN: 'true', BOOTSTRAP_ADMINS: 'admin', AI_API_URL: '', PUBLIC_BASE_URL: BASE },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', chunk => { logs += chunk; }); server.stderr.on('data', chunk => { logs += chunk; });
  await waitReady(); seedUsers();
  assert.equal((await call('/api/projects', {
    user: 'admin', method: 'POST',
    body: { projectCode: 'PRJ-001', name: '结论文档测试项目', owners: { software: { id: 'sw', name: '软件负责人' }, manager: { id: 'pm', name: '项目经理' }, product: { id: 'pd', name: '产品经理' } } }
  })).status, 201);

  // 手工提交：默认待审核，不进入公共入库列表
  const manual = await call('/api/conclusion-docs', {
    user: 'sw', method: 'POST',
    body: { projectCode: 'PRJ-001', docType: 'project_retro', title: '联调复盘结论', section: 'software', tags: ['联调', '复盘'], content: '提前冻结接口版本可以减少联调返工。' }
  });
  assert.equal(manual.status, 201, JSON.stringify(manual.data));
  assert.equal(manual.data.status, 'pending_review');
  // 时间轴追加是独立能力，不能单独转化为结论文档审核权限。
  assert.equal((await call('/api/projects/PRJ-001/grants', {
    user: 'admin', method: 'PUT', body: { userId: 'hw', capabilities: ['timeline:append'] }
  })).status, 200);
  assert.equal((await call(`/api/conclusion-docs/${manual.data.id}/review`, { user: 'hw', method: 'PUT', body: { decision: 'approve' } })).status, 403);
  assert.equal((await call('/api/conclusion-docs?scope=archived', { user: 'sw' })).data.total, 0);
  assert.equal((await call('/api/conclusion-docs?scope=mine', { user: 'sw' })).data.total, 1);
  assert.equal((await call('/api/conclusion-docs?scope=review', { user: 'pm' })).data.total, 1);
  assert.equal((await call('/api/conclusion-docs?scope=review', { user: 'pm' })).data.reviewCount, 1);
  assert.equal((await call(`/api/conclusion-docs/${manual.data.id}/review`, { user: 'sw', method: 'PUT', body: { decision: 'approve' } })).status, 403);
  assert.equal((await call(`/api/conclusion-docs/${manual.data.id}/review`, { user: 'pm', method: 'PUT', body: { decision: 'reject' } })).status, 400);

  // 驳回后仅作者和审核角色可见；编辑后重新待审核
  const rejected = await call(`/api/conclusion-docs/${manual.data.id}/review`, { user: 'pm', method: 'PUT', body: { decision: 'reject', note: '请补充适用范围' } });
  assert.equal(rejected.data.status, 'rejected');
  assert.equal(rejected.data.review_note, '请补充适用范围');
  assert.equal((await call('/api/conclusion-docs?scope=archived', { user: 'sw' })).data.total, 0);
  const updated = await call(`/api/conclusion-docs/${manual.data.id}`, {
    user: 'sw', method: 'PUT', body: { title: '联调复盘结论（补充）', content: '提前冻结接口版本可以减少联调返工，适用于多团队联调项目。', docType: 'project_retro', section: 'software', tags: ['联调', '复盘'] }
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.status, 'pending_review');
  assert.equal(updated.data.review_note, '');
  const approved = await call(`/api/conclusion-docs/${manual.data.id}/review`, { user: 'pd', method: 'PUT', body: { decision: 'approve', note: '结论明确' } });
  assert.equal(approved.data.status, 'archived');
  assert.equal(approved.data.reviewer_name, '产品经理');
  assert.equal((await call(`/api/conclusion-docs/${manual.data.id}/review`, { user: 'pm', method: 'PUT', body: { decision: 'approve' } })).status, 409);
  assert.equal((await call(`/api/conclusion-docs/${manual.data.id}`, { user: 'sw', method: 'PUT', body: { title: '不可改' } })).status, 409);

  // 入库后跨项目只读检索；待审核文档不会泄露给非审核角色
  const archived = await call('/api/conclusion-docs?scope=archived&projectCode=PRJ-001&docType=project_retro&tag=复盘&q=冻结', { user: 'hw' });
  assert.equal(archived.status, 200);
  assert.equal(archived.data.total, 1);
  assert.equal(archived.data.docs[0].canEdit, false);
  assert.equal((await call(`/api/conclusion-docs/${manual.data.id}`, { user: 'hw' })).status, 200);
  assert.equal((await call('/api/conclusion-docs?scope=archived', { user: 'outsider' })).data.total, 0);
  assert.equal((await call(`/api/conclusion-docs/${manual.data.id}`, { user: 'outsider' })).status, 403);

  // 评审结论记录生成结论文档，保留来源回链
  const reviewRecord = await call('/api/records', {
    user: 'sw', method: 'POST',
    body: { projectCode: 'PRJ-001', section: 'software', type: 'review_note', content: '原理图评审通过，需补充电源保护测试证据。', tags: ['原理图', '评审'] }
  });
  assert.equal(reviewRecord.status, 201);
  const fromRecord = await call('/api/conclusion-docs/from-record', { user: 'sw', method: 'POST', body: { recordId: reviewRecord.data.id } });
  assert.equal(fromRecord.status, 201, JSON.stringify(fromRecord.data));
  assert.equal(fromRecord.data.doc_type, 'review_summary');
  assert.equal(fromRecord.data.source_type, 'record');
  assert.equal(fromRecord.data.source_id, String(reviewRecord.data.id));
  const duplicateRecord = await call('/api/conclusion-docs/from-record', { user: 'sw', method: 'POST', body: { recordId: reviewRecord.data.id } });
  assert.equal(duplicateRecord.data.id, fromRecord.data.id);
  assert.equal((await call('/api/conclusion-docs/from-record', { user: 'hw', method: 'POST', body: { recordId: reviewRecord.data.id } })).status, 403);

  // AI 报告生成结论文档；报告读取权限沿用原权限
  assert.equal((await call('/api/records', {
    user: 'sw', method: 'POST', body: { projectCode: 'PRJ-001', section: 'software', type: 'product_feature', content: '网关依赖第三方 CA 证书服务。' }
  })).status, 201);
  const report = await call('/api/reports/generate', { user: 'pm', method: 'POST', body: { projectCode: 'PRJ-001' } });
  assert.equal(report.status, 201, JSON.stringify(report.data));
  const fromReport = await call('/api/conclusion-docs/from-report', { user: 'pm', method: 'POST', body: { reportId: report.data.id } });
  assert.equal(fromReport.status, 201, JSON.stringify(fromReport.data));
  assert.equal(fromReport.data.doc_type, 'risk_report');
  assert.equal(fromReport.data.source_type, 'report');
  assert.equal(fromReport.data.source_id, String(report.data.id));
  const duplicateReport = await call('/api/conclusion-docs/from-report', { user: 'pm', method: 'POST', body: { reportId: report.data.id } });
  assert.equal(duplicateReport.data.id, fromReport.data.id);
  assert.equal((await call('/api/conclusion-docs/from-report', { user: 'sw', method: 'POST', body: { reportId: report.data.id } })).status, 403);

  // 非项目成员不能手工提交，审核留痕
  assert.equal((await call('/api/conclusion-docs', { user: 'outsider', method: 'POST', body: { projectCode: 'PRJ-001', title: '越权', content: '越权' } })).status, 403);

  // 作者被移出项目后，不能再查看或编辑该项目下的待审核文档
  assert.equal((await call('/api/projects', { user: 'admin', method: 'POST', body: { projectCode: 'PRJ-002', name: '权限回收项目', owners: { software: { id: 'sw', name: '软件负责人' } } } })).status, 201);
  const revokedDoc = await call('/api/conclusion-docs', { user: 'sw', method: 'POST', body: { projectCode: 'PRJ-002', title: '待审核文档', content: '成员移除后不可见' } });
  assert.equal(revokedDoc.status, 201);
  assert.equal((await call('/api/projects/PRJ-002', { user: 'admin', method: 'PUT', body: { name: '权限回收项目', owners: {} } })).status, 200);
  assert.equal((await call(`/api/conclusion-docs/${revokedDoc.data.id}`, { user: 'sw' })).status, 403);
  assert.equal((await call(`/api/conclusion-docs/${revokedDoc.data.id}`, { user: 'sw', method: 'PUT', body: { title: '越权修改' } })).status, 403);

  const check = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  const reviewAudits = check.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action IN ('conclusion.approve', 'conclusion.reject')").get().count;
  check.close();
  assert.ok(reviewAudits >= 2);
  console.log('结论文档测试通过：手工/报告/评审记录来源、审核驳回重送、权限、入库检索与审计');
} catch (error) {
  console.error(error); if (logs) console.error(logs.slice(-4000)); process.exitCode = 1;
} finally {
  if (server) server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
