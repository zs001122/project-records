// 记录类型注册表：KB-20 已开放六类；知识经验归阶段 3，保持关闭。
export const RECORD_TYPES = [
  { key: 'product_feature', label: '产品特征', tone: 'blue', enabled: true },
  { key: 'decision', label: '设计决策', tone: 'purple', enabled: true },
  { key: 'issue', label: '问题与处理', tone: 'amber', enabled: true },
  { key: 'test_result', label: '测试结果', tone: 'green', enabled: true },
  { key: 'review_note', label: '评审结论', tone: 'blue', enabled: true },
  { key: 'change_note', label: '设计变更', tone: 'amber', enabled: true },
  { key: 'knowledge_experience', label: '知识经验', tone: 'gray', enabled: false }
];

export const recordTypeLabel = key => RECORD_TYPES.find(item => item.key === key)?.label || key;
export const recordTypeTone = key => RECORD_TYPES.find(item => item.key === key)?.tone || 'gray';

// 可写类型：受项目功能开关 record.<type>.write 控制；可读类型：读开关任一开放即可
export const writableRecordTypes = project => RECORD_TYPES.filter(type =>
  type.enabled && project?.features?.[`record.${type.key}.write`]);
export const readableRecordTypes = project => RECORD_TYPES.filter(type =>
  project?.features?.[`timeline.${type.key}.read.all`] || project?.features?.[`record.${type.key}.read.mine`]);
export const anyTypeWritable = project => writableRecordTypes(project).length > 0;
export const anyTimelineReadable = project => RECORD_TYPES.some(type =>
  project?.features?.[`timeline.${type.key}.read.all`]);
export const anyTypeReadableMine = project => RECORD_TYPES.some(type =>
  project?.features?.[`record.${type.key}.read.mine`]);

// 任务状态 → 徽章色（techexcel 原值保留，只映射展示色）
export function taskStatusTone(status) {
  const value = String(status || '');
  if (value === '任务完成') return 'green';
  if (value === '挂起') return 'amber';
  if (/审核|审批/.test(value)) return 'purple';
  if (/执行中|新任务/.test(value)) return 'blue';
  return 'gray';
}

export const OWNER_SECTION_LABELS = {
  software: '软件',
  hardware: '硬件',
  structure: '结构',
  id: 'ID',
  manager: '项目经理',
  product: '产品经理'
};
