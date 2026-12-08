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
    owners TEXT NOT NULL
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
  CREATE TABLE IF NOT EXISTS idempotency_keys (
    key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    resource_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (key, user_id, endpoint)
  );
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
  return db.prepare('SELECT code, name, owners FROM projects ORDER BY code').all()
    .map(p => ({ ...p, owners: JSON.parse(p.owners) }));
}

export function getProject(code) {
  const row = db.prepare('SELECT code, name, owners FROM projects WHERE code = ?').get(code);
  return row ? { ...row, owners: JSON.parse(row.owners) } : null;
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
