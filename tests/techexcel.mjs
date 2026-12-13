// techexcel 导入测试（KB-61）：自包含启动隔离服务与临时数据库，夹具取自真实导出文件的抽样结构。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { preprocessRows } from '../server/techexcel/preprocess.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 39500 + (process.pid % 400);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = `/tmp/project-records-techexcel-${process.pid}`;
const NODE_BINARY = process.env.NODE_BINARY || process.execPath;

// 预处理层允许未来业务字段通过配置映射，不要求立刻修改源数据契约。
const preflight = preprocessRows([
  { rowNumber: 2, raw: { 编码: ' p-001 ', 标题: ' 新字段标题 ', 项目代码ID: 'OLD' } }
], {
  preprocess: {
    fieldMap: { 项目代码ID: '编码', 任务标题: '标题', ownerRole: '负责人角色' },
    requiredFields: ['ownerRole'],
    warnIfMissing: ['对应事业部']
  }
});
assert.equal(preflight.rows[0]['项目代码ID'], 'p-001');
assert.equal(preflight.rows[0]['任务标题'], '新字段标题');
assert.equal(preflight.rows[0].ownerRole, '');
assert.equal(preflight.stats.warnings, 1);

const HEADER = [
  '项目代码ID', '项目代码名称', 'BugID', '任务标题', '任务分类', '任务状态', '任务负责人', '任务创建人',
  'BugCurrentOA', 'oldCurrentOA', '岗位', '部门', '组别', '对应事业部', '优先级', '所属里程碑', '里程碑阶段',
  '计划开始时间', '计划完成时间', '实际完成时间', '预计工时(h)', '总花费工时(h)', '最早操作工时时间',
  '最晚操作工时时间', '系统标识', '明细行数'
];

const row = (overrides = {}) => {
  const base = {
    项目代码ID: '1A2601',
    项目代码名称: '1A2601-IoT平台功能迭代-自研维护-黄强-未立项',
    BugID: '83174',
    任务标题: 'iot数据中心需求设计',
    任务分类: '1、项目任务',
    任务状态: '任务完成',
    任务负责人: '黄强',
    任务创建人: '黄强',
    BugCurrentOA: '18000145',
    oldCurrentOA: '041124',
    岗位: '云平台组副经理',
    部门: '云平台',
    组别: '云平台开发部',
    对应事业部: '云产品线',
    优先级: '2',
    所属里程碑: '',
    里程碑阶段: '',
    计划开始时间: '2026-01-24',
    计划完成时间: '2026-03-13',
    实际完成时间: '2026-03-13',
    '预计工时(h)': '80.00',
    '总花费工时(h)': '77.00',
    最早操作工时时间: '2026-01-24 00:00:00',
    最晚操作工时时间: '2026-03-12 00:00:00',
    系统标识: '新系统',
    明细行数: '1'
  };
  const merged = { ...base, ...overrides };
  return HEADER.map(key => merged[key] ?? '');
};

const quote = value => {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const toCsv = rows => [HEADER, ...rows].map(cells => cells.map(quote).join(',')).join('\r\n');

const fixture = toCsv([
  row(),
  // 未完成、超出时间窗口也要导入；标题含逗号和换行；分类带序号前缀
  row({
    BugID: '83175',
    任务标题: '第一行：接口联调\n第二行：含逗号, 和换行',
    任务分类: '6、部门任务-其他',
    任务状态: '新任务',
    任务负责人: '吴家活',
    实际完成时间: '',
    '总花费工时(h)': '16.50',
    最晚操作工时时间: '2024-06-01 00:00:00'
  }),
  // 带后缀编码保留原样，只统一大写；离职姓名只保留快照
  row({
    项目代码ID: '1k2235(a)',
    项目代码名称: '1K2235(a)-多功能网关-自研新品-向林波-孙玉静',
    BugID: '50001',
    任务标题: '带后缀编码任务',
    任务负责人: '伍建猷（离职）',
    最晚操作工时时间: '2026-02-01 00:00:00'
  }),
  // 部门桶：默认不创建项目
  row({
    项目代码ID: '硬件共享平台',
    项目代码名称: '硬件共享平台-结构',
    BugID: '60001',
    任务标题: '部门桶任务',
    任务分类: '6、部门任务-其他',
    最晚操作工时时间: '2026-02-01 00:00:00'
  }),
  // 同一编码多个名称：取最晚操作时间最新的名称
  row({
    项目代码ID: 'GE2030',
    项目代码名称: 'GE2030-屏键塑胶款-自研新品-郑雄明-周婷婷',
    BugID: '70001',
    任务标题: '屏键塑胶款',
    最晚操作工时时间: '2025-05-01 00:00:00'
  }),
  row({
    项目代码ID: 'GE2030',
    项目代码名称: 'GE2030-屏键语音款-自研新品-郑雄明-周婷婷',
    BugID: '70002',
    任务标题: '屏键语音款',
    最晚操作工时时间: '2026-05-01 00:00:00'
  }),
  // 2024 年已完成：按导入窗口裁掉
  row({ BugID: '80001', 任务标题: '历史已完成任务', 最晚操作工时时间: '2024-03-01 00:00:00' }),
  // 非法日期：保留任务但日期为空，并计入 cleanStats.badDate
  row({ BugID: '80002', 任务标题: '非法日期任务', 计划开始时间: '2026-13-45', 实际完成时间: '' }),
  // 空标题：整行跳过并计数
  row({ BugID: '80003', 任务标题: '   ' })
]);

let server;
let logs = '';
let csvBuffer = Buffer.from(fixture, 'utf8');

async function call(pathname, { user, method = 'GET', body, headers = {}, raw = false } = {}) {
  const r = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      ...(raw ? { 'Content-Type': 'application/octet-stream' } : { 'Content-Type': 'application/json' }),
      ...(user ? { 'X-Userid': user } : {}),
      ...headers
    },
    ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) })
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

