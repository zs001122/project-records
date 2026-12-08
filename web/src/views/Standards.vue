<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { api } from '../api.js';
import UiToolbar from '../components/ui/UiToolbar.vue';
import UiBadge from '../components/ui/UiBadge.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import UiModal from '../components/ui/UiModal.vue';
import AppIcon from '../components/ui/AppIcon.vue';
import { toastError, toastSuccess } from '../domain/toast.js';

const props = defineProps({ ctx: { type: Object, required: true } });
const canManage = computed(() => !!props.ctx.features?.['admin.project.manage']);
const standards = ref([]);
const categories = ref([]);
const selected = ref(null);
const selectedCode = ref('');
const loading = ref(false);
const detailLoading = ref(false);
const error = ref('');
const filters = reactive({ q: '', category: '', status: 'active' });
const modal = ref('');
const saving = ref(false);
const standardForm = reactive({ code: '', name: '', category: '', description: '', version: 'V1.0', currentVersion: '', status: 'active', clauseNo: '1', title: '', content: '' });
const versionForm = reactive({ version: '', note: '', makeCurrent: true, content: '## 1 条款标题\n条款内容' });
const clauseForm = reactive({ clauseNo: '', title: '', content: '', sortOrder: 0, originalNo: '' });
const importForm = reactive({ code: '', name: '', category: '', version: '', note: '', format: 'markdown', content: '', makeCurrent: true, fileName: '' });
let searchTimer;

