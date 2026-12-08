<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { toastError, toastSuccess } from '../domain/toast.js';

const props = defineProps({ project: Object });
const canGenerate = computed(() => !!props.project.features?.['report.generate']);
const reports = ref([]);
const loading = ref(false);
const generating = ref(false);
const converting = ref(false);
const error = ref('');
const selected = ref(null);

async function load() {
  loading.value = true; error.value = '';
  try {
    reports.value = (await api.reports(props.project.code)).reports;
    if (!selected.value && reports.value.length) selected.value = reports.value[0];
  } catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
onMounted(load);

async function generate() {
  generating.value = true; error.value = '';
  try {
    const r = await api.generateReport(props.project.code);
    reports.value.unshift(r);
    selected.value = r;
  } catch (e) { error.value = e.message; }
  finally { generating.value = false; }
}

async function convertToConclusion() {
  if (!selected.value) return;
  converting.value = true;
  try {
    await api.conclusionFromReport({ reportId: selected.value.id });
    toastSuccess('已生成结论文档，提交人工审核；审核通过后才入库');
  } catch (e) { toastError(e.message); }
  finally { converting.value = false; }
}

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function inline(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
}
function render(md) {
  const lines = String(md || '').split('\n');
  const out = [];
  let listType = null;
  const closeList = () => { if (listType) { out.push(`</${listType}>`); listType = null; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\|.*\|$/.test(line.trim())) {
      closeList();
      const rows = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) rows.push(lines[i++].trim());
      i--;
      const cells = rows.map(r => r.slice(1, -1).split('|').map(c => c.trim()));
      if (cells[1]?.every(c => /^:?-+:?$/.test(c))) cells.splice(1, 1);
      out.push('<table><thead><tr>' + cells[0].map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
        cells.slice(1).map(r => '<tr>' + r.map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    if (/^### /.test(line)) { closeList(); out.push(`<h3>${inline(line.slice(4))}</h3>`); }
    else if (/^## /.test(line)) { closeList(); out.push(`<h2>${inline(line.slice(3))}</h2>`); }
    else if (/^# /.test(line)) { closeList(); out.push(`<h1>${inline(line.slice(2))}</h1>`); }
    else if (/^> /.test(line)) { closeList(); out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`); }
    else if (/^---+$/.test(line.trim())) { closeList(); out.push('<hr/>'); }
    else if (/^[-*] /.test(line)) {
      if (listType !== 'ul') { closeList(); out.push('<ul>'); listType = 'ul'; }
      out.push(`<li>${inline(line.slice(2))}</li>`);
    }
    else if (/^\d+\. /.test(line)) {
      if (listType !== 'ol') { closeList(); out.push('<ol>'); listType = 'ol'; }
      out.push(`<li>${inline(line.replace(/^\d+\. /, ''))}</li>`);
    }
    else if (!line.trim()) { closeList(); }
    else { closeList(); out.push(`<p>${inline(line)}</p>`); }
  }
  closeList();
  return out.join('');
}
</script>

<template>
  <div class="panel report-panel">
    <div class="panel-head">
      <div>
        <h3>产品风险分析报告</h3>
        <p class="muted">输入：本项目 + 全库产品特征；不使用知识经验。</p>
      </div>
      <button v-if="canGenerate" class="btn btn-primary" :disabled="generating || loading" @click="generate">
        {{ generating ? '生成中…' : '生成报告' }}
      </button>
      <span v-else class="tag tag-gray">仅查看</span>
    </div>
    <div v-if="error" class="inline-error">{{ error }}</div>
    <div v-if="loading" class="state-box">加载中…</div>
    <div v-else class="report-layout">
      <aside class="report-list">
        <div class="report-list-head"><span>历史报告</span><span>{{ reports.length }}</span></div>
        <button v-for="r in reports" :key="r.id" :class="['report-item', { active: selected?.id === r.id }]" @click="selected = r">
          <span>{{ new Date(r.created_at).toLocaleString('zh-CN') }}</span>
          <span class="muted">{{ r.creator_name }} · {{ r.status === 'fallback' ? '规则生成' : 'AI 生成' }}</span>
        </button>
        <div v-if="!reports.length" class="muted">暂无报告，点击右上角生成。</div>
      </aside>
      <div v-if="selected" class="report-body">
        <div class="report-meta">
          <span :class="selected.status === 'fallback' ? 'tag' : 'tag tag-green'">{{ selected.status === 'fallback' ? '规则生成' : 'AI 生成' }}</span>
          <span class="tag">{{ selected.model || 'unknown' }}</span>
          <span class="muted">输入 {{ selected.input_record_count ?? '—' }} 条 / {{ selected.input_project_count ?? '—' }} 个项目</span>
          <button class="btn btn-mini btn-secondary" :disabled="converting" @click="convertToConclusion">{{ converting ? '提交中…' : '转为结论文档' }}</button>
        </div>
        <article class="markdown" v-html="render(selected.content)"></article>
      </div>
      <div v-else class="report-body muted">选择一份报告查看。</div>
    </div>
  </div>
</template>

<style scoped>
.report-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
</style>