function seedLocalUsers(users) {
  const seed = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  try {
    const insert = seed.prepare(`INSERT OR IGNORE INTO local_users
      (id, casdoor_sub, account_name, display_name, status, created_at, updated_at)
      VALUES (?, NULL, ?, ?, 'active', ?, ?)`);
    const t = new Date().toISOString();
    for (const [id, name] of users) insert.run(id, id, name, t, t);
  } finally {
    seed.close();
  }
}

const importFile = (user, { force = false, buffer = csvBuffer, fileName = 'fixture.csv' } = {}) =>
  call(`/api/admin/techexcel/import?fileName=${encodeURIComponent(fileName)}${force ? '&force=true' : ''}`, {
    user, method: 'POST', body: buffer, raw: true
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
  seedLocalUsers([['u1', '黄强'], ['u2', '李娜'], ['outsider', '外部人员']]);

  // 非管理员不能导入
  assert.equal((await importFile('outsider')).status, 403);

  // 列缺失：整批拒绝
  const broken = Buffer.from('项目代码ID,BugID\n1A2601,1\n', 'utf8');
  const rejected = await importFile('admin', { buffer: broken, fileName: 'broken.csv' });
  assert.equal(rejected.status, 400);
  assert.match(rejected.data.error, /缺少必需列/);

  // 首次导入
  const first = await importFile('admin');
  assert.equal(first.status, 200);
  assert.equal(first.data.duplicated, false);
  assert.ok(first.data.runId > 0);
  assert.equal(first.data.cleanStats.emptyTitle, 1);
  assert.equal(first.data.cleanStats.badDate, 1);
  assert.equal(first.data.projectInserted, 3);
  assert.equal(first.data.projectUpdated, 0);
  assert.equal(first.data.preprocessVersion, 1);
  assert.ok(first.data.preprocessStats.accepted > 0);
  assert.ok(first.data.sourceColumns.includes('项目代码ID'));
  const preprocessPage = await call(`/api/admin/techexcel/runs/${first.data.runId}/preprocess`, { user: 'admin' });
  assert.equal(preprocessPage.status, 200);
  assert.ok(preprocessPage.data.total > 0);
  assert.equal(preprocessPage.data.rows[0].status, 'accepted');
  assert.ok(preprocessPage.data.rows[0].source['项目代码ID']);
  assert.equal((await call(`/api/admin/techexcel/runs/${first.data.runId}/preprocess`, { user: 'outsider' })).status, 403);
  const firstRunDb = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
  try {
    const importedProject = firstRunDb.prepare(`SELECT source_system, source_updated_at, source_sync_run_id, owners
      FROM projects WHERE code = ?`).get('1A2601');
    assert.equal(importedProject.source_system, 'techexcel');
    assert.equal(importedProject.source_updated_at, '2026-03-12T00:00:00');
    assert.equal(importedProject.source_sync_run_id, first.data.runId);
    assert.deepEqual(JSON.parse(importedProject.owners), {});
  } finally {
    firstRunDb.close();
  }
  const skippedReasons = first.data.skipped.reduce((acc, item) => {
    acc[item.reason] = (acc[item.reason] || 0) + 1;
    return acc;
  }, {});
  assert.equal(skippedReasons.department_bucket, 1);
  assert.equal(skippedReasons.out_of_window, 1);

  // 任务与项目落地
  const tasks = await call('/api/projects/1A2601/tasks', { user: 'admin' });
  assert.equal(tasks.status, 200);
  assert.equal(tasks.data.total, 3);
  const dataCenter = tasks.data.tasks.find(task => task.techexcel_bug_id === '83174');
  assert.equal(dataCenter.category, '项目任务');
  assert.deepEqual(dataCenter.assignee_ids, ['u1']);
  assert.equal(dataCenter.est_hours, 80);
  assert.equal(dataCenter.plan_start, '2026-01-24');
  const multiline = tasks.data.tasks.find(task => task.techexcel_bug_id === '83175');
  assert.ok(multiline.title.includes('\n第二行：含逗号, 和换行'));
  assert.equal(multiline.status, '新任务');

  // 筛选：状态、负责人、关键词
  assert.equal((await call('/api/projects/1A2601/tasks?status=新任务', { user: 'admin' })).data.total, 1);
  assert.equal((await call('/api/projects/1A2601/tasks?assignee=u1', { user: 'admin' })).data.total, 2);
  assert.equal((await call('/api/projects/1A2601/tasks?q=数据中心', { user: 'admin' })).data.total, 1);

  // 带后缀编码保留后缀并统一大写；部门桶不建项目；同一编码取最新名称
  const suffixed = await call('/api/projects/1K2235(A)/tasks', { user: 'admin' });
  assert.equal(suffixed.status, 200);
  assert.equal(suffixed.data.total, 1);
  assert.equal((await call('/api/projects/硬件共享平台/tasks', { user: 'admin' })).status, 404);
  const ge2030 = await call('/api/context', { user: 'admin' });
  assert.equal(ge2030.data.projects.find(project => project.code === 'GE2030').techexcelName, 'GE2030-屏键语音款-自研新品-郑雄明-周婷婷');

  // 重复导入：文件哈希相同，不重复写入
  const again = await importFile('admin');
  assert.equal(again.data.duplicated, true);
  assert.equal((await call('/api/projects/1A2601/tasks', { user: 'admin' })).data.total, 3);

  // 规则调整：版本递增；强制重放记录当时版本
  const beforeRules = await call('/api/admin/techexcel/rules', { user: 'admin' });
  assert.equal(beforeRules.status, 200);
  assert.equal(beforeRules.data.version, 1);
  const ruleUpdate = await call('/api/admin/techexcel/rules', {
    user: 'admin', method: 'PUT', body: { rules: { window: { from: '2024-01-01' } } }
  });
  assert.equal(ruleUpdate.status, 200);
  assert.equal(ruleUpdate.data.version, 2);
  const replayed = await importFile('admin', { force: true });
  assert.equal(replayed.data.duplicated, false);
  assert.equal(replayed.data.rulesVersion, 2);
  assert.equal(replayed.data.projectInserted, 0);
  assert.equal(replayed.data.projectUpdated, 3);
  assert.equal((await call('/api/projects/1A2601/tasks', { user: 'admin' })).data.total, 4);
  const runs = await call('/api/admin/techexcel/runs', { user: 'admin' });
  assert.equal(runs.data.runs[0].rules_version, 2);
  assert.equal(runs.data.runs[0].preprocess_version, 1);
  assert.ok(runs.data.runs.length >= 2);

  // 未匹配与离职姓名进 name_aliases，管理员指定映射后回填任务
  const aliasList = await call('/api/admin/techexcel/aliases', { user: 'admin' });
  const resigned = aliasList.data.aliases.find(alias => alias.raw_name === '伍建猷（离职）');
  assert.ok(resigned);
  assert.equal(resigned.user_id, null);
  assert.ok(aliasList.data.aliases.find(alias => alias.raw_name === '吴家活'));
  const mapped = await call(`/api/admin/techexcel/aliases/${encodeURIComponent('吴家活')}`, {
    user: 'admin', method: 'PUT', body: { userId: 'u2' }
  });
  assert.equal(mapped.status, 200);
  assert.ok(mapped.data.updatedTasks >= 1);
  const byAlias = await call('/api/projects/1A2601/tasks?assignee=u2', { user: 'admin' });
  assert.equal(byAlias.data.total, 1);

  // 记录关联任务：只能关联本项目任务，返回任务标题
  const grantProject = await call('/api/projects/1A2601', {
    user: 'admin', method: 'PUT',
    body: { name: 'IoT 平台功能迭代', owners: { software: { id: 'u1', name: '黄强' } } }
  });
  assert.equal(grantProject.status, 200);
  const withTask = await call('/api/records', {
    user: 'u1', method: 'POST',
    body: { projectCode: '1A2601', section: 'software', content: '关联任务的问题记录', taskId: '83174' }
  });
  assert.equal(withTask.status, 201);
  assert.equal(String(withTask.data.task_id), '83174');
  assert.equal(withTask.data.task_title, 'iot数据中心需求设计');
  const listWithTask = await call('/api/projects/1A2601/records', { user: 'u1' });
  assert.equal(listWithTask.data.records[0].task_title, 'iot数据中心需求设计');
  assert.equal((await call('/api/records', {
    user: 'u1', method: 'POST', body: { projectCode: '1A2601', section: 'software', content: '错误任务', taskId: '999999' }
  })).status, 400);
  assert.equal((await call('/api/records', {
    user: 'u1', method: 'POST', body: { projectCode: '1A2601', section: 'software', content: '跨项目任务', taskId: '70001' }
  })).status, 400);

  // 关闭任务查看功能后接口拒绝
  await call('/api/admin/features/task.read', { user: 'admin', method: 'PUT', body: { scope: 'global', enabled: false } });
  const closed = await call('/api/projects/1A2601/tasks', { user: 'admin' });
  assert.equal(closed.status, 403);
  assert.equal(closed.data.error, '功能未开放');

  console.log('techexcel 导入测试通过：列校验/清洗/部门桶/后缀编码/窗口裁剪/哈希去重/规则版本/姓名别名/任务关联/功能开关');
} catch (error) {
  console.error(logs.slice(-6000));
  throw error;
} finally {
  if (server && !server.killed) server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