async function loadList() {
  loading.value = true; error.value = '';
  try {
    const data = await api.standards(filters);
    standards.value = data.standards;
    categories.value = data.categories;
    if (selectedCode.value && !standards.value.some(item => item.code === selectedCode.value)) {
      selectedCode.value = ''; selected.value = null;
    }
  } catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
async function openStandard(code, version = '') {
  selectedCode.value = code; detailLoading.value = true; error.value = '';
  try { selected.value = await api.standard(code, version); }
  catch (e) { error.value = e.message; }
  finally { detailLoading.value = false; }
}
async function reload() {
  await loadList();
  if (selectedCode.value) await openStandard(selectedCode.value);
}
function showCreate() {
  selected.value = null;
  selectedCode.value = '';
  Object.assign(standardForm, { code: '', name: '', category: '', description: '', version: 'V1.0', currentVersion: '', status: 'active', clauseNo: '1', title: '', content: '' });
  modal.value = 'standard';
}
function showEdit() {
  if (!selected.value) return;
  Object.assign(standardForm, {
    code: selected.value.code, name: selected.value.name, category: selected.value.category,
    description: selected.value.description, version: '', currentVersion: selected.value.currentVersion,
    status: selected.value.status, clauseNo: '', title: '', content: ''
  });
  modal.value = 'standard';
}
function showVersion() {
  Object.assign(versionForm, { version: nextVersion(), note: '', makeCurrent: true, content: '## 1 条款标题\n条款内容' });
  modal.value = 'version';
}
function nextVersion() {
  const match = /^(.*?)(\d+)$/.exec(selected.value?.currentVersion || '');
  return match ? `${match[1]}${Number(match[2]) + 1}` : `${selected.value?.currentVersion || 'V1.0'}.1`;
}
function parseMarkdown(content) {
  const clauses = [];
  let current = null;
  const flush = () => { if (current) clauses.push({ ...current, content: current.lines.join('\n').trim() }); };
  for (const line of String(content).split(/\r?\n/)) {
    const match = /^#{1,6}\s+([^\s]+)\s*(.*)$/.exec(line.trim());
    if (match) { flush(); current = { clauseNo: match[1], title: match[2].trim(), lines: [] }; }
    else if (current) current.lines.push(line);
  }
  flush();
  if (!clauses.length || clauses.some(item => !item.content)) throw new Error('每条条款请以「## 条款编号 标题」开头，并填写条款内容');
  return clauses.map((item, index) => ({ clauseNo: item.clauseNo, title: item.title, content: item.content, sortOrder: (index + 1) * 10 }));
}
async function saveStandard() {
  saving.value = true;
  try {
    if (selected.value && standardForm.code === selected.value.code) {
      await api.updateStandard(standardForm.code, {
        name: standardForm.name, category: standardForm.category, description: standardForm.description,
        currentVersion: standardForm.currentVersion, status: standardForm.status
      });
      toastSuccess('标准信息已更新');
    } else {
      await api.createStandard({
        code: standardForm.code, name: standardForm.name, category: standardForm.category,
        description: standardForm.description, version: standardForm.version,
        clauses: [{ clauseNo: standardForm.clauseNo, title: standardForm.title, content: standardForm.content, sortOrder: 10 }]
      });
      selectedCode.value = standardForm.code.toUpperCase();
      toastSuccess('标准与首个版本已创建');
    }
    modal.value = ''; await reload();
  } catch (e) { toastError(e.message); }
  finally { saving.value = false; }
}
async function saveVersion() {
  saving.value = true;
  try {
    await api.createStandardVersion(selected.value.code, {
      version: versionForm.version, note: versionForm.note, makeCurrent: versionForm.makeCurrent,
      clauses: parseMarkdown(versionForm.content)
    });
    toastSuccess(`版本 ${versionForm.version} 已创建，旧版本条款保持不变`);
    modal.value = ''; await reload();
  } catch (e) { toastError(e.message); }
  finally { saving.value = false; }
}
function showClause(clause = null) {
  Object.assign(clauseForm, clause ? {
    clauseNo: clause.clauseNo, originalNo: clause.clauseNo, title: clause.title,
    content: clause.content, sortOrder: clause.sortOrder
  } : { clauseNo: '', originalNo: '', title: '', content: '', sortOrder: (selected.value.clauses.length + 1) * 10 });
  modal.value = 'clause';
}
async function saveClause() {
  saving.value = true;
  try {
    await api.saveStandardClause(selected.value.code, selected.value.selectedVersion, clauseForm.clauseNo, {
      title: clauseForm.title, content: clauseForm.content, sortOrder: clauseForm.sortOrder
    });
    toastSuccess(clauseForm.originalNo ? '条款已更新' : '条款已新增');
    modal.value = ''; await openStandard(selected.value.code, selected.value.selectedVersion); await loadList();
  } catch (e) { toastError(e.message); }
  finally { saving.value = false; }
}
function showImport() {
  Object.assign(importForm, {
    code: selected.value?.code || '', name: selected.value?.name || '', category: selected.value?.category || '',
    version: selected.value ? nextVersion() : 'V1.0', note: '', format: 'markdown', content: '', makeCurrent: true, fileName: ''
  });
  modal.value = 'import';
}
async function readImportFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  importForm.fileName = file.name;
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.xlsx')) {
    importForm.format = 'xlsx';
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    importForm.content = btoa(binary);
  } else {
    importForm.format = lowerName.endsWith('.csv') ? 'csv' : 'markdown';
    importForm.content = await file.text();
  }
}
async function saveImport() {
  saving.value = true;
  try {
    await api.importStandard({
      code: importForm.code, name: importForm.name, category: importForm.category,
      version: importForm.version, note: importForm.note, format: importForm.format,
      content: importForm.content, makeCurrent: importForm.makeCurrent
    });
    selectedCode.value = importForm.code.toUpperCase();
    toastSuccess('批量导入完成，已生成独立版本');
    modal.value = ''; await reload();
  } catch (e) { toastError(e.message); }
  finally { saving.value = false; }
}
watch(() => [filters.q, filters.category, filters.status], () => {
  clearTimeout(searchTimer); searchTimer = setTimeout(loadList, 250);
});
onMounted(loadList);
onBeforeUnmount(() => clearTimeout(searchTimer));
</script>

