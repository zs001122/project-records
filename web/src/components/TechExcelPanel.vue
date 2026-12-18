<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../api.js';

const busy = ref(false);
const error = ref('');
const notice = ref('');
const file = ref(null);
const dryRun = ref(false);
const lastResult = ref(null);
const runs = ref([]);
const rules = ref(null);
const rulesText = ref('');
const ruleMode = ref('form');
const ruleForm = ref(null);
const bucketNamesText = ref('');
const doneStatusesText = ref('');

function fillRuleForm(source) {
  const value = JSON.parse(JSON.stringify(source));
  ruleForm.value = value;
  bucketNamesText.value = (value.buckets?.names || []).join('\n');
  doneStatusesText.value = (value.status?.doneStatuses || []).join('、');
  rulesText.value = JSON.stringify(value, null, 2);
}
function currentRulePayload() {
  if (ruleMode.value === 'json') return JSON.parse(rulesText.value);
  const payload = JSON.parse(JSON.stringify(ruleForm.value || {}));
  payload.buckets = {
    ...(payload.buckets || {}),
    names: bucketNamesText.value.split('\n').map(name => name.trim()).filter(Boolean)
  };
  payload.status = {
    ...(payload.status || {}),
    doneStatuses: doneStatusesText.value.split(/[、,，;；]/).map(name => name.trim()).filter(Boolean)
  };
  return payload;
}
const aliases = ref([]);
const users = ref([]);
const aliasSelection = ref({});
const aliasKeyword = ref('');
const aliasOnlyRelevant = ref(true);
const selectedRun = ref(null);
const preprocessRows = ref([]);
const preprocessTotal = ref(0);
const preprocessLoading = ref(false);

const visibleAliases = computed(() => {
  const keyword = aliasKeyword.value.trim().toLowerCase();
  return aliases.value
    .filter(alias => !aliasOnlyRelevant.value || alias.taskCount > 0 || alias.note.includes('离职'))
    .filter(alias => !keyword || alias.raw_name.toLowerCase().includes(keyword))
    .sort((a, b) => b.taskCount - a.taskCount || a.raw_name.localeCompare(b.raw_name, 'zh-Hans-CN'));
});
const pendingAliasCount = computed(() => aliases.value.filter(alias => !alias.user_id).length);
const previewFields = value => Object.entries(value || {}).slice(0, 5)
  .map(([key, field]) => `${key}=${String(field ?? '').replace(/\s+/g, ' ').slice(0, 28)}`)
  .join(' · ');

const summary = computed(() => {
  const result = lastResult.value;
  if (!result) return '';
  if (result.duplicated) return result.message;
  const tasks = result.dryRun ? result.tasks : result.inserted + result.updated;
  const skipped = result.dryRun ? result.skipped.length : result.skippedCount;
  const preprocess = result.preprocessStats;
  const preprocessText = preprocess ? `，预处理通过 ${preprocess.accepted} 条，警告 ${preprocess.warnings} 条` : '';
  return `${result.dryRun ? '试运行' : '导入'}：任务 ${tasks} 条（新增 ${result.dryRun ? '—' : result.inserted} / 更新 ${result.dryRun ? '—' : result.updated}），项目 ${result.dryRun ? '—' : `新增 ${result.projectInserted} / 更新 ${result.projectUpdated}`}，跳过 ${skipped} 条${preprocessText}，未匹配姓名 ${result.unmatchedAssignees.length} 个，规则版本 ${result.rulesVersion}`;
});
const skippedBuckets = computed(() => {
  const groups = new Map();
  for (const item of lastResult.value?.skipped || []) {
    const key = item.reason === 'department_bucket'
      ? '部门桶'
      : item.reason === 'out_of_window'
        ? '导入窗口外'
        : item.reason === 'preprocess_error'
          ? '预处理拒绝'
          : '其他跳过';
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(item.projectCode);
  }
  return [...groups.entries()].map(([label, codes]) => `${label}：${codes.size} 个项目编码`).join('；');
});

