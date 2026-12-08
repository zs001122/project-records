import { db } from './db.js';

// 记录类型（KB-20）：每种类型有独立功能开关，默认开放；知识经验保留到阶段 3，继续关闭。
export const RECORD_TYPES = [
  { key: 'product_feature', label: '产品特征', enabled: true },
  { key: 'decision', label: '设计决策', enabled: true },
  { key: 'issue', label: '问题与处理', enabled: true },
  { key: 'test_result', label: '测试结果', enabled: true },
  { key: 'review_note', label: '评审结论', enabled: true },
  { key: 'change_note', label: '设计变更', enabled: true },
  { key: 'knowledge_experience', label: '知识经验', enabled: false }
];
export const RECORD_TYPE_KEYS = RECORD_TYPES.map(type => type.key);
export const OPEN_RECORD_TYPES = RECORD_TYPES.filter(type => type.enabled).map(type => type.key);

const BASE_DEFAULTS = {
  'project.list': true,
  'timeline.product_feature.append': true,
  'task.read': true,
  'report.view': true,
  'report.generate': true,
  'admin.project.manage': true,
  'admin.feature.manage': true
};
const BASE_LABELS = {
  'project.list': '项目列表',
  'timeline.product_feature.append': '时间轴追加',
  'task.read': '项目任务查看',
  'report.view': '报告查看',
  'report.generate': '报告生成',
  'admin.project.manage': '项目管理',
  'admin.feature.manage': '功能开关管理'
};

export const FEATURE_DEFAULTS = { ...BASE_DEFAULTS };
export const FEATURE_LABELS = { ...BASE_LABELS };
for (const type of RECORD_TYPES) {
  FEATURE_DEFAULTS[`record.${type.key}.write`] = type.enabled;
  FEATURE_DEFAULTS[`record.${type.key}.read.mine`] = type.enabled;
  FEATURE_DEFAULTS[`timeline.${type.key}.read.all`] = type.enabled;
  FEATURE_LABELS[`record.${type.key}.write`] = `${type.label}填写`;
  FEATURE_LABELS[`record.${type.key}.read.mine`] = `我的${type.label}`;
  FEATURE_LABELS[`timeline.${type.key}.read.all`] = `${type.label}时间轴`;
}

function readFlag(key, scope, targetKey) {
  return db.prepare('SELECT enabled FROM feature_flags WHERE key = ? AND scope = ? AND target_key = ?')
    .get(key, scope, targetKey);
}

export function featureEnabled(user, project, key) {
  if (!(key in FEATURE_DEFAULTS)) return false;
  let enabled = FEATURE_DEFAULTS[key];
  const globalFlag = readFlag(key, 'global', '');
  if (globalFlag) enabled = !!globalFlag.enabled;
  if (project?.code) {
    const projectFlag = readFlag(key, 'project', project.code);
    if (projectFlag) enabled = !!projectFlag.enabled;
  }
  if (user?.id) {
    const userFlag = readFlag(key, 'user', user.id);
    if (userFlag) enabled = !!userFlag.enabled;
  }
  return enabled;
}

export function globalFeatures(user, systemCapabilities) {
  const has = capability => systemCapabilities.has(capability);
  return {
    'project.list': featureEnabled(user, null, 'project.list'),
    'admin.project.manage': has('admin:project') && featureEnabled(user, null, 'admin.project.manage'),
    'admin.feature.manage': has('admin:feature') && featureEnabled(user, null, 'admin.feature.manage')
  };
}

export function projectFeatures(user, project, perm) {
  const features = {
    'timeline.product_feature.append': perm.canAppend && featureEnabled(user, project, 'timeline.product_feature.append'),
    'task.read': featureEnabled(user, project, 'task.read'),
    'report.view': perm.canViewReports && featureEnabled(user, project, 'report.view'),
    'report.generate': perm.canGenerateReports && featureEnabled(user, project, 'report.generate')
  };
  for (const type of RECORD_TYPES) {
    // 知识经验继续关闭（阶段 3），不受开关影响
    if (!type.enabled) {
      features[`record.${type.key}.write`] = false;
      features[`record.${type.key}.read.mine`] = false;
      features[`timeline.${type.key}.read.all`] = false;
      continue;
    }
    features[`record.${type.key}.write`] = perm.writable.length > 0 && featureEnabled(user, project, `record.${type.key}.write`);
    features[`record.${type.key}.read.mine`] = perm.writable.length > 0 && featureEnabled(user, project, `record.${type.key}.read.mine`);
    features[`timeline.${type.key}.read.all`] = perm.canViewAll && featureEnabled(user, project, `timeline.${type.key}.read.all`);
  }
  return features;
}

export function listFeatureFlags() {
  return db.prepare('SELECT key, scope, target_key, enabled, updated_by, updated_at FROM feature_flags ORDER BY key, scope, target_key').all();
}