<template>
  <div class="standards-page">
    <div class="page-heading">
      <div>
        <h2>评审标准库</h2>
        <p>标准按版本保存条款，记录引用精确到「标准编码@版本:条款号」，历史引用不受新版本影响。</p>
      </div>
      <div class="heading-actions" v-if="canManage">
        <button class="btn btn-secondary" @click="showImport"><AppIcon name="upload" :size="14" /> 批量导入</button>
        <button class="btn btn-primary" @click="showCreate"><AppIcon name="plus" :size="14" /> 新建标准</button>
      </div>
    </div>

    <UiToolbar :search="filters.q" placeholder="搜索标准编码、名称或条款内容" @update:search="filters.q = $event">
      <template #filters>
        <select v-model="filters.category"><option value="">全部分类</option><option v-for="item in categories" :key="item">{{ item }}</option></select>
        <select v-if="canManage" v-model="filters.status"><option value="active">启用中</option><option value="disabled">已停用</option><option value="all">全部状态</option></select>
      </template>
    </UiToolbar>
    <div v-if="error" class="inline-error">{{ error }}</div>

    <div class="standards-layout">
      <section class="panel standards-catalog">
        <div class="panel-head"><h3>标准目录</h3><UiBadge tone="gray">{{ standards.length }} 份</UiBadge></div>
        <div v-if="loading" class="state-box">正在加载标准…</div>
        <UiEmptyState v-else-if="!standards.length" icon="book" title="暂无标准" description="管理员可新建标准，或通过 Markdown / Excel CSV 批量导入。" />
        <button v-for="item in standards" :key="item.code" :class="['standard-catalog-item', { active: selectedCode === item.code }]" @click="openStandard(item.code)">
          <span class="standard-code">{{ item.code }}</span>
          <strong>{{ item.name }}</strong>
          <span class="muted">{{ item.category || '未分类' }} · {{ item.currentVersion }} · {{ item.clauseCount }} 条</span>
          <UiBadge v-if="item.status !== 'active'" tone="amber">已停用</UiBadge>
        </button>
      </section>

      <section class="panel standard-detail">
        <div v-if="detailLoading" class="state-box">正在加载条款…</div>
        <UiEmptyState v-else-if="!selected" icon="book" title="选择一份标准" description="从左侧目录选择标准后查看版本与条款。" />
        <template v-else>
          <div class="standard-detail-head">
            <div>
              <div class="standard-title-line"><span class="standard-code">{{ selected.code }}</span><UiBadge :tone="selected.status === 'active' ? 'green' : 'amber'">{{ selected.status === 'active' ? '启用中' : '已停用' }}</UiBadge></div>
              <h2>{{ selected.name }}</h2>
              <p>{{ selected.description || '暂无标准说明' }}</p>
            </div>
            <div v-if="canManage" class="heading-actions">
              <button class="btn btn-secondary btn-mini" @click="showEdit">设置</button>
              <button class="btn btn-primary btn-mini" @click="showVersion">新增版本</button>
            </div>
          </div>
          <div class="standard-version-bar">
            <label>查看版本
              <select :value="selected.selectedVersion" @change="openStandard(selected.code, $event.target.value)">
                <option v-for="item in selected.versions" :key="item.version" :value="item.version">{{ item.version }} · {{ item.clauseCount }} 条{{ item.version === selected.currentVersion ? '（当前）' : '' }}</option>
              </select>
            </label>
            <span class="muted">当前使用：{{ selected.currentVersion }} · 共 {{ selected.versionCount }} 个版本</span>
            <button v-if="canManage" class="btn btn-mini" @click="showClause()"><AppIcon name="plus" :size="12" /> 新增条款</button>
          </div>
          <div class="standard-clause-list">
            <article v-for="clause in selected.clauses" :key="clause.clauseNo" class="standard-clause-card">
              <div class="standard-clause-no">{{ clause.clauseNo }}</div>
              <div class="standard-clause-content">
                <h3>{{ clause.title || '未命名条款' }}</h3>
                <p>{{ clause.content }}</p>
                <code>{{ selected.code }}@{{ selected.selectedVersion }}:{{ clause.clauseNo }}</code>
              </div>
              <button v-if="canManage" class="btn btn-ghost btn-mini" @click="showClause(clause)"><AppIcon name="edit" :size="12" /> 编辑</button>
            </article>
          </div>
        </template>
      </section>
    </div>

    <UiModal v-if="modal === 'standard'" :title="selected && standardForm.code === selected.code ? '标准设置' : '新建标准'" large @close="modal = ''">
      <div class="form-grid">
        <label>标准编码<input v-model="standardForm.code" :disabled="!!selected" placeholder="例如 HW-SCH" /></label>
        <label>标准名称<input v-model="standardForm.name" placeholder="例如 硬件原理图设计规范" /></label>
        <label>分类<input v-model="standardForm.category" placeholder="例如 硬件" /></label>
        <label v-if="selected">当前版本<select v-model="standardForm.currentVersion"><option v-for="item in selected.versions" :key="item.version">{{ item.version }}</option></select></label>
        <label v-else>首个版本<input v-model="standardForm.version" placeholder="V1.0" /></label>
        <label v-if="selected">状态<select v-model="standardForm.status"><option value="active">启用</option><option value="disabled">停用</option></select></label>
        <label class="form-span">说明<textarea v-model="standardForm.description" rows="2" /></label>
        <template v-if="!selected">
          <label>首条条款编号<input v-model="standardForm.clauseNo" placeholder="2.1" /></label>
          <label>条款标题<input v-model="standardForm.title" placeholder="电源入口保护" /></label>
          <label class="form-span">条款内容<textarea v-model="standardForm.content" rows="5" placeholder="填写首条条款内容；创建后可继续新增条款或批量导入新版本。" /></label>
        </template>
      </div>
      <template #footer><button class="btn btn-ghost" @click="modal = ''">取消</button><button class="btn btn-primary" :disabled="saving" @click="saveStandard">保存</button></template>
    </UiModal>

    <UiModal v-if="modal === 'version'" title="新增标准版本" large @close="modal = ''">
      <div class="form-grid">
        <label>新版本号<input v-model="versionForm.version" placeholder="V1.1" /></label>
        <label>版本说明<input v-model="versionForm.note" placeholder="本次修订内容" /></label>
        <label class="form-span checkbox-line"><input v-model="versionForm.makeCurrent" type="checkbox" /> 创建后设为当前版本</label>
        <label class="form-span">条款 Markdown<textarea v-model="versionForm.content" rows="14" spellcheck="false" /></label>
        <p class="form-span form-help">每条条款用「## 条款编号 标题」开头，下一行起为条款内容。新版本完整保存这些条款，不覆盖旧版本。</p>
      </div>
      <template #footer><button class="btn btn-ghost" @click="modal = ''">取消</button><button class="btn btn-primary" :disabled="saving" @click="saveVersion">创建版本</button></template>
    </UiModal>

    <UiModal v-if="modal === 'clause'" :title="clauseForm.originalNo ? '编辑条款' : '新增条款'" large @close="modal = ''">
      <div class="form-grid">
        <label>条款编号<input v-model="clauseForm.clauseNo" :disabled="!!clauseForm.originalNo" placeholder="2.1" /></label>
        <label>排序<input v-model.number="clauseForm.sortOrder" type="number" /></label>
        <label class="form-span">条款标题<input v-model="clauseForm.title" /></label>
        <label class="form-span">条款内容<textarea v-model="clauseForm.content" rows="8" /></label>
      </div>
      <template #footer><button class="btn btn-ghost" @click="modal = ''">取消</button><button class="btn btn-primary" :disabled="saving" @click="saveClause">保存条款</button></template>
    </UiModal>

    <UiModal v-if="modal === 'import'" title="批量导入标准条款" large @close="modal = ''">
      <div class="form-grid">
        <label>标准编码<input v-model="importForm.code" :disabled="!!selected" placeholder="HW-SCH" /></label>
        <label>标准名称<input v-model="importForm.name" :disabled="!!selected" /></label>
        <label>分类<input v-model="importForm.category" /></label>
        <label>导入为新版本<input v-model="importForm.version" placeholder="V1.1" /></label>
        <label class="form-span">选择文件<input type="file" accept=".md,.markdown,.csv,.xlsx" @change="readImportFile" /></label>
        <label class="form-span">或粘贴内容<textarea v-model="importForm.content" rows="12" spellcheck="false" placeholder="Markdown：## 2.1 条款标题&#10;条款内容&#10;&#10;CSV 表头：条款编号,条款标题,条款内容,排序" /></label>
        <label class="form-span checkbox-line"><input v-model="importForm.makeCurrent" type="checkbox" /> 导入后设为当前版本</label>
        <p class="form-span form-help">支持 Markdown、Excel 另存的 UTF-8 CSV，以及直接上传 .xlsx（读取第一个工作表，表头为「条款编号、条款标题、条款内容、排序」）。标准不存在时自动创建；已存在时新增版本，相同版本号会拒绝，绝不覆盖旧条款。</p>
      </div>
      <template #footer><button class="btn btn-ghost" @click="modal = ''">取消</button><button class="btn btn-primary" :disabled="saving || !importForm.content" @click="saveImport">开始导入</button></template>
    </UiModal>
  </div>
