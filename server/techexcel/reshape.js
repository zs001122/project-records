// 处理层·重构：把清洗后的源数据映射为平台模型。
// 只产出内存中的项目与任务，不访问数据库；用户与姓名别名由调用方查好后传入。
export function isDepartmentBucket(code, rules) {
  const value = String(code ?? '').trim();
  if (!value) return true;
  const bucket = rules.buckets || {};
  const names = (bucket.names || []).map(name => String(name).trim().toLowerCase());
  if (names.includes(value.toLowerCase())) return true;
  if (bucket.skipNonAscii !== false && (/[^\x20-\x7E]/.test(value) || /\s/.test(value))) return true;
  return false;
}

// 姓名 → 本地用户：先看管理员维护的别名，再按 display_name 精确匹配，离职姓名只保留快照。
export function resolveAssignee(rawName, { byDisplayName, aliases, resignedKeyword }) {
  const name = String(rawName ?? '').trim();
  if (!name) return { userId: null, kind: 'empty' };
  const alias = aliases.get(name);
  if (alias) {
    return alias.user_id
      ? { userId: alias.user_id, kind: null }
      : { userId: null, kind: 'alias_unmapped' };
  }
  const user = byDisplayName.get(name);
  if (user) return { userId: user.id, kind: null };
  if (resignedKeyword && name.includes(resignedKeyword)) return { userId: null, kind: 'resigned' };
  return { userId: null, kind: 'unknown' };
}

export function reshapeRows(rows, { rules, users, aliases }) {
  const byDisplayName = new Map();
  for (const user of users) {
    const key = String(user.display_name ?? '').trim();
    if (key && !byDisplayName.has(key)) byDisplayName.set(key, user);
  }
  const aliasMap = new Map((aliases || []).map(item => [item.raw_name, item]));
  const resignedKeyword = rules.assignee?.resignedKeyword || '';
  const doneStatuses = new Set(rules.status?.doneStatuses || []);
  const from = rules.window?.from || '';
  const includeUnfinished = rules.window?.includeUnfinished !== false;
  const bucketMode = rules.buckets?.mode === 'import' ? 'import' : 'skip';

  const projects = new Map();
  const tasks = [];
  const skipped = [];
  const unmatched = new Map();

  for (const row of rows) {
    const bucket = isDepartmentBucket(row.projectCode, rules);
    if (bucket && bucketMode === 'skip') {
      skipped.push({ projectCode: row.projectCode, projectName: row.projectName, bugId: row.bugId, reason: 'department_bucket' });
      continue;
    }

    // 同一编码多个名称时，取最晚操作时间最新的名称（附录 A.3）
    const project = projects.get(row.projectCode) || {
      code: row.projectCode,
      techexcelName: '',
      businessUnit: '',
      lastActivityAt: '',
      bucket
    };
    if (!project.techexcelName || row.latestOpAt > project.lastActivityAt) {
      project.techexcelName = row.projectName || row.projectCode;
      project.lastActivityAt = row.latestOpAt || '';
    }
    if (!project.businessUnit && row.businessUnit) project.businessUnit = row.businessUnit;
    projects.set(row.projectCode, project);

    const done = doneStatuses.has(row.status);
    const inWindow = from ? Boolean(row.latestOpAt && row.latestOpAt >= from) : true;
    if (!inWindow && !(includeUnfinished && !done)) {
      skipped.push({ projectCode: row.projectCode, projectName: row.projectName, bugId: row.bugId, reason: 'out_of_window' });
      continue;
    }

    const assigneeIds = [];
    for (const rawName of row.assigneeNames) {
      const mapping = resolveAssignee(rawName, { byDisplayName, aliases: aliasMap, resignedKeyword });
      if (mapping.userId) {
        if (!assigneeIds.includes(mapping.userId)) assigneeIds.push(mapping.userId);
      } else if (mapping.kind && mapping.kind !== 'empty') {
        if (!unmatched.has(rawName)) unmatched.set(rawName, { rawName, kind: mapping.kind });
      }
    }

    tasks.push({
      projectCode: row.projectCode,
      techexcelBugId: row.bugId,
      title: row.title,
      category: row.category,
      status: row.status,
      priority: row.priority,
      milestone: row.milestone,
      milestoneStage: row.milestoneStage,
      businessUnit: row.businessUnit,
      assigneeIds,
      assigneeNames: row.assigneeNames,
      planStart: row.planStart,
      planEnd: row.planEnd,
      actualEnd: row.actualEnd,
      estHours: row.estHours,
      spentHours: row.spentHours,
      sourceUpdatedAt: row.latestOpAt
    });
  }

  return {
    projects: [...projects.values()],
    tasks,
    skipped,
    unmatchedAssignees: [...unmatched.values()]
  };
}
