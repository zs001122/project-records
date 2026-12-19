import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'records.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);

// One-time removal of the bundled demo projects, records and uploads.
const clearedDemoData = db.prepare("SELECT value FROM meta WHERE key = 'demo_data_cleared'").get();
if (!clearedDemoData) {
  db.exec('DROP TABLE IF EXISTS projects; DROP TABLE IF EXISTS records; DROP TABLE IF EXISTS reports;');
  for (const entry of fs.readdirSync(UPLOAD_DIR, { withFileTypes: true })) {
    fs.rmSync(path.join(UPLOAD_DIR, entry.name), { recursive: true, force: true });
  }
  db.prepare("INSERT INTO meta (key, value) VALUES ('demo_data_cleared', ?)").run(new Date().toISOString());
}

db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owners TEXT NOT NULL,
    source_system TEXT NOT NULL DEFAULT 'manual',
    source_updated_at TEXT,
    source_sync_run_id INTEGER
  );
  CREATE TABLE IF NOT EXISTS records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_code TEXT NOT NULL,
    section TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'product_feature',
    content TEXT NOT NULL,
    images TEXT NOT NULL DEFAULT '[]',
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_records_project ON records(project_code, type, created_at);
  CREATE INDEX IF NOT EXISTS idx_records_author ON records(author_id);
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_code TEXT NOT NULL,
    content TEXT NOT NULL,
    creator_id TEXT NOT NULL,
    creator_name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_reports_project ON reports(project_code, created_at);

  CREATE TABLE IF NOT EXISTS local_users (
    id TEXT PRIMARY KEY,
    casdoor_sub TEXT UNIQUE,
    account_name TEXT NOT NULL DEFAULT '',
    display_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_local_users_sub ON local_users(casdoor_sub);
  CREATE INDEX IF NOT EXISTS idx_local_users_account ON local_users(account_name);

  CREATE TABLE IF NOT EXISTS mcp_tokens (
    user_id TEXT PRIMARY KEY,
    token_hash TEXT UNIQUE NOT NULL,
    token_hint TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_used_at TEXT
  );

  CREATE TABLE IF NOT EXISTS roles (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    scope TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS user_roles (
    user_id TEXT NOT NULL,
    role_key TEXT NOT NULL,
    scope TEXT NOT NULL,
    project_code TEXT NOT NULL DEFAULT '',
    granted_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    expires_at TEXT,
    PRIMARY KEY (user_id, role_key, scope, project_code)
  );
  CREATE INDEX IF NOT EXISTS idx_user_roles_user ON user_roles(user_id, scope, project_code);
  CREATE TABLE IF NOT EXISTS role_permissions (
    role_key TEXT NOT NULL,
    capability TEXT NOT NULL,
    project_code TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (role_key, capability, project_code)
  );
  CREATE TABLE IF NOT EXISTS project_grants (
    project_code TEXT NOT NULL,
    user_id TEXT NOT NULL,
    capabilities TEXT NOT NULL DEFAULT '[]',
    granted_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    expires_at TEXT,
    PRIMARY KEY (project_code, user_id)
  );
  CREATE TABLE IF NOT EXISTS feature_flags (
    key TEXT NOT NULL,
    scope TEXT NOT NULL,
    target_key TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (key, scope, target_key)
  );
  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_logs(target_type, target_id, created_at);
  CREATE TABLE IF NOT EXISTS image_assets (
    token TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    uploader_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    record_id INTEGER,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_image_pending ON image_assets(status, expires_at);
  CREATE INDEX IF NOT EXISTS idx_image_record ON image_assets(record_id);
  -- 应用端/企业微信消息交接：原始消息先留痕，确认后再生成正式记录
  CREATE TABLE IF NOT EXISTS ingest_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL DEFAULT 'wecom_group',
    project_code TEXT,
    msgid TEXT NOT NULL UNIQUE,
    sender_id TEXT NOT NULL DEFAULT '',
    sender_name TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    media TEXT NOT NULL DEFAULT '[]',
    received_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    record_id INTEGER,
    handled_by TEXT,
    handled_at TEXT,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ingest_status ON ingest_messages(status, received_at);
  CREATE INDEX IF NOT EXISTS idx_ingest_project ON ingest_messages(project_code, status, received_at);
  -- 企业微信机器人会话到项目的治理映射，环境变量映射作为只读兼容来源
  CREATE TABLE IF NOT EXISTS wecom_bot_project_maps (
    key_type TEXT NOT NULL,
    key_value TEXT NOT NULL,
    project_code TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (key_type, key_value)
  );
  CREATE INDEX IF NOT EXISTS idx_wecom_bot_project_maps_project ON wecom_bot_project_maps(project_code);
  CREATE TABLE IF NOT EXISTS idempotency_keys (
    key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    resource_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (key, user_id, endpoint)
  );

  -- techexcel 任务只读镜像：主键为 (项目编码, techexcel 任务号)，见附录 A.2
  CREATE TABLE IF NOT EXISTS tasks (
    project_code TEXT NOT NULL,
    techexcel_bug_id TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT '',
    milestone TEXT NOT NULL DEFAULT '',
    milestone_stage TEXT NOT NULL DEFAULT '',
    business_unit TEXT NOT NULL DEFAULT '',
    assignee_ids TEXT NOT NULL DEFAULT '[]',
    assignee_names TEXT NOT NULL DEFAULT '[]',
    plan_start TEXT,
    plan_end TEXT,
    actual_end TEXT,
    est_hours REAL,
    spent_hours REAL,
    source_updated_at TEXT,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (project_code, techexcel_bug_id)
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_project_status ON tasks(project_code, status);
  CREATE INDEX IF NOT EXISTS idx_tasks_project_assignee ON tasks(project_code, assignee_ids);

  -- 每次导入留痕：文件哈希防重复导入，rules_version 记录当时使用的处理规则版本
  CREATE TABLE IF NOT EXISTS sync_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    input_file TEXT NOT NULL DEFAULT '',
    file_sha256 TEXT NOT NULL DEFAULT '',
    rules_version INTEGER NOT NULL DEFAULT 0,
    preprocess_version INTEGER NOT NULL DEFAULT 1,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    inserted INTEGER NOT NULL DEFAULT 0,
    updated INTEGER NOT NULL DEFAULT 0,
    project_inserted INTEGER NOT NULL DEFAULT 0,
    project_updated INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    unmatched_assignees TEXT NOT NULL DEFAULT '[]',
    errors TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'success',
    actor_id TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_sync_runs_source ON sync_runs(source, started_at);
  CREATE TABLE IF NOT EXISTS techexcel_preprocess_rows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sync_run_id INTEGER NOT NULL,
    row_number INTEGER NOT NULL,
    source_json TEXT NOT NULL,
    normalized_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'accepted',
    errors_json TEXT NOT NULL DEFAULT '[]',
    warnings_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    UNIQUE(sync_run_id, row_number)
  );
  CREATE INDEX IF NOT EXISTS idx_techexcel_preprocess_run ON techexcel_preprocess_rows(sync_run_id, row_number);

  -- 清洗与重构规则的可调整项：代码默认为基线，库内配置覆盖默认值
  CREATE TABLE IF NOT EXISTS techexcel_rules (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  -- 姓名到本地用户的手工映射；user_id 为空表示确认不映射
  CREATE TABLE IF NOT EXISTS name_aliases (
    source TEXT NOT NULL,
    raw_name TEXT NOT NULL,
    user_id TEXT,
    note TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (source, raw_name)
  );

  -- 留在表格里的滚动跟进信息：平台只登记链接与负责人，不迁入内容（KB-21）
  CREATE TABLE IF NOT EXISTS spread_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_code TEXT NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    owner_id TEXT,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_spread_links_project ON spread_links(project_code, created_at);

  -- 评审标准库（KB-40/41）：标准、版本、条款三层，历史版本条款不覆盖
  CREATE TABLE IF NOT EXISTS standards (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    current_version TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS standard_versions (
    standard_code TEXT NOT NULL,
    version TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (standard_code, version)
  );
  CREATE TABLE IF NOT EXISTS standard_clauses (
    standard_code TEXT NOT NULL,
    version TEXT NOT NULL,
    clause_no TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    sort_order REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (standard_code, version, clause_no)
  );
  CREATE INDEX IF NOT EXISTS idx_standard_clauses_search ON standard_clauses(standard_code, version, sort_order);

  -- 可入库的结论文档（KB-45～47）：审核通过才进入公共入库检索
  CREATE TABLE IF NOT EXISTS conclusion_docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_type TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'manual',
    source_id TEXT NOT NULL DEFAULT '',
    project_code TEXT NOT NULL,
    section TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    standard_refs TEXT NOT NULL DEFAULT '[]',
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending_review',
    reviewer_id TEXT,
    reviewer_name TEXT NOT NULL DEFAULT '',
    review_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    reviewed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_conclusion_docs_status ON conclusion_docs(status, doc_type, project_code, created_at);
  CREATE INDEX IF NOT EXISTS idx_conclusion_docs_author ON conclusion_docs(author_id, created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_conclusion_docs_source_author
    ON conclusion_docs(source_type, source_id, author_id)
    WHERE source_type <> 'manual' AND source_id <> '';

  -- 每日维度快照（KB-30/31）：dimension 为 JSON 键值，便于按任意维度扩展
  CREATE TABLE IF NOT EXISTS dimension_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_date TEXT NOT NULL,
    dimension TEXT NOT NULL,
    metric TEXT NOT NULL,
    value REAL NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(snapshot_date, dimension, metric)
  );
  CREATE INDEX IF NOT EXISTS idx_dimension_snapshots_date ON dimension_snapshots(snapshot_date, dimension);

  -- 开放接口令牌：只存哈希，项目范围为 ["*"] 才表示全部项目；空数组不授予任何项目
  CREATE TABLE IF NOT EXISTS open_api_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    token_hint TEXT NOT NULL,
    project_scopes TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_used_at TEXT,
    expires_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_open_api_tokens_status ON open_api_tokens(status, expires_at);
`);

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn('reports', 'model', "TEXT NOT NULL DEFAULT 'builtin-rules'");
ensureColumn('reports', 'prompt_version', "TEXT NOT NULL DEFAULT 'risk-v1'");
ensureColumn('reports', 'input_record_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('reports', 'input_project_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('reports', 'status', "TEXT NOT NULL DEFAULT 'success'");
ensureColumn('reports', 'error_message', "TEXT NOT NULL DEFAULT ''");
ensureColumn('local_users', 'title', "TEXT NOT NULL DEFAULT ''");
ensureColumn('local_users', 'department', "TEXT NOT NULL DEFAULT ''");
// techexcel 项目信息：编码即项目编码，原始全名与事业部单独保存，不覆盖平台自己维护的名称和负责人
ensureColumn('projects', 'techexcel_project_key', 'TEXT');
ensureColumn('projects', 'techexcel_name', 'TEXT');
ensureColumn('projects', 'business_unit', "TEXT NOT NULL DEFAULT ''");
ensureColumn('projects', 'archived', 'INTEGER NOT NULL DEFAULT 0');
// 项目主数据来源与最近一次源端更新时间。手工创建项目默认为 manual，techexcel 导入写入 techexcel。
ensureColumn('projects', 'source_system', "TEXT NOT NULL DEFAULT 'manual'");
ensureColumn('projects', 'source_updated_at', 'TEXT');
ensureColumn('projects', 'source_sync_run_id', 'INTEGER');
// 导入留痕中单独记录项目变化，避免只看任务数量时误判项目绑定结果。
ensureColumn('sync_runs', 'project_inserted', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('sync_runs', 'project_updated', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('sync_runs', 'preprocess_version', 'INTEGER NOT NULL DEFAULT 1');
// 记录可关联一个 techexcel 任务（KB-14）
ensureColumn('records', 'task_id', 'INTEGER');
// 记录类型扩展（KB-20）：来源、标签；standard_refs 为阶段 1 标准库引用预留
ensureColumn('records', 'source', "TEXT NOT NULL DEFAULT 'web'");
ensureColumn('records', 'source_ref', 'TEXT');
ensureColumn('records', 'tags', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('records', 'standard_refs', "TEXT NOT NULL DEFAULT '[]'");
// 企微机器人会话维度，支持群聊/机器人映射项目并保留原始上下文
ensureColumn('ingest_messages', 'chat_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('ingest_messages', 'chat_type', "TEXT NOT NULL DEFAULT ''");
ensureColumn('ingest_messages', 'aibot_id', "TEXT NOT NULL DEFAULT ''");

export const SECTIONS = [
  { key: 'software', label: '软件' },
  { key: 'hardware', label: '硬件' },
  { key: 'structure', label: '结构' },
  { key: 'id', label: 'ID' },
  { key: 'manager', label: '项目经理' },
  { key: 'product', label: '产品经理' }
];
export const SECTION_KEYS = SECTIONS.map(s => s.key);
export const MANAGER_KEYS = ['manager', 'product'];

const ROLE_SEED = [
  ['sys_admin', '平台管理员', 'system', '项目、角色与功能管理', ['admin:project', 'admin:feature', 'timeline:all', 'report:view']],
  ['feature_admin', '功能管理员', 'system', '功能开关管理', ['admin:feature']],
  ['software', '软件负责人', 'project', '软件板块', ['section:software']],
  ['hardware', '硬件负责人', 'project', '硬件板块', ['section:hardware']],
  ['structure', '结构负责人', 'project', '结构板块', ['section:structure']],
  ['id', 'ID 负责人', 'project', 'ID 板块', ['section:id']],
  ['manager', '项目经理', 'project', '项目时间轴与报告', ['timeline:all', 'timeline:append', 'report:view', 'report:generate']],
  ['product', '产品经理', 'project', '项目时间轴与报告', ['timeline:all', 'timeline:append', 'report:view', 'report:generate']]
];
for (const [key, name, scope, description, capabilities] of ROLE_SEED) {
  db.prepare('INSERT OR IGNORE INTO roles(key, name, scope, description) VALUES (?, ?, ?, ?)').run(key, name, scope, description);
  for (const capability of capabilities) {
    db.prepare('INSERT OR IGNORE INTO role_permissions(role_key, capability, project_code) VALUES (?, ?, ?)').run(key, capability, '');
  }
}

const PROJECT_CODE_RE = /^[A-Za-z0-9._-]{1,64}$/;

export function normalizeOwners(owners) {
  if (!owners || typeof owners !== 'object' || Array.isArray(owners)) {
    throw new Error('负责人格式不正确');
  }
  const result = {};
  for (const [key, owner] of Object.entries(owners)) {
    if (!SECTION_KEYS.includes(key)) throw new Error(`未知的角色：${key}`);
    if (!owner || typeof owner.id !== 'string' || !owner.id.trim()) continue;
    const id = owner.id.trim();
    const localUser = db.prepare('SELECT id, display_name FROM local_users WHERE id = ? AND status = ?').get(id, 'active');
    if (!localUser) throw new Error(`未知的平台用户：${id}`);
    result[key] = { id, name: localUser.display_name };
  }
  return result;
}

export function validateProjectInput({ code, name }) {
  if (typeof code !== 'string' || !PROJECT_CODE_RE.test(code.trim())) {
    throw new Error('项目编号只能包含字母、数字、点、横线、下划线，长度 1-64');
  }
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
    throw new Error('项目名称不能为空，且不超过 100 个字符');
  }
  return { code: code.trim(), name: name.trim() };
}

export function getProjects() {
  return db.prepare(`SELECT code, name, owners, techexcel_project_key, techexcel_name, business_unit, archived,
      source_system, source_updated_at, source_sync_run_id
    FROM projects ORDER BY code`).all()
    .map(p => ({ ...p, owners: JSON.parse(p.owners) }));
}

export function getProject(code) {
  const row = db.prepare(`SELECT code, name, owners, techexcel_project_key, techexcel_name, business_unit, archived,
      source_system, source_updated_at, source_sync_run_id
    FROM projects WHERE code = ?`).get(code);
  return row ? { ...row, owners: JSON.parse(row.owners) } : null;
}

// 项目负责人绑定状态供管理端和后续同步流程复用。源文件当前没有六类负责人字段，
// 因此导入项目会保持 incomplete，而不会猜测负责人；禁用或不存在的本地用户标为 stale。
export function ownerBindingState(owners = {}) {
  const missingRoles = [];
  const staleRoles = [];
  for (const section of SECTIONS) {
    const owner = owners?.[section.key];
    if (!owner || typeof owner.id !== 'string' || !owner.id.trim()) {
      missingRoles.push(section.key);
      continue;
    }
    const localUser = db.prepare('SELECT status FROM local_users WHERE id = ?').get(owner.id.trim());
    if (!localUser || localUser.status !== 'active') staleRoles.push(section.key);
  }
  return {
    status: missingRoles.length ? 'incomplete' : (staleRoles.length ? 'stale' : 'complete'),
    missingRoles,
    staleRoles,
    boundCount: SECTIONS.length - missingRoles.length,
    total: SECTIONS.length
  };
}

export function createProject({ code, name, owners }) {
  const valid = validateProjectInput({ code, name });
  const normalized = normalizeOwners(owners);
  if (getProject(valid.code)) throw new Error(`项目编号已存在：${valid.code}`);
  db.prepare('INSERT INTO projects (code, name, owners) VALUES (?, ?, ?)').run(valid.code, valid.name, JSON.stringify(normalized));
  return getProject(valid.code);
}

export function updateProject(code, { name, owners }) {
  const existing = getProject(code);
  if (!existing) throw new Error('项目不存在');
  const validName = (typeof name === 'string' && name.trim() && name.trim().length <= 100)
    ? name.trim()
    : (() => { throw new Error('项目名称不能为空，且不超过 100 个字符'); })();
  const normalized = normalizeOwners(owners);
  db.prepare('UPDATE projects SET name = ?, owners = ? WHERE code = ?').run(validName, JSON.stringify(normalized), code);
  return getProject(code);
}

export const now = () => new Date().toISOString();
