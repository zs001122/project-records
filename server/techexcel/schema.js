// techexcel 源数据契约：TechExcel DS1201 库视图 dbo.view_new_EngineerLook_TD 的导出文件。
// 源数据结构默认固定：只有导出文件的列结构变化时才改这里，业务规则统一放在 rules.js。
// 导出文件有两种，平台只采用「按项目任务去重」那份（多 明细行数 一列）。

export const SOURCE_COLUMNS = [
  { key: '项目代码ID', type: 'text', required: true, note: '项目编码，与 BugID 组合唯一；部门桶也出现在这一列' },
  { key: '项目代码名称', type: 'text', required: true, note: '原始全名，含负责人与立项状态' },
  { key: 'BugID', type: 'text', required: true, note: 'techexcel 任务号；底层表中不全局唯一，必须与项目编码组合' },
  { key: '任务标题', type: 'text', required: true, note: '非空' },
  { key: '任务分类', type: 'text', required: true, note: '带「1、」序号前缀，如 1、项目任务' },
  { key: '任务状态', type: 'text', required: true, note: '原值，任务完成 视为已完成' },
  { key: '任务负责人', type: 'text', required: true, note: '中文姓名，多人用「、」合并' },
  { key: '任务创建人', type: 'text', required: true, note: '暂不存储' },
  { key: 'BugCurrentOA', type: 'text', required: true, note: 'OA 工号，不是 Casdoor 账号，暂不存储' },
  { key: 'oldCurrentOA', type: 'text', required: true, note: '旧工号，暂不存储' },
  { key: '岗位', type: 'text', required: true, note: '暂不存储' },
  { key: '部门', type: 'text', required: true, note: '暂不存储' },
  { key: '组别', type: 'text', required: true, note: '暂不存储' },
  { key: '对应事业部', type: 'text', required: true, note: '可空' },
  { key: '优先级', type: 'text', required: true, note: '混有 1/2/正常维护/stop/空值，原值存储' },
  { key: '所属里程碑', type: 'text', required: true, note: '可空' },
  { key: '里程碑阶段', type: 'text', required: true, note: '可空' },
  { key: '计划开始时间', type: 'text', required: true, note: '日期' },
  { key: '计划完成时间', type: 'text', required: true, note: '日期' },
  { key: '实际完成时间', type: 'text', required: true, note: '日期' },
  { key: '预计工时(h)', type: 'text', required: true, note: '数值' },
  { key: '总花费工时(h)', type: 'text', required: true, note: '数值，多人已求和' },
  { key: '最早操作工时时间', type: 'text', required: true, note: '时间戳，暂不作为导入条件' },
  { key: '最晚操作工时时间', type: 'text', required: true, note: '时间戳，增量判断与导入窗口依据' },
  { key: '系统标识', type: 'text', required: true, note: '全部为新系统，暂不存储' },
  { key: '明细行数', type: 'number', required: false, note: '仅去重文件有；原始明细文件没有这一列' }
];

export const SOURCE_COLUMN_KEYS = SOURCE_COLUMNS.map(column => column.key);
export const REQUIRED_COLUMNS = SOURCE_COLUMNS.filter(column => column.required).map(column => column.key);

// 只检查必需列是否存在；多余列忽略，缺少必需列时整批拒绝。
export function inspectHeader(header) {
  const present = new Set(header);
  const missing = REQUIRED_COLUMNS.filter(key => !present.has(key));
  const extra = header.filter(key => key && !SOURCE_COLUMN_KEYS.includes(key));
  return { missing, extra };
}
