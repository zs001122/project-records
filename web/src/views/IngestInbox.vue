<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '../api.js';
import { recordTypeLabel, RECORD_TYPES } from '../domain/recordTypes.js';
import { toastError, toastSuccess } from '../domain/toast.js';
import AppIcon from '../components/ui/AppIcon.vue';
import UiBadge from '../components/ui/UiBadge.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';

const props = defineProps({ ctx: { type: Object, required: true } });
const messages = ref([]);
const loading = ref(false);
const error = ref('');
const selected = ref(null);
const status = ref('pending');
const form = reactive({ projectCode: '', section: '', type: 'product_feature', taskId: '', tags: '', note: '' });
const sections = computed(() => props.ctx.sections || []);
const projects = computed(() => props.ctx.projects || []);
const openTypes = computed(() => RECORD_TYPES.filter(item => item.enabled));

const sourceLabels = {
  wecom_bot: '企微机器人',
  wecom_group: '企微群消息',
  app: '应用端',
  manual: '人工提交'
};
function sourceLabel(source) { return sourceLabels[source] || source || '未知来源'; }
function statusLabel(value) {
  return value === 'pending' ? '待处理' : value === 'accepted' ? '已入库' : '已忽略';
}
function mediaLabel(item) {
  return item?.name || item?.type || '媒体附件';
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const data = await api.ingestMessages({ status: status.value, pageSize: 100 });
    messages.value = data.messages;
  } catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
onMounted(load);

function openMessage(message) {
  selected.value = message;
  form.projectCode = message.projectCode || projects.value[0]?.code || '';
  form.section = sections.value[0]?.key || '';
  form.type = 'product_feature';
  form.taskId = '';
  form.tags = '';
  form.note = '';
}
function closeMessage() { selected.value = null; }
async function confirm() {
  if (!selected.value) return;
  try {
    await api.confirmIngestMessage(selected.value.id, {
      projectCode: form.projectCode,
      section: form.section,
      type: form.type,
      taskId: form.taskId || null,
      tags: form.tags.split(/[、,，;；]/).map(item => item.trim()).filter(Boolean),
      note: form.note
    });
    toastSuccess('消息已确认并生成正式记录');
    closeMessage();
    await load();
  } catch (e) { toastError(e.message); }
}
async function ignore() {
  if (!selected.value) return;
  try {
    await api.ignoreIngestMessage(selected.value.id, { note: form.note });
    toastSuccess('消息已标记为忽略');
    closeMessage();
    await load();
  } catch (e) { toastError(e.message); }
}
</script>

<template>
  <div class="inbox-page">
    <div class="workspace-hero">
      <div>
        <div class="eyebrow">INGEST INBOX</div>
        <h1>待归类消息</h1>
        <p class="hero-description">企业微信或应用端消息先进入这里，确认项目、板块和记录类型后才会成为正式研发记录。</p>
      </div>
      <div class="page-head-actions">
        <select v-model="status" class="inbox-status" @change="load"><option value="pending">待处理</option><option value="accepted">已入库</option><option value="ignored">已忽略</option><option value="all">全部</option></select>
        <button class="btn" :disabled="loading" @click="load"><AppIcon name="refresh" :size="14" />刷新</button>
      </div>
    </div>
    <div v-if="error" class="state-box error">{{ error }}<button class="btn" @click="load">重试</button></div>
    <div v-else-if="loading" class="state-box">正在加载消息…</div>
    <UiEmptyState v-else-if="!messages.length" icon="inbox" title="暂无消息" description="应用端推送的项目消息会先出现在这里。" />
    <div v-else class="inbox-layout">
      <section class="panel inbox-list">
        <div class="panel-head"><div><h3>消息列表</h3><p class="muted">{{ messages.length }} 条</p></div></div>
        <button v-for="message in messages" :key="message.id" :class="['inbox-item', { active: selected?.id === message.id }]" @click="openMessage(message)">
          <div class="inbox-item-top"><span class="inbox-item-source">{{ sourceLabel(message.source) }}</span><UiBadge :tone="message.status === 'pending' ? 'amber' : message.status === 'accepted' ? 'green' : 'gray'">{{ statusLabel(message.status) }}</UiBadge><span>{{ new Date(message.receivedAt).toLocaleString('zh-CN') }}</span></div>
          <strong>{{ message.projectCode || '待指定项目' }}</strong><p>{{ message.content || `媒体 ${message.media.length} 项` }}</p><small>{{ message.senderName || message.senderId || '未提供发送人' }} · {{ message.msgid }}</small>
        </button>
      </section>
      <section v-if="selected" class="panel inbox-detail">
        <div class="panel-head"><div><div class="section-eyebrow">MESSAGE REVIEW</div><h3>确认消息入库</h3><p class="muted">原始消息只作为采集来源，确认后由当前用户生成正式记录。</p></div><button class="btn btn-ghost btn-mini" @click="closeMessage">关闭</button></div>
        <div class="inbox-source"><div><span>消息来源</span><strong>{{ sourceLabel(selected.source) }}</strong></div><div><span>发送人</span><strong>{{ selected.senderName || selected.senderId || '未提供发送人' }}</strong></div><div><span>项目</span><strong>{{ selected.projectCode || '待指定' }}</strong></div><div><span>消息 ID</span><code>{{ selected.msgid }}</code></div></div>
        <div class="inbox-content">{{ selected.content || '（仅媒体内容）' }}</div>
        <div v-if="selected.media?.length" class="inbox-media">
          <div class="inbox-media-head"><span>媒体附件</span><small>{{ selected.media.length }} 项</small></div>
          <a v-for="(item, index) in selected.media" :key="`${item.url || item.value}-${index}`" class="inbox-media-item" :href="item.url || item.value" target="_blank" rel="noreferrer">
            <span class="inbox-media-type">{{ mediaLabel(item) }}</span><span class="inbox-media-url">{{ item.url || item.value }}</span>
          </a>
        </div>
        <div v-if="selected.status !== 'pending'" class="inbox-processed">
          <span>处理状态：{{ statusLabel(selected.status) }}</span><span v-if="selected.recordId">记录 #{{ selected.recordId }}</span><span v-if="selected.handledAt">{{ new Date(selected.handledAt).toLocaleString('zh-CN') }}</span><span v-if="selected.note">备注：{{ selected.note }}</span>
        </div>
        <div v-if="selected.status === 'pending'" class="inbox-form">
          <label>归属项目<select v-model="form.projectCode"><option v-for="project in projects" :key="project.code" :value="project.code">{{ project.code }} · {{ project.name }}</option></select></label>
          <label>归属板块<select v-model="form.section"><option v-for="section in sections" :key="section.key" :value="section.key">{{ section.label }}</option></select></label>
          <label>记录类型<select v-model="form.type"><option v-for="type in openTypes" :key="type.key" :value="type.key">{{ recordTypeLabel(type.key) }}</option></select></label>
          <label>任务号（可选）<input v-model="form.taskId" placeholder="TechExcel 任务号" /></label>
          <label>标签（可选）<input v-model="form.tags" placeholder="用逗号分隔" /></label>
          <label class="inbox-note">处理备注（可选）<textarea v-model="form.note" rows="3" placeholder="补充确认说明"></textarea></label>
          <div class="inbox-actions"><button class="btn btn-ghost" @click="ignore">忽略消息</button><button class="btn btn-primary" @click="confirm">确认并生成记录</button></div>
        </div>
        <div v-else class="empty-inline">该消息已经处理。</div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.inbox-layout { display: grid; grid-template-columns: minmax(320px, 430px) minmax(0, 1fr); gap: 18px; align-items: start; }
