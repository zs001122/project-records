// 处理规则：清洗与重构的默认值，可被库内配置覆盖。
// 项目规划调整（编码规则、导入窗口、部门桶处理、类型与状态映射）只改这里或库内配置，
// 不改拉取层和落地层；每次导入把规则版本写入 sync_runs.rules_version。
import { db, now } from '../db.js';

// 导出文件里混在 项目代码ID 列的非编码名称（部门/平台桶），默认不创建为项目。
export const DEPARTMENT_BUCKETS = [
  '硬件共享平台',
  '软件共享平台',
  '工业设计部',
  '温控器',
  'TFT屏',
  '质量中心',
  '可视对讲',
  '医护对讲',
  '智能屏',
  '智能控制系统',
  '项目管理部',
  '新产品孵化',
  'KNX认证测试',
  '新建项目 项目类别20261016V5'
];

export const DEFAULT_RULES = {
  code: { trim: true, uppercase: true },
  category: { stripIndexPrefix: true },
  buckets: { mode: 'skip', names: DEPARTMENT_BUCKETS, skipNonAscii: true },
  window: { from: '2025-01-01', includeUnfinished: true },
  status: { doneStatuses: ['任务完成'] },
  priority: { normalize: false },
  assignee: { resignedKeyword: '离职' },
  preprocess: {
    fieldMap: {},
    aliases: {},
    trimStrings: true,
    requiredFields: [],
    warnIfMissing: [],
    rejectOnError: false
  }
};

export const RULE_SECTIONS = {
  code: '编码规则：去空格、统一大写；带后缀编码（如 1K2235(a)）保留后缀',
  category: '任务分类规则：去掉「1、」这类序号前缀后存储',
  buckets: '部门桶：mode=skip 不创建项目；names 名单；skipNonAscii 识别非编码名称',
  window: '导入窗口：from 之后有工时记录的任务 + 未完成任务',
  status: '任务状态：doneStatuses 中的状态视为已完成',
  priority: '优先级：normalize=false 时原值存储，不做归一化',
  assignee: '负责人：resignedKeyword 命中的姓名不映射，只保留姓名快照',
  preprocess: '导入预处理：fieldMap 使用“业务字段:源字段”，并支持别名、必填字段、警告字段与错误处理策略；原始行会留痕'
};

const DEFAULT_VERSION = 1;

function readOverrides() {
  const overrides = {};
  for (const row of db.prepare('SELECT key, value FROM techexcel_rules').all()) {
    try {
      const parsed = JSON.parse(row.value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) overrides[row.key] = parsed;
    } catch { /* 忽略损坏的规则行，回退默认值 */ }
  }
  return overrides;
}

export function loadRules() {
  const overrides = readOverrides();
  const rules = {};
  for (const [section, defaults] of Object.entries(DEFAULT_RULES)) {
    rules[section] = { ...defaults, ...(overrides[section] || {}) };
  }
  return rules;
}

export function rulesVersion() {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'techexcel_rules_version'").get();
  const version = Number(row?.value);
  return Number.isFinite(version) && version > 0 ? version : DEFAULT_VERSION;
}

function assertRulePatch(section, value) {
  if (!(section in DEFAULT_RULES)) throw new Error(`未知的规则项：${section}`);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`规则项 ${section} 必须是对象`);
  for (const [key, field] of Object.entries(value)) {
    const base = DEFAULT_RULES[section][key];
    if (base === undefined) throw new Error(`规则项 ${section}.${key} 不存在`);
    const baseIsArray = Array.isArray(base);
    if (baseIsArray !== Array.isArray(field)) throw new Error(`规则项 ${section}.${key} 类型不正确`);
    if (!baseIsArray && typeof base !== typeof field) throw new Error(`规则项 ${section}.${key} 类型不正确`);
    if (baseIsArray && field.some(item => typeof item !== 'string')) throw new Error(`规则项 ${section}.${key} 必须是字符串数组`);
  }
}

// 调整规则：只写传入的小节，未传的保持原值；版本递增，历史 sync_runs 仍记录当时版本。
export function saveRules(patch, actorId = '') {
  const entries = Object.entries(patch || {});
  if (!entries.length) throw new Error('没有需要保存的规则');
  for (const [section, value] of entries) assertRulePatch(section, value);

  const current = loadRules();
  const t = now();
  const next = {};
  for (const [section, value] of entries) next[section] = { ...current[section], ...value };

  db.exec('BEGIN');
  try {
    for (const [section, value] of Object.entries(next)) {
      db.prepare(`INSERT INTO techexcel_rules(key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
        .run(section, JSON.stringify(value), actorId, t);
    }
    const version = rulesVersion() + 1;
    db.prepare("INSERT INTO meta(key, value) VALUES ('techexcel_rules_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(String(version));
    db.exec('COMMIT');
    return { rules: loadRules(), version, changed: Object.keys(next) };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function rulesView() {
  return {
    rules: loadRules(),
    version: rulesVersion(),
    defaults: DEFAULT_RULES,
    sections: RULE_SECTIONS
  };
}
