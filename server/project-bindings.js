// 项目与人员绑定的可配置预览与落地逻辑。
// 源系统字段尚未最终确定，调用方可以按批次传入 mapping，默认映射仅覆盖常见命名。
import { db, getProject, now, SECTIONS } from './db.js';

export const DEFAULT_BINDING_MAPPING = {
  projectCode: ['project_code', '项目代码ID', '项目编码', 'code'],
  projectName: ['project_name', '项目代码名称', '项目名称', 'name'],
  user: ['user_id', 'employee_id', '工号', '账号', '姓名'],
  roles: {
    software: ['owner_software', 'software_owner', '软件负责人'],
    hardware: ['owner_hardware', 'hardware_owner', '硬件负责人'],
    structure: ['owner_structure', 'structure_owner', '结构负责人'],
    id: ['owner_id', 'id_owner', 'ID负责人'],
    manager: ['owner_manager', 'project_manager', '项目负责人', '项目经理'],
    product: ['owner_product', 'product_owner', '产品负责人', '产品经理']
  }
};

const asList = value => Array.isArray(value)
  ? value.map(item => String(item).trim()).filter(Boolean)
  : (value === undefined || value === null || value === '' ? [] : [String(value).trim()]);

function mergeMapping(mapping = {}) {
  return {
    ...DEFAULT_BINDING_MAPPING,
    ...mapping,
    roles: { ...DEFAULT_BINDING_MAPPING.roles, ...(mapping.roles || {}) }
  };
}

function readField(row, candidates) {
  for (const key of asList(candidates)) {
    if (Object.prototype.hasOwnProperty.call(row, key)) return row[key];
  }
  return '';
}

function splitValues(value) {
  if (Array.isArray(value)) return value.flatMap(splitValues).filter(Boolean);
  if (value && typeof value === 'object') return [value];
  return String(value ?? '').split(/[、,，;；|]/).map(item => item.trim()).filter(Boolean);
}

function userCandidates(value) {
  if (value && typeof value === 'object') return [value.id, value.userId, value.employeeId, value.account, value.name].filter(Boolean).map(String);
  return [String(value ?? '').trim()].filter(Boolean);
}

function loadUsers() {
  const rows = db.prepare(`SELECT id, account_name, display_name, casdoor_sub, status
    FROM local_users`).all();
  const map = new Map();
  for (const user of rows) {
    for (const key of [user.id, user.account_name, user.display_name, user.casdoor_sub]) {
      if (key && !map.has(String(key))) map.set(String(key), user);
    }
  }
  return { rows, map };
}

function resolveUser(value, users) {
  const candidates = userCandidates(value);
  if (!candidates.length) return { kind: 'empty', value: '' };
  const raw = candidates[0];
  const user = users.map.get(raw);
  if (!user) return { kind: 'unmatched', value: raw };
  if (user.status !== 'active') return { kind: 'inactive', value: raw, user };
  return { kind: 'matched', value: raw, user };
}

export function previewBindings(rows, mapping = {}) {
  if (!Array.isArray(rows)) throw new Error('绑定数据必须是数组');
  const config = mergeMapping(mapping);
  const users = loadUsers();
  const result = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index] && typeof rows[index] === 'object' ? rows[index] : {};
    const projectCode = String(readField(row, config.projectCode) || '').trim();
    const projectName = String(readField(row, config.projectName) || projectCode).trim();
    const project = projectCode ? getProject(projectCode) : null;
    const proposed = {};
    const missingRoles = [];
    const unresolved = [];
    const conflicts = [];
    const preservedRoles = [];
    for (const section of SECTIONS) {
      const values = splitValues(readField(row, config.roles?.[section.key]));
      if (!values.length) {
        if (!project?.owners?.[section.key]) missingRoles.push(section.key);
        continue;
      }
      if (values.length > 1) {
        conflicts.push({ role: section.key, values: values.map(value => typeof value === 'object' ? JSON.stringify(value) : String(value)) });
        continue;
      }
      const resolved = resolveUser(values[0], users);
      if (resolved.kind !== 'matched') {
        unresolved.push({ role: section.key, value: resolved.value, reason: resolved.kind });
        continue;
      }
      if (project?.owners?.[section.key]) {
        preservedRoles.push(section.key);
      } else {
        proposed[section.key] = { id: resolved.user.id, name: resolved.user.display_name };
      }
    }
    const mergedOwners = { ...(project?.owners || {}), ...proposed };
    const missingAfter = SECTIONS.filter(section => !mergedOwners[section.key]).map(section => section.key);
    result.push({
      rowNumber: Number(row.rowNumber || row.__rowNumber || index + 1),
      projectCode,
      projectName,
      exists: !!project,
      currentOwners: project?.owners || {},
      proposedOwners: proposed,
      preservedRoles,
      missingRoles,
      missingAfter,
      unresolved,
      conflicts,
      canApply: !!projectCode && Object.keys(proposed).length > 0 && unresolved.length === 0 && conflicts.length === 0,
      raw: row
    });
  }
  return {
    mapping: config,
    rows: result,
    summary: {
      total: result.length,
      projectsFound: result.filter(row => row.exists).length,
      projectsMissing: result.filter(row => !row.exists).length,
      applicable: result.filter(row => row.canApply).length,
      unresolved: result.reduce((total, row) => total + row.unresolved.length, 0),
      conflicts: result.reduce((total, row) => total + row.conflicts.length, 0),
      preservedRoles: result.reduce((total, row) => total + row.preservedRoles.length, 0)
    }
  };
}

export function applyBindings(rows, mapping = {}, { actorId = '', createMissingProjects = false } = {}) {
  const preview = previewBindings(rows, mapping);
  const applied = [];
  const skipped = [];
  db.exec('BEGIN');
  try {
    for (const item of preview.rows) {
      let project = item.projectCode ? getProject(item.projectCode) : null;
      if (!project && createMissingProjects && item.projectCode && item.projectName) {
        db.prepare(`INSERT INTO projects(code, name, owners, source_system, source_updated_at)
          VALUES (?, ?, '{}', 'project_binding', ?)`).run(item.projectCode, item.projectName.slice(0, 100), now());
        project = getProject(item.projectCode);
      }
      if (!project || !item.canApply) {
        skipped.push({ ...item, reason: !project ? 'project_not_found' : 'not_applicable' });
        continue;
      }
      const owners = { ...(project.owners || {}), ...item.proposedOwners };
      db.prepare('UPDATE projects SET owners = ?, source_updated_at = ? WHERE code = ?')
        .run(JSON.stringify(owners), now(), project.code);
      applied.push({ projectCode: project.code, roles: Object.keys(item.proposedOwners), preservedRoles: item.preservedRoles });
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ...preview, applied, skipped, actorId };
}
