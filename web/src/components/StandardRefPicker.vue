<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  initialDetails: { type: Array, default: () => [] }
});
const emit = defineEmits(['update:modelValue']);

const standards = ref([]);
const selectedCode = ref('');
const selectedVersion = ref('');
const detail = ref(null);
const keyword = ref('');
const loading = ref(false);
const error = ref('');
const localDetails = ref([...props.initialDetails]);

const filteredStandards = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return standards.value;
  return standards.value.filter(item => `${item.code} ${item.name} ${item.category}`.toLowerCase().includes(q));
});
const filteredClauses = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  const clauses = detail.value?.clauses || [];
  if (!q) return clauses;
  return clauses.filter(item => `${item.clauseNo} ${item.title} ${item.content}`.toLowerCase().includes(q));
});
const selectedDetails = computed(() => props.modelValue.map(refValue => {
  const cached = localDetails.value.find(item => item.ref === refValue);
  if (cached) return cached;
  const at = refValue.lastIndexOf('@'), colon = refValue.indexOf(':', at + 1);
  return { ref: refValue, standardCode: refValue.slice(0, at), version: refValue.slice(at + 1, colon), clauseNo: refValue.slice(colon + 1), title: '', content: '' };
}));

async function loadStandards() {
  loading.value = true;
  try { standards.value = (await api.standards()).standards; }
  catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
async function selectStandard(code) {
  selectedCode.value = code;
  if (!code) { detail.value = null; return; }
  loading.value = true; error.value = '';
  try {
    detail.value = await api.standard(code);
    selectedVersion.value = detail.value.currentVersion;
  } catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
async function selectVersion() {
  if (!selectedCode.value) return;
  loading.value = true;
  try { detail.value = await api.standard(selectedCode.value, selectedVersion.value); }
  catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
function addClause(clause) {
  const refValue = `${selectedCode.value}@${selectedVersion.value}:${clause.clauseNo}`;
  if (!props.modelValue.includes(refValue)) {
    localDetails.value = [...localDetails.value.filter(item => item.ref !== refValue), {
      ref: refValue, standardCode: selectedCode.value, standardName: detail.value.name,
      version: selectedVersion.value, clauseNo: clause.clauseNo, title: clause.title, content: clause.content
    }];
    emit('update:modelValue', [...props.modelValue, refValue]);
  }
}
function removeRef(refValue) { emit('update:modelValue', props.modelValue.filter(item => item !== refValue)); }
watch(() => props.initialDetails, value => { localDetails.value = [...value]; });
onMounted(loadStandards);
</script>

<template>
  <div class="standard-picker">
    <div class="standard-picker-head">
      <label class="field-label">引用标准条款（可选，最多 20 条）</label>
      <input v-model="keyword" placeholder="搜索标准、条款编号或条款内容" autocomplete="off" />
    </div>
    <div class="standard-picker-selects">
      <select :value="selectedCode" @change="selectStandard($event.target.value)">
        <option value="">选择标准文档</option>
        <option v-for="item in filteredStandards" :key="item.code" :value="item.code">{{ item.code }} · {{ item.name }}</option>
      </select>
      <select v-if="detail" v-model="selectedVersion" @change="selectVersion">
        <option v-for="item in detail.versions" :key="item.version" :value="item.version">{{ item.version }}{{ item.version === detail.currentVersion ? '（当前）' : '' }}</option>
      </select>
    </div>
    <div v-if="loading" class="muted standard-picker-note">正在加载标准…</div>
    <div v-else-if="detail" class="standard-clause-options">
      <button v-for="clause in filteredClauses.slice(0, 30)" :key="clause.clauseNo" type="button"
        :disabled="modelValue.includes(`${selectedCode}@${selectedVersion}:${clause.clauseNo}`)"
        @click="addClause(clause)">
        <strong>{{ clause.clauseNo }}</strong>
        <span>{{ clause.title || clause.content }}</span>
        <small>＋</small>
      </button>
      <div v-if="!filteredClauses.length" class="muted standard-picker-note">没有匹配的条款</div>
    </div>
    <div v-if="selectedDetails.length" class="standard-selected">
      <div v-for="item in selectedDetails" :key="item.ref" class="standard-selected-item">
        <span class="standard-ref-text" :title="item.content">{{ item.standardCode }}@{{ item.version }}:{{ item.clauseNo }} {{ item.title }}</span>
        <button type="button" aria-label="移除条款" @click="removeRef(item.ref)">×</button>
      </div>
    </div>
    <div v-if="error" class="inline-error">{{ error }}</div>
  </div>
</template>

<style scoped>
.standard-picker { display: grid; gap: 8px; margin-top: 14px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: #f8faff; }
.standard-picker-head { display: grid; gap: 6px; }
.standard-picker-head input, .standard-picker-selects select { width: 100%; min-height: 36px; padding: 7px 10px; border: 1px solid #dce3ed; border-radius: 8px; background: #fff; color: var(--ink); font-size: 12px; }
.standard-picker-selects { display: grid; grid-template-columns: minmax(0, 1fr) 150px; gap: 8px; }
.standard-clause-options { max-height: 210px; overflow: auto; display: grid; gap: 4px; }
.standard-clause-options button { display: grid; grid-template-columns: 64px minmax(0, 1fr) 20px; gap: 8px; align-items: center; width: 100%; padding: 7px 9px; border: 1px solid transparent; border-radius: 7px; background: #fff; color: var(--ink); text-align: left; cursor: pointer; font-size: 11px; }
.standard-clause-options button:hover { border-color: #b9c9ee; background: #f0f5ff; }
.standard-clause-options button:disabled { opacity: .45; cursor: default; }
.standard-clause-options span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.standard-selected { display: grid; gap: 5px; }
.standard-selected-item { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: 7px; background: #eaf1ff; color: #31559b; font-size: 11px; }
.standard-ref-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.standard-selected-item button { border: 0; background: none; color: inherit; cursor: pointer; font-size: 16px; }
.standard-picker-note { font-size: 11px; }
@media (max-width: 640px) { .standard-picker-selects { grid-template-columns: 1fr; } }
</style>