.inbox-list { padding: 0; overflow: hidden; }.inbox-list .panel-head { padding: 18px; }
.inbox-item { display: grid; gap: 5px; width: 100%; padding: 13px 18px; border: 0; border-top: 1px solid #edf1f6; background: #fff; color: var(--ink); text-align: left; cursor: pointer; }
.inbox-item:hover, .inbox-item.active { background: #f5f8ff; }.inbox-item.active { box-shadow: inset 3px 0 0 var(--primary); }
.inbox-item-top { display: flex; align-items: center; justify-content: flex-start; gap: 8px; color: var(--faint); font-size: 10px; }.inbox-item-top > :last-child { margin-left: auto; }.inbox-item-source { color: var(--primary); font-weight: 600; }.inbox-item p { overflow: hidden; margin: 0; color: var(--muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }.inbox-item small { color: var(--faint); font-size: 10px; }
.inbox-source { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 15px; }.inbox-source > div { display: grid; gap: 3px; padding: 10px; border-radius: 9px; background: var(--surface-muted); }.inbox-source span { color: var(--faint); font-size: 10px; }.inbox-source strong, .inbox-source code { overflow: hidden; color: #40516e; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.inbox-content { min-height: 100px; padding: 14px; border: 1px solid var(--line); border-radius: 10px; color: #2b3a52; line-height: 1.8; white-space: pre-wrap; }.inbox-media { display: grid; gap: 6px; margin-top: 12px; }.inbox-media-head { display: flex; justify-content: space-between; color: var(--muted); font-size: 11px; }.inbox-media-head small { color: var(--faint); }.inbox-media-item { display: flex; gap: 10px; min-width: 0; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; color: var(--primary); font-size: 11px; text-decoration: none; }.inbox-media-type { flex: 0 0 auto; font-weight: 600; }.inbox-media-url { overflow: hidden; color: var(--muted); text-overflow: ellipsis; white-space: nowrap; }.inbox-processed { display: flex; flex-wrap: wrap; gap: 8px 14px; margin-top: 14px; color: var(--faint); font-size: 11px; }.inbox-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 16px; }.inbox-form label { display: grid; gap: 5px; color: var(--muted); font-size: 11px; }.inbox-form input, .inbox-form select, .inbox-form textarea, .inbox-status { min-height: 36px; padding: 7px 9px; border: 1px solid var(--line-strong); border-radius: 8px; background: #fff; color: var(--ink); font-size: 12px; }.inbox-note, .inbox-actions { grid-column: 1 / -1; }.inbox-actions { display: flex; justify-content: space-between; gap: 10px; margin-top: 4px; }
@media (max-width: 850px) { .inbox-layout { grid-template-columns: 1fr; } } @media (max-width: 980px) { .inbox-source { grid-template-columns: repeat(2, minmax(0, 1fr)); } } @media (max-width: 600px) { .inbox-source, .inbox-form { grid-template-columns: 1fr; } .inbox-note, .inbox-actions { grid-column: auto; } }
</style>