</template>

<style scoped>
.standards-page { display: grid; gap: 16px; }
.page-heading, .standard-detail-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.page-heading h2, .standard-detail-head h2 { margin: 0 0 5px; }
.page-heading p, .standard-detail-head p { margin: 0; color: var(--muted); }
.heading-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.standards-layout { display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: 16px; align-items: start; }
.standards-catalog { max-height: calc(100vh - 250px); overflow: auto; padding: 10px; }
.standard-catalog-item { position: relative; display: grid; gap: 3px; width: 100%; padding: 12px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--ink); text-align: left; cursor: pointer; }
.standard-catalog-item:hover { background: #f5f8fd; }
.standard-catalog-item.active { border-color: #c7d5f5; background: #eef4ff; }
.standard-catalog-item .muted { font-size: 11px; }
.standard-code { color: #3563c9; font-family: ui-monospace, monospace; font-size: 12px; font-weight: 700; letter-spacing: .03em; }
.standard-detail { min-width: 0; padding: 20px; }
.standard-title-line { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.standard-version-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin: 18px 0 12px; padding: 10px 12px; border-radius: 9px; background: #f6f8fc; font-size: 12px; }
.standard-version-bar label { display: flex; align-items: center; gap: 8px; }
.standard-version-bar select { min-height: 32px; padding: 4px 8px; border: 1px solid #dce3ed; border-radius: 7px; background: #fff; }
.standard-clause-list { display: grid; gap: 10px; }
.standard-clause-card { display: grid; grid-template-columns: 70px minmax(0, 1fr) auto; gap: 14px; padding: 16px; border: 1px solid var(--line); border-radius: 10px; }
.standard-clause-no { color: #315fb8; font-family: ui-monospace, monospace; font-size: 18px; font-weight: 700; }
.standard-clause-content h3 { margin: 0 0 7px; font-size: 14px; }
.standard-clause-content p { margin: 0 0 9px; white-space: pre-wrap; line-height: 1.75; }
.standard-clause-content code { color: var(--muted); font-size: 10px; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.form-grid label { display: grid; gap: 5px; color: var(--ink); font-size: 12px; }
.form-grid input:not([type='checkbox']), .form-grid select, .form-grid textarea { width: 100%; padding: 8px 10px; border: 1px solid #dce3ed; border-radius: 8px; background: #fff; color: var(--ink); }
.form-span { grid-column: 1 / -1; }
.checkbox-line { display: flex !important; align-items: center; grid-template-columns: auto 1fr; }
.form-help { margin: 0; color: var(--muted); font-size: 11px; line-height: 1.7; }
@media (max-width: 900px) { .standards-layout { grid-template-columns: 1fr; } .standards-catalog { max-height: 320px; } }
@media (max-width: 640px) { .page-heading, .standard-detail-head { flex-direction: column; } .form-grid { grid-template-columns: 1fr; } .standard-clause-card { grid-template-columns: 52px minmax(0, 1fr); } .standard-clause-card > button { grid-column: 2; justify-self: start; } }
</style>
