import { db } from './db.js';

export const FEATURE_DEFAULTS = {
  'project.list': true,
  'record.product_feature.write': true,
  'record.product_feature.read.mine': true,
  'timeline.product_feature.read.all': true,
  'timeline.product_feature.append': true,
  'task.read': true,
  'report.view': true,
  'report.generate': true,
  'admin.project.manage': true,
  'admin.feature.manage': true,
  'record.knowledge_experience.write': false,
  'record.knowledge_experience.read.mine': false,
  'timeline.knowledge_experience.read.all': false
};

export const FEATURE_LABELS = {
  'project.list': '项目列表',
  'record.product_feature.write': '产品特征填写',
  'record.product_feature.read.mine': '我的产品特征',
  'timeline.product_feature.read.all': '项目时间轴',
  'timeline.product_feature.append': '时间轴追加',
  'task.read': '项目任务查看',
  'report.view': '报告查看',
  'report.generate': '报告生成',
  'admin.project.manage': '项目管理',
  'admin.feature.manage': '功能开关管理',
  'record.knowledge_experience.write': '知识经验填写',
  'record.knowledge_experience.read.mine': '我的知识经验',
  'timeline.knowledge_experience.read.all': '知识经验时间轴'
};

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
  return {
    'record.product_feature.write': perm.writable.length > 0 && featureEnabled(user, project, 'record.product_feature.write'),
    'record.product_feature.read.mine': perm.writable.length > 0 && featureEnabled(user, project, 'record.product_feature.read.mine'),
    'timeline.product_feature.read.all': perm.canViewAll && featureEnabled(user, project, 'timeline.product_feature.read.all'),
    'timeline.product_feature.append': perm.canAppend && featureEnabled(user, project, 'timeline.product_feature.append'),
    'task.read': featureEnabled(user, project, 'task.read'),
    'report.view': perm.canViewReports && featureEnabled(user, project, 'report.view'),
    'report.generate': perm.canGenerateReports && featureEnabled(user, project, 'report.generate'),
    'record.knowledge_experience.write': false,
    'record.knowledge_experience.read.mine': false,
    'timeline.knowledge_experience.read.all': false
  };
}

export function listFeatureFlags() {
  return db.prepare('SELECT key, scope, target_key, enabled, updated_by, updated_at FROM feature_flags ORDER BY key, scope, target_key').all();
}
