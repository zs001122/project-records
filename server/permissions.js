import { db, SECTION_KEYS, now } from './db.js';

export const SYSTEM_CAPABILITIES = ['admin:project', 'admin:feature', 'timeline:all', 'timeline:append', 'report:view', 'report:generate'];
export const PROJECT_CAPABILITIES = [
  ...SECTION_KEYS.map(key => `section:${key}`),
  'timeline:all',
  'timeline:append',
  'report:view',
  'report:generate'
];
export const ALLOWED_CAPABILITIES = [...new Set([...SYSTEM_CAPABILITIES, ...PROJECT_CAPABILITIES])];

const active = row => !row.expires_at || row.expires_at > now();
const rolePermissionRows = () => db.prepare('SELECT role_key, capability, project_code FROM role_permissions').all();

function capabilitiesForRoles(roleKeys, projectCode = '') {
  const wanted = new Set(roleKeys);
  const capabilities = new Set();
  for (const row of rolePermissionRows()) {
    if (!wanted.has(row.role_key)) continue;
    if (row.project_code && row.project_code !== projectCode) continue;
    capabilities.add(row.capability);
  }
  return capabilities;
}

export function getSystemRoles(userId) {
  return db.prepare("SELECT role_key, expires_at FROM user_roles WHERE user_id = ? AND scope = 'system'")
    .all(userId)
    .filter(active)
    .map(row => row.role_key);
}

export function getSystemCapabilities(user) {
  return capabilitiesForRoles(getSystemRoles(user.id), '');
}

export function withBusinessRoles(user) {
  if (!user) return null;
  const businessRoles = getSystemRoles(user.id);
  return { ...user, businessRoles, isAdmin: businessRoles.includes('sys_admin') };
}

export function bootstrapAdmins() {
  const admins = String(process.env.BOOTSTRAP_ADMINS || '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean);
  for (const userId of admins) {
    db.prepare(`INSERT OR IGNORE INTO user_roles
      (user_id, role_key, scope, project_code, granted_by, created_at, expires_at)
      VALUES (?, 'sys_admin', 'system', '', 'bootstrap', ?, NULL)`).run(userId, now());
  }
}
bootstrapAdmins();

// Compatibility bridge: only the first administrator is mapped from Casdoor.
// Runtime authorization always uses local roles after this bootstrap.
export function bootstrapAdminFromCasdoor(user, isCasdoorAdmin) {
  if (!user || !isCasdoorAdmin || String(process.env.BOOTSTRAP_ADMINS || '').trim()) return;
  const count = db.prepare("SELECT COUNT(*) AS count FROM user_roles WHERE role_key = 'sys_admin' AND scope = 'system'").get().count;
  if (count > 0) return;
  db.prepare(`INSERT OR IGNORE INTO user_roles
    (user_id, role_key, scope, project_code, granted_by, created_at, expires_at)
    VALUES (?, 'sys_admin', 'system', '', 'casdoor-bootstrap', ?, NULL)`).run(user.id, now());
}

export function projectPermissions(user, project) {
  const systemRoles = getSystemRoles(user.id);
  const projectRoles = [];
  const capabilities = capabilitiesForRoles(systemRoles, project.code);

  for (const key of SECTION_KEYS) {
    if (project.owners?.[key]?.id === user.id) projectRoles.push(key);
  }
  const assignedRoles = db.prepare(`SELECT role_key, expires_at FROM user_roles
    WHERE user_id = ? AND scope = 'project' AND project_code = ?`).all(user.id, project.code)
    .filter(active)
    .map(row => row.role_key);
  projectRoles.push(...assignedRoles);

  for (const capability of capabilitiesForRoles(projectRoles, project.code)) capabilities.add(capability);

  const grant = db.prepare('SELECT capabilities, expires_at FROM project_grants WHERE project_code = ? AND user_id = ?')
    .get(project.code, user.id);
  if (grant && active(grant)) {
    try {
      for (const capability of JSON.parse(grant.capabilities || '[]')) {
        if (PROJECT_CAPABILITIES.includes(capability)) capabilities.add(capability);
      }
    } catch { /* ignore malformed legacy grant */ }
  }

  const writable = SECTION_KEYS.filter(key => capabilities.has(`section:${key}`));
  const canViewAll = capabilities.has('timeline:all');
  const canAppend = capabilities.has('timeline:append');
  const canViewReports = capabilities.has('report:view');
  const canGenerateReports = capabilities.has('report:generate');
  const canAccess = user.isAdmin || capabilities.size > 0;
  return {
    writable,
    canViewAll,
    canAppend,
    canViewReports,
    canGenerateReports,
    canAccess,
    capabilities: [...capabilities],
    businessRoles: [...new Set([...systemRoles, ...projectRoles])]
  };
}

export function can(user, project, capability) {
  return projectPermissions(user, project).capabilities.includes(capability);
}

export function writeAudit(actorId, action, targetType, targetId, detail = '') {
  db.prepare(`INSERT INTO audit_logs(actor_id, action, target_type, target_id, detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(actorId, action, targetType, String(targetId), typeof detail === 'string' ? detail : JSON.stringify(detail), now());
}
