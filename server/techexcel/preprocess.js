// 原始数据预处理层。
// 这一层保留源行，并通过规则提供字段别名、字段映射和基础规范化能力。
// 具体业务字段尚未最终确定时，可以先扩展 rules.preprocess，不需要改拉取层、清洗层或落地层。
import { SOURCE_COLUMN_KEYS } from './schema.js';

// 预处理契约独立编号。字段映射和校验规则发生变化时，通过规则版本与该版本共同追溯。
export const PREPROCESS_VERSION = 1;

function asList(value) {
  if (Array.isArray(value)) return value.map(item => String(item)).filter(Boolean);
  if (value === undefined || value === null || value === '') return [];
  return [String(value)];
}

function readCandidate(raw, key, config) {
  const mapped = config.fieldMap?.[key];
  const aliases = config.aliases?.[key];
  const candidates = [...asList(mapped), ...asList(aliases), key];
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(raw, candidate)) return raw[candidate];
  }
  return '';
}

function normalizeValue(value, config) {
  if (typeof value !== 'string') return value ?? '';
  return config.trimStrings === false ? value : value.trim();
}

/**
 * @param {Array<object>} rawRows 原始行，通常来自 pull().rawRows
 * @param {object} rules 当前规则快照
 */
export function preprocessRows(rawRows, rules = {}) {
  const config = rules.preprocess || {};
  // fieldMap 的键代表预处理后的业务字段，值代表一个或多个源字段。
  // 除了当前固定源字段，也保留未来字段，避免字段契约确定后再次改造流水线。
  const targetKeys = new Set([
    ...SOURCE_COLUMN_KEYS,
    ...Object.keys(config.fieldMap || {}),
    ...Object.keys(config.aliases || {}),
    ...asList(config.requiredFields),
    ...asList(config.warnIfMissing)
  ]);
  const rows = [];
  const auditRows = [];
  const stats = {
    total: rawRows.length,
    accepted: 0,
    rejected: 0,
    warnings: 0,
    errors: 0
  };

  for (let index = 0; index < rawRows.length; index++) {
    const entry = rawRows[index] || {};
    const raw = entry.raw && typeof entry.raw === 'object' ? entry.raw : entry;
    const rowNumber = Number(entry.rowNumber || raw.__rowNumber || index + 2);
    const normalized = {};
    for (const key of targetKeys) normalized[key] = normalizeValue(readCandidate(raw, key, config), config);

    // 字段后续确定后，可以通过 rules.preprocess.requiredFields 逐步启用校验。
    const errors = [];
    const warnings = [];
    for (const key of asList(config.requiredFields)) {
      if (!String(normalized[key] ?? '').trim()) errors.push({ field: key, message: '字段为空' });
    }
    for (const key of asList(config.warnIfMissing)) {
      if (!String(normalized[key] ?? '').trim()) warnings.push({ field: key, message: '字段为空' });
    }

    const rejected = errors.length > 0 && config.rejectOnError === true;
    if (rejected) stats.rejected++;
    else {
      stats.accepted++;
      rows.push(normalized);
    }
    stats.errors += errors.length;
    stats.warnings += warnings.length;
    auditRows.push({
      rowNumber,
      raw,
      normalized,
      status: rejected ? 'rejected' : (warnings.length ? 'warning' : 'accepted'),
      errors,
      warnings
    });
  }

  return { rows, auditRows, stats };
}
