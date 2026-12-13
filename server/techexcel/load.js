// 落地层：幂等写入 tasks / projects，写 sync_runs 留痕。
// 只做写入和留痕，不做数据判断。
import crypto from 'node:crypto';
import { db, now } from '../db.js';

export function fileSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function findDuplicateRun(sha256) {
  return db.prepare(`SELECT id, input_file, finished_at, inserted, updated, project_inserted, project_updated,
      preprocess_version FROM sync_runs
    WHERE source = 'techexcel' AND file_sha256 = ? AND status = 'success'
    ORDER BY id DESC LIMIT 1`).get(sha256);
}

export function startRun({ fileName, sha256, rulesVersion, preprocessVersion = 1, actorId }) {
  const info = db.prepare(`INSERT INTO sync_runs
    (source, input_file, file_sha256, rules_version, preprocess_version, started_at, status, actor_id)
    VALUES ('techexcel', ?, ?, ?, ?, ?, 'running', ?)`)
    .run(fileName, sha256, rulesVersion, preprocessVersion, now(), actorId || '');
  return Number(info.lastInsertRowid);
}

export function finishRun(runId, {
  inserted = 0,
  updated = 0,
  projectInserted = 0,
  projectUpdated = 0,
  skipped = 0,
  unmatched = [],
  errors = [],
  status = 'success'
} = {}) {
  db.prepare(`UPDATE sync_runs
    SET finished_at = ?, inserted = ?, updated = ?, project_inserted = ?, project_updated = ?,
        skipped = ?, unmatched_assignees = ?, errors = ?, status = ?
    WHERE id = ?`)
    .run(now(), inserted, updated, projectInserted, projectUpdated, skipped,
      JSON.stringify(unmatched), JSON.stringify(errors), status, runId);
}

// 保存预处理层的逐行快照，供管理员核对原始值、规范化值和被拒绝原因。
export function savePreprocessRows(runId, auditRows) {
  if (!runId || !Array.isArray(auditRows) || !auditRows.length) return 0;
  const insert = db.prepare(`INSERT INTO techexcel_preprocess_rows
    (sync_run_id, row_number, source_json, normalized_json, status, errors_json, warnings_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sync_run_id, row_number) DO UPDATE SET
      source_json = excluded.source_json, normalized_json = excluded.normalized_json,
      status = excluded.status, errors_json = excluded.errors_json,
      warnings_json = excluded.warnings_json, created_at = excluded.created_at`);
  const t = now();
  for (const row of auditRows) {
    insert.run(
      runId,
      row.rowNumber,
      JSON.stringify(row.raw || {}),
      JSON.stringify(row.normalized || {}),
      row.status || 'accepted',
      JSON.stringify(row.errors || []),
      JSON.stringify(row.warnings || []),
      t
    );
  }
  return auditRows.length;
}

const projectName = value => {
  const text = String(value || '').trim();
  return text.length > 100 ? text.slice(0, 100) : text;
};

export function loadImport({ projects, tasks, runId = null }) {
  const t = now();
  const existingProjects = new Set(db.prepare('SELECT code FROM projects').all().map(row => row.code));
  const existingTasks = new Set(db.prepare('SELECT project_code, techexcel_bug_id FROM tasks').all()
    .map(row => `${row.project_code}\u0000${row.techexcel_bug_id}`));

  // 新项目：code 即 techexcel 项目编码，名称取导出文件里的原始全名，负责人留空由平台配置。
  const insertProject = db.prepare(`INSERT INTO projects
    (code, name, owners, techexcel_project_key, techexcel_name, business_unit, archived,
     source_system, source_updated_at, source_sync_run_id)
    VALUES (?, ?, '{}', ?, ?, ?, 0, 'techexcel', ?, ?)`);
  // 已存在项目：只补 techexcel_* 字段和空的事业部，不覆盖名称和负责人。
  const updateProject = db.prepare(`UPDATE projects
    SET techexcel_project_key = ?, techexcel_name = ?, business_unit = ?,
        source_system = 'techexcel', source_updated_at = ?, source_sync_run_id = ?,
        archived = CASE WHEN archived IS NULL THEN 0 ELSE archived END
    WHERE code = ?`);

  const upsertTask = db.prepare(`INSERT INTO tasks
    (project_code, techexcel_bug_id, title, category, status, priority, milestone, milestone_stage,
     business_unit, assignee_ids, assignee_names, plan_start, plan_end, actual_end, est_hours, spent_hours,
     source_updated_at, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_code, techexcel_bug_id) DO UPDATE SET
      title = excluded.title, category = excluded.category, status = excluded.status, priority = excluded.priority,
      milestone = excluded.milestone, milestone_stage = excluded.milestone_stage, business_unit = excluded.business_unit,
      assignee_ids = excluded.assignee_ids, assignee_names = excluded.assignee_names,
      plan_start = excluded.plan_start, plan_end = excluded.plan_end, actual_end = excluded.actual_end,
      est_hours = excluded.est_hours, spent_hours = excluded.spent_hours,
      source_updated_at = excluded.source_updated_at, synced_at = excluded.synced_at`);

  let inserted = 0;
  let updated = 0;
  let projectInserted = 0;
  let projectUpdated = 0;
  db.exec('BEGIN');
  try {
    for (const project of projects) {
      const name = projectName(project.techexcelName || project.code);
      if (existingProjects.has(project.code)) {
        updateProject.run(
          project.code,
          project.techexcelName,
          project.businessUnit || '',
          project.lastActivityAt || null,
          runId,
          project.code
        );
        projectUpdated++;
      } else {
        insertProject.run(
          project.code,
          name,
          project.code,
          project.techexcelName,
          project.businessUnit || '',
          project.lastActivityAt || null,
          runId
        );
        projectInserted++;
        existingProjects.add(project.code);
      }
    }
    for (const task of tasks) {
      const key = `${task.projectCode}\u0000${task.techexcelBugId}`;
      upsertTask.run(
        task.projectCode, task.techexcelBugId, task.title, task.category, task.status, task.priority,
        task.milestone, task.milestoneStage, task.businessUnit, JSON.stringify(task.assigneeIds),
        JSON.stringify(task.assigneeNames), task.planStart, task.planEnd, task.actualEnd,
        task.estHours, task.spentHours, task.sourceUpdatedAt, t
      );
      if (existingTasks.has(key)) updated++;
      else { inserted++; existingTasks.add(key); }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return {
    inserted,
    updated,
    projectInserted,
    projectUpdated,
    projectCount: projects.length,
    taskCount: tasks.length
  };
}

// 未匹配/离职姓名进 name_aliases 待管理员处理；已存在的别名不覆盖。
export function saveUnmatchedNames(items) {
  const t = now();
  const insert = db.prepare(`INSERT OR IGNORE INTO name_aliases
    (source, raw_name, user_id, note, updated_by, updated_at) VALUES ('techexcel', ?, NULL, ?, '', ?)`);
  let added = 0;
  for (const item of items) {
    const note = item.kind === 'resigned' ? '姓名标注离职' : '未匹配平台用户';
    added += Number(insert.run(item.rawName, note, t).changes || 0);
  }
  return added;
}