async function load() {
  busy.value = true; error.value = '';
  try {
    const [runData, ruleData, aliasData] = await Promise.all([
      api.techExcelRuns(),
      api.techExcelRules(),
      api.techExcelAliases()
    ]);
    runs.value = runData.runs;
    rules.value = ruleData;
    fillRuleForm(ruleData.rules);
    aliases.value = aliasData.aliases;
    users.value = aliasData.users;
  } catch (e) { error.value = e.message; }
  finally { busy.value = false; }
}
onMounted(load);

function onFile(event) {
  file.value = event.target.files?.[0] || null;
  lastResult.value = null;
}

async function runImport(force = false) {
  if (!file.value) { error.value = '请先选择 techexcel 导出的 CSV 文件'; return; }
  busy.value = true; error.value = ''; notice.value = '';
  try {
    const result = await api.importTechExcel(file.value, { force, dryRun: dryRun.value });
    lastResult.value = result;
    if (!result.dryRun) {
      notice.value = result.duplicated ? result.message : '导入完成，任务与项目已更新。';
      await load();
    }
  } catch (e) { error.value = e.message; }
  finally { busy.value = false; }
}

async function inspectPreprocess(run) {
  selectedRun.value = run;
  preprocessRows.value = [];
  preprocessTotal.value = 0;
  preprocessLoading.value = true;
  try {
    const result = await api.techExcelPreprocessRows(run.id, { pageSize: 50 });
    preprocessRows.value = result.rows;
    preprocessTotal.value = result.total;
  } catch (e) { error.value = e.message; }
  finally { preprocessLoading.value = false; }
}

function closePreprocess() {
  selectedRun.value = null;
  preprocessRows.value = [];
  preprocessTotal.value = 0;
}

async function saveRules() {
  let parsed;
  try { parsed = currentRulePayload(); } catch (e) { error.value = `规则解析失败：${e.message}`; return; }
  busy.value = true; error.value = ''; notice.value = '';
  try {
    const saved = await api.updateTechExcelRules(parsed);
    notice.value = `规则已保存，版本 ${saved.version}。调整前导入的记录仍保留当时的规则版本。`;
    await load();
  } catch (e) { error.value = e.message; }
  finally { busy.value = false; }
}

function resetRules() {
  fillRuleForm(rules.value?.defaults || {});
  notice.value = '已填入代码默认值，保存后覆盖库内配置。';
}

async function saveAlias(alias) {
  const selected = aliasSelection.value[alias.raw_name];
  const userId = selected === undefined ? (alias.user_id || '') : selected;
  busy.value = true; error.value = ''; notice.value = '';
  try {
    const result = await api.updateTechExcelAlias(alias.raw_name, userId || null);
    notice.value = `「${alias.raw_name}」${userId ? '已映射到平台用户' : '已标记为不映射'}${result.updatedTasks ? `，回填 ${result.updatedTasks} 条任务` : ''}。`; 
    await load();
  } catch (e) { error.value = e.message; }
  finally { busy.value = false; }
}

const formatTime = value => value ? new Date(value).toLocaleString('zh-CN') : '—';
</script>

