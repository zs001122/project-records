// 处理层·清洗：编码、分类、日期、数值的规范化，空值与非法值按规则处理并计数。
// 只依赖传入的原始行和规则，不访问数据库。
const DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})/;
const DATETIME_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/;

const pad = (value, length = 2) => String(value).padStart(length, '0');

function validDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function normalizeCode(raw, rule) {
  let value = String(raw ?? '');
  if (rule?.trim !== false) value = value.trim();
  if (rule?.uppercase) value = value.toUpperCase();
  return value;
}

export function cleanCategory(raw, rule) {
  const value = String(raw ?? '').trim();
  if (rule?.stripIndexPrefix === false) return value;
  return value.replace(/^\d+\s*[、.．]\s*/, '').trim();
}

export function cleanDate(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  const match = DATE_RE.exec(value);
  if (!match || !validDate(match[1], match[2], match[3])) return null;
  return `${match[1]}-${pad(match[2])}-${pad(match[3])}`;
}

export function cleanDateTime(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  const match = DATETIME_RE.exec(value);
  if (!match || !validDate(match[1], match[2], match[3])) return null;
  return `${match[1]}-${pad(match[2])}-${pad(match[3])}T${pad(match[4])}:${match[5]}:${pad(match[6] || 0)}`;
}

export function cleanNumber(raw) {
  const value = String(raw ?? '').trim().replace(/,/g, '');
  if (!value) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function splitAssignees(raw) {
  return [...new Set(String(raw ?? '')
    .split(/[、,，;；]/)
    .map(name => name.trim())
    .filter(Boolean))];
}

export function cleanRows(rows, rules) {
  const stats = {
    total: rows.length,
    kept: 0,
    skipped: 0,
    missingCode: 0,
    missingBugId: 0,
    emptyTitle: 0,
    badDate: 0,
    badNumber: 0
  };
  const cleaned = [];
  for (const raw of rows) {
    const projectCode = normalizeCode(raw['项目代码ID'], rules.code);
    const bugId = String(raw.BugID ?? '').trim();
    const title = String(raw['任务标题'] ?? '').trim().replace(/\r\n?/g, '\n');
    if (!projectCode) { stats.missingCode++; stats.skipped++; continue; }
    if (!bugId) { stats.missingBugId++; stats.skipped++; continue; }
    if (!title) { stats.emptyTitle++; stats.skipped++; continue; }

    const planStart = cleanDate(raw['计划开始时间']);
    const planEnd = cleanDate(raw['计划完成时间']);
    const actualEnd = cleanDate(raw['实际完成时间']);
    const latestOpAt = cleanDateTime(raw['最晚操作工时时间']);
    const estHours = cleanNumber(raw['预计工时(h)']);
    const spentHours = cleanNumber(raw['总花费工时(h)']);

    if (String(raw['计划开始时间'] ?? '').trim() && !planStart) stats.badDate++;
    if (String(raw['计划完成时间'] ?? '').trim() && !planEnd) stats.badDate++;
    if (String(raw['实际完成时间'] ?? '').trim() && !actualEnd) stats.badDate++;
    if (String(raw['最晚操作工时时间'] ?? '').trim() && !latestOpAt) stats.badDate++;
    if (String(raw['预计工时(h)'] ?? '').trim() && estHours === null) stats.badNumber++;
    if (String(raw['总花费工时(h)'] ?? '').trim() && spentHours === null) stats.badNumber++;

    cleaned.push({
      projectCode,
      projectName: String(raw['项目代码名称'] ?? '').trim(),
      bugId,
      title,
      category: cleanCategory(raw['任务分类'], rules.category),
      status: String(raw['任务状态'] ?? '').trim(),
      priority: String(raw['优先级'] ?? '').trim(),
      milestone: String(raw['所属里程碑'] ?? '').trim(),
      milestoneStage: String(raw['里程碑阶段'] ?? '').trim(),
      businessUnit: String(raw['对应事业部'] ?? '').trim(),
      assigneeNames: splitAssignees(raw['任务负责人']),
      planStart,
      planEnd,
      actualEnd,
      estHours,
      spentHours,
      latestOpAt
    });
    stats.kept++;
  }
  return { rows: cleaned, stats };
}
