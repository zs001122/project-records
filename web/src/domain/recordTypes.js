// 记录类型注册表：KB-20 扩展类型时在这里加条目，筛选器、徽章、表单共用。
export const RECORD_TYPES = [
  { key: 'product_feature', label: '产品特征', tone: 'blue', enabled: true },
  { key: 'decision', label: '设计决策', tone: 'purple', enabled: false },
  { key: 'issue', label: '问题与处理', tone: 'amber', enabled: false },
  { key: 'test_result', label: '测试结果', tone: 'green', enabled: false },
  { key: 'review_note', label: '评审结论', tone: 'blue', enabled: false },
  { key: 'change_note', label: '设计变更', tone: 'amber', enabled: false },
  { key: 'knowledge_experience', label: '知识经验', tone: 'gray', enabled: false }
];

export const recordTypeLabel = key => RECORD_TYPES.find(item => item.key === key)?.label || key;
export const recordTypeTone = key => RECORD_TYPES.find(item => item.key === key)?.tone || 'gray';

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
