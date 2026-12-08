import { db, getProjects, now } from './db.js';

export const DIMENSIONS = [
  { key: 'project', label: '项目', description: '各项目记录、任务、未完成任务与已入库结论文档数量' },
  { key: 'section', label: '板块', description: '软件、硬件、结构、ID、项目经理、产品经理各板块记录数量' },
  { key: 'type', label: '记录类型', description: '产品特征、设计决策、问题与处理等六类记录数量' },
  { key: 'task', label: '任务', description: 'techexcel 任务的记录关联数量与完成状态' },
  { key: 'assignee', label: '负责人', description: '按平台用户 ID 或源姓名统计任务和未完成任务' },
  { key: 'time', label: '时间', description: '每日新增记录、任务完成与结论文档入库数量' },
  { key: 'tag', label: '标签', description: '各标签的记录数量' }
];

const parse = value => { try { return JSON.parse(value || '[]'); } catch { return []; } };
const day = value => String(value || '').slice(0, 10);
const increment = (map, key, field, amount = 1) => {
  if (!map.has(key)) map.set(key, {});
  map.get(key)[field] = (map.get(key)[field] || 0) + amount;
};

export function buildDimensionRows(snapshotDate = now().slice(0, 10)) {
  const records = db.prepare('SELECT * FROM records').all();
  const tasks = db.prepare('SELECT * FROM tasks').all();
  const conclusions = db.prepare("SELECT * FROM conclusion_docs WHERE status = 'archived'").all();
  const aggregates = new Map();
  const add = (dimension, metric, value = 1) => {
    if (!value) return;
    const serialized = JSON.stringify(dimension);
    increment(aggregates, `${serialized}\n${metric}`, 'value', value);
    aggregates.get(`${serialized}\n${metric}`).dimension = serialized;
    aggregates.get(`${serialized}\n${metric}`).metric = metric;
  };

  for (const project of getProjects()) {
    const code = project.code;
    add({ projectCode: code }, 'record_count', records.filter(row => row.project_code === code).length);
    add({ projectCode: code }, 'task_count', tasks.filter(row => row.project_code === code).length);
    add({ projectCode: code }, 'open_task_count', tasks.filter(row => row.project_code === code && !row.actual_end).length);
    add({ projectCode: code }, 'conclusion_count', conclusions.filter(row => row.project_code === code).length);
  }
  for (const record of records) {
    add({ section: record.section }, 'record_count');
    add({ projectCode: record.project_code, section: record.section }, 'record_count');
    add({ recordType: record.type }, 'record_count');
    add({ projectCode: record.project_code, recordType: record.type }, 'record_count');
    add({ date: day(record.created_at) }, 'record_count');
    add({ projectCode: record.project_code, date: day(record.created_at) }, 'record_count');
    if (record.task_id) add({ projectCode: record.project_code, taskId: String(record.task_id) }, 'record_count');
    for (const tag of parse(record.tags)) {
      add({ tag }, 'record_count');
      add({ projectCode: record.project_code, tag }, 'record_count');
    }
  }
  for (const task of tasks) {
    const ids = parse(task.assignee_ids);
    const names = parse(task.assignee_names);
    const assignees = ids.length ? ids.map(id => ({ assigneeId: id })) : names.map(name => ({ sourceName: name }));
    for (const dimension of assignees) {
      add(dimension, 'task_count');
      add({ projectCode: task.project_code, ...dimension }, 'task_count');
      if (!task.actual_end) {
        add(dimension, 'open_task_count');
        add({ projectCode: task.project_code, ...dimension }, 'open_task_count');
      }
    }
    if (task.actual_end) {
      add({ date: day(task.actual_end) }, 'task_completed_count');
      add({ projectCode: task.project_code, date: day(task.actual_end) }, 'task_completed_count');
    }
    add({ projectCode: task.project_code, taskId: String(task.techexcel_bug_id) }, 'task_count');
    if (!task.actual_end) add({ projectCode: task.project_code, taskId: String(task.techexcel_bug_id) }, 'open_task_count');
  }
  for (const doc of conclusions) {
    add({ date: day(doc.reviewed_at || doc.updated_at) }, 'conclusion_archived_count');
    add({ projectCode: doc.project_code, date: day(doc.reviewed_at || doc.updated_at) }, 'conclusion_archived_count');
  }

  return [...aggregates.values()].map(item => ({
    snapshot_date: snapshotDate,
    dimension: item.dimension,
    metric: item.metric,
    value: item.value,
    created_at: now()
  })).sort((a, b) => a.dimension.localeCompare(b.dimension) || a.metric.localeCompare(b.metric));
}

export function generateDimensionSnapshots(snapshotDate = now().slice(0, 10)) {
  const rows = buildDimensionRows(snapshotDate);
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM dimension_snapshots WHERE snapshot_date = ?').run(snapshotDate);
    const insert = db.prepare('INSERT INTO dimension_snapshots(snapshot_date, dimension, metric, value, created_at) VALUES (?, ?, ?, ?, ?)');
    for (const row of rows) insert.run(row.snapshot_date, row.dimension, row.metric, row.value, row.created_at);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return { date: snapshotDate, count: rows.length, generatedAt: now() };
}

export function latestSnapshotDate() {
  return db.prepare('SELECT MAX(snapshot_date) AS date FROM dimension_snapshots').get().date || null;
}