<template>
  <div class="techexcel-page">
    <div v-if="error" class="inline-error">{{ error }}</div>
    <div v-if="notice" class="inline-success">{{ notice }}</div>

    <section class="panel">
      <div class="panel-head">
        <div>
          <div class="section-eyebrow">TECHEXCEL IMPORT</div>
          <h2>导入项目与任务</h2>
          <p class="muted">上传 IT 侧导出的「项目任务关系_按项目任务去重.csv」。源数据结构固定，清洗与重构规则可在下方调整；同一文件默认不重复导入。</p>
        </div>
      </div>
      <div class="import-row">
        <input type="file" accept=".csv,text/csv" @change="onFile" />
        <label class="inline-check"><input v-model="dryRun" type="checkbox" /> 只试运行，不写库</label>
        <button class="btn btn-primary" :disabled="busy || !file" @click="runImport(false)">{{ busy ? '处理中…' : '导入' }}</button>
        <button class="btn btn-ghost" :disabled="busy || !file" @click="runImport(true)">强制重放</button>
      </div>
      <div v-if="summary" class="import-summary">
        <strong>{{ summary }}</strong>
        <span v-if="skippedBuckets">{{ skippedBuckets }}</span>
        <span v-if="lastResult?.sourceColumns?.length">源字段 {{ lastResult.sourceColumns.length }} 个<span v-if="lastResult.extraColumns?.length">，发现新增源字段：{{ lastResult.extraColumns.join('、') }}</span></span>
      </div>
      <div v-if="lastResult?.unmatchedAssignees?.length" class="unmatched-list">
        <span class="muted">未匹配姓名：</span>
        <span v-for="item in lastResult.unmatchedAssignees.slice(0, 20)" :key="item.rawName" class="tag tag-gray">{{ item.rawName }}</span>
        <span v-if="lastResult.unmatchedAssignees.length > 20" class="muted">等 {{ lastResult.unmatchedAssignees.length }} 个</span>
      </div>
    </section>

    <section v-if="selectedRun" class="panel">
      <div class="panel-head">
        <div>
          <div class="section-eyebrow">PREPROCESS AUDIT</div>
          <h2>原始行与预处理结果</h2>
          <p class="muted">批次 #{{ selectedRun.id }} · {{ selectedRun.input_file }} · 原始字段保留，后续字段确认后可在规则中映射。</p>
        </div>
        <div class="panel-head-actions">
          <span class="count-badge">{{ preprocessTotal }} 行</span>
          <button class="btn btn-mini btn-ghost" @click="closePreprocess">关闭</button>
        </div>
      </div>
      <div v-if="preprocessLoading" class="empty-inline">正在加载预处理留痕…</div>
      <div v-else-if="!preprocessRows.length" class="empty-inline">该批次没有预处理留痕，可能是试运行或旧版本导入。</div>
      <div v-else class="preprocess-table-wrap">
        <table class="tx-table preprocess-table">
          <thead><tr><th>源行</th><th>状态</th><th>原始字段预览</th><th>规范化字段预览</th><th>校验信息</th></tr></thead>
          <tbody>
            <tr v-for="row in preprocessRows" :key="row.rowNumber">
              <td>#{{ row.rowNumber }}</td>
              <td><span :class="['tag', row.status === 'accepted' ? 'tag-green' : row.status === 'warning' ? 'tag-amber' : 'tag-danger']">{{ row.status === 'accepted' ? '通过' : row.status === 'warning' ? '警告' : '拒绝' }}</span></td>
              <td class="preprocess-preview">{{ previewFields(row.source) }}</td>
              <td class="preprocess-preview">{{ previewFields(row.normalized) }}</td>
              <td class="preprocess-preview">{{ [...row.errors, ...row.warnings].map(item => item.field + '：' + item.message).join('；') || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <div>
          <div class="section-eyebrow">SYNC RUNS</div>
          <h2>导入记录</h2>
          <p class="muted">每次导入的文件哈希、规则版本和写入结果。</p>
        </div>
        <span class="count-badge">{{ runs.length }} 次</span>
      </div>
      <div v-if="!runs.length" class="empty-inline">还没有导入记录。</div>
      <table v-else class="tx-table">
        <thead><tr><th>时间</th><th>文件</th><th>规则</th><th>项目</th><th>任务</th><th>跳过</th><th>预处理</th><th>状态</th><th></th></tr></thead>
        <tbody>
          <tr v-for="run in runs" :key="run.id">
            <td>{{ formatTime(run.finished_at || run.started_at) }}</td>
            <td class="cell-file">{{ run.input_file }}</td>
            <td>v{{ run.rules_version }} / p{{ run.preprocess_version || 1 }}</td>
            <td>+{{ run.project_inserted || 0 }} / {{ run.project_updated || 0 }}</td>
            <td>+{{ run.inserted }} / {{ run.updated }}</td>
            <td>{{ run.skipped }}</td>
            <td>逐行留痕 <small class="run-subnote">未匹配 {{ run.unmatched_assignees.length }}</small></td>
            <td><span :class="['tag', run.status === 'success' ? 'tag-green' : 'tag-danger']">{{ run.status === 'success' ? '成功' : '失败' }}</span></td>
            <td class="cell-action"><button class="btn btn-mini" @click.stop="inspectPreprocess(run)">查看</button></td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="panel">
      <div class="panel-head">
        <div>
          <div class="section-eyebrow">PROCESS RULES</div>
          <h2>处理规则</h2>
          <p class="muted">当前版本 v{{ rules?.version }}。源数据结构固定，项目规划调整时只改这些规则，不改代码。</p>
        </div>
        <button class="btn btn-mini" @click="resetRules">填入默认值</button>
      </div>
      <ul v-if="rules" class="rule-notes">
        <li v-for="(text, key) in rules.sections" :key="key"><strong>{{ key }}</strong>：{{ text }}</li>
      </ul>
      <div class="rule-mode">
        <div class="ui-segmented">
          <button :class="{ active: ruleMode === 'form' }" @click="ruleMode = 'form'">分区表单</button>
          <button :class="{ active: ruleMode === 'json' }" @click="ruleMode = 'json'">高级 JSON</button>
        </div>
      </div>
      <div v-if="ruleMode === 'form' && ruleForm" class="rule-form">
        <div class="rule-group">
          <h4>编码与分类</h4>
          <label class="inline-check"><input v-model="ruleForm.code.trim" type="checkbox" /> 编码去空格</label>
          <label class="inline-check"><input v-model="ruleForm.code.uppercase" type="checkbox" /> 编码统一大写（保留 1K2235(a) 这类后缀）</label>
          <label class="inline-check"><input v-model="ruleForm.category.stripIndexPrefix" type="checkbox" /> 任务分类去掉「1、」序号前缀</label>
        </div>
        <div class="rule-group">
          <h4>部门桶</h4>
          <label class="field-label">处理方式
            <select v-model="ruleForm.buckets.mode">
              <option value="skip">跳过，不创建项目</option>
              <option value="import">作为项目导入</option>
            </select>
          </label>
          <label class="inline-check"><input v-model="ruleForm.buckets.skipNonAscii" type="checkbox" /> 非编码名称（含中文或空格）也按部门桶处理</label>
          <label class="field-label">部门桶名单（每行一个）
            <textarea v-model="bucketNamesText" rows="6"></textarea>
          </label>
        </div>
        <div class="rule-group">
          <h4>导入窗口与状态</h4>
          <label class="field-label">只导入该日期之后有工时记录的任务
            <input v-model="ruleForm.window.from" type="date" />
          </label>
          <label class="inline-check"><input v-model="ruleForm.window.includeUnfinished" type="checkbox" /> 未完成的任务不受窗口限制</label>
          <label class="field-label">视为已完成的状态（用「、」分隔）
            <input v-model="doneStatusesText" placeholder="任务完成" />
          </label>
        </div>
        <div class="rule-group">
          <h4>负责人</h4>
          <label class="field-label">离职姓名识别关键字
            <input v-model="ruleForm.assignee.resignedKeyword" placeholder="离职" />
          </label>
          <p class="muted">姓名先查「姓名映射」，再按平台用户显示名精确匹配；匹配不到只保留姓名快照。</p>
        </div>
      </div>
      <textarea v-else v-model="rulesText" class="rules-editor" rows="14" spellcheck="false"></textarea>
      <div class="rule-actions">
        <span class="muted">保存后版本递增，历史导入记录仍保留当时的规则版本。</span>
        <button class="btn btn-primary" :disabled="busy" @click="saveRules">保存规则</button>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <div>
          <div class="section-eyebrow">NAME ALIASES</div>
          <h2>负责人姓名映射</h2>
          <p class="muted">techexcel 只有中文姓名；未匹配或标注离职的姓名在这里处理，指定用户后回填已有任务。</p>
        </div>
        <span class="count-badge">{{ aliases.length }} 个</span>
      </div>
      <div class="alias-toolbar">
        <input v-model="aliasKeyword" placeholder="搜索姓名" autocomplete="off" />
        <label class="inline-check"><input v-model="aliasOnlyRelevant" type="checkbox" /> 只看有任务或标注离职的姓名</label>
        <span class="muted">{{ visibleAliases.length }} / {{ aliases.length }} 个，未处理 {{ pendingAliasCount }} 个</span>
      </div>
      <div v-if="!visibleAliases.length" class="empty-inline">没有需要处理的姓名。</div>
      <table v-else class="tx-table">
        <thead><tr><th>姓名</th><th>任务数</th><th>说明</th><th>映射到平台用户</th><th></th></tr></thead>
        <tbody>
          <tr v-for="alias in visibleAliases" :key="alias.raw_name">
            <td>{{ alias.raw_name }}</td>
            <td>{{ alias.taskCount }}</td>
            <td class="muted">{{ alias.note || '—' }}</td>
            <td>
              <select v-model="aliasSelection[alias.raw_name]">
                <option :value="''">不映射</option>
                <option v-for="user in users" :key="user.id" :value="user.id">{{ user.name }}</option>
              </select>
            </td>
            <td class="cell-action"><button class="btn btn-mini" :disabled="busy" @click="saveAlias(alias)">保存</button></td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>

<style scoped>
.techexcel-page { display: flex; flex-direction: column; gap: 20px; }
.import-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.import-row input[type="file"] { flex: 1 1 240px; min-height: 38px; padding: 6px 9px; border: 1px dashed #c9d5e8; border-radius: 9px; background: #fbfcfe; font-size: 12px; }
.inline-check { display: inline-flex; align-items: center; gap: 6px; color: #5f6f87; font-size: 12px; }
.import-summary { display: flex; flex-direction: column; gap: 4px; margin-top: 12px; padding: 11px 13px; border-radius: 10px; background: #f6f9ff; color: #3e5d99; font-size: 12px; }
.import-summary span { color: var(--muted); font-size: 11px; }
.unmatched-list { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; font-size: 12px; }
.alias-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 12px; }
.alias-toolbar input { min-height: 34px; padding: 6px 10px; border: 1px solid #dce3ed; border-radius: 9px; background: #fff; color: var(--ink); font-size: 12px; }
.tx-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.tx-table th { padding: 8px 9px; border-bottom: 1px solid #e6ebf3; color: #6b7b93; font-weight: 650; text-align: left; white-space: nowrap; }
.tx-table td { padding: 9px; border-bottom: 1px solid #f0f3f8; color: #40506a; vertical-align: middle; }
.tx-table select { min-height: 32px; padding: 4px 8px; border: 1px solid #dce3ed; border-radius: 8px; background: #fff; color: var(--ink); }
.cell-file { max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cell-action { text-align: right; }
.run-subnote { display: block; color: var(--faint); font-size: 10px; }
.preprocess-table-wrap { overflow-x: auto; }
.preprocess-table { min-width: 980px; }
.preprocess-preview { max-width: 360px; color: #60708a; font-size: 11px; line-height: 1.6; }
.rule-notes { margin: 0 0 12px; padding-left: 18px; color: #5f6f87; font-size: 11px; line-height: 1.7; }
.rule-mode { margin-bottom: 14px; }
.rule-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.rule-group { padding: 14px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface-muted); }
.rule-group h4 { margin: 0 0 10px; color: #42536d; font-size: 13px; }
.rule-group .inline-check { display: flex; margin-bottom: 8px; }
.rule-group .field-label { margin-bottom: 10px; }
.rule-group textarea, .rule-group input[type="date"], .rule-group input:not([type="checkbox"]), .rule-group select { width: 100%; min-height: 34px; padding: 6px 9px; border: 1px solid var(--line-strong); border-radius: 8px; background: #fff; color: var(--ink); font-size: 12px; }
@media (max-width: 900px) { .rule-form { grid-template-columns: 1fr; } }
.rules-editor { width: 100%; padding: 11px 13px; border: 1px solid #dce3ed; border-radius: 10px; background: #fbfcfe; color: #33445f; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.55; }
.rule-actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 12px; }
</style>
