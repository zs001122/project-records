<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { api } from '../api.js';
import StandardRefPicker from './StandardRefPicker.vue';

const props = defineProps({
  projectCode: String,
  section: String,
  initial: Object,
  types: { type: Array, default: () => [] }
});
const emit = defineEmits(['saved', 'cancel']);

const text = ref(props.initial?.content || '');
const type = ref(props.initial?.type || 'product_feature');
const tagsText = ref((props.initial?.tags || []).join('、'));
const standardRefs = ref([...(props.initial?.standard_refs || [])]);
const standardRefDetails = ref([...(props.initial?.standard_ref_details || [])]);
const images = ref([...(props.initial?.images || [])]);
const pending = ref({});
const mode = ref('edit');
const uploading = ref(false);
const saving = ref(false);
const saved = ref(false);
const error = ref('');

// 记录可选关联本项目的一个 techexcel 任务（KB-14）
const tasks = ref([]);
const taskId = ref(props.initial?.task_id ? String(props.initial.task_id) : '');
const taskKeyword = ref('');
const taskLoading = ref(false);
let taskTimer;

async function loadTasks() {
  taskLoading.value = true;
  try {
    tasks.value = (await api.tasks(props.projectCode, { q: taskKeyword.value, pageSize: 50 })).tasks;
  } catch {
    tasks.value = [];
  } finally {
    taskLoading.value = false;
  }
}
onMounted(loadTasks);
watch(taskKeyword, () => {
  clearTimeout(taskTimer);
  taskTimer = setTimeout(loadTasks, 250);
});

watch(() => props.initial, (v) => {
  text.value = v?.content || '';
  type.value = v?.type || 'product_feature';
  tagsText.value = (v?.tags || []).join('、');
  standardRefs.value = [...(v?.standard_refs || [])];
  standardRefDetails.value = [...(v?.standard_ref_details || [])];
  images.value = [...(v?.images || [])];
  pending.value = {};
  saved.value = false;
  taskId.value = v?.task_id ? String(v.task_id) : '';
});
watch(() => props.projectCode, () => {
  taskId.value = '';
  taskKeyword.value = '';
  loadTasks();
});
onBeforeUnmount(() => clearTimeout(taskTimer));

async function uploadFile(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
  const result = await api.uploadImage(dataUrl);
  images.value.push(result.path);
  pending.value[result.path] = result.token;
}

async function onPaste(e) {
  const items = [...(e.clipboardData?.items || [])].filter(i => i.type.startsWith('image/'));
  if (!items.length) return;
  e.preventDefault();
  uploading.value = true; error.value = '';
  try {
    for (const item of items) {
      if (images.value.length >= 9) { error.value = '单条记录最多 9 张图片'; break; }
      const file = item.getAsFile();
      if (file) await uploadFile(file);
    }
  } catch (err) { error.value = `图片上传失败：${err.message}`; }
  finally { uploading.value = false; }
}

async function readClipboard() {
  if (!navigator.clipboard?.read) { error.value = '当前客户端不支持直接读取剪贴板，请长按输入框粘贴'; return; }
  uploading.value = true; error.value = '';
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find(t => t.startsWith('image/'));
      if (!type) continue;
      if (images.value.length >= 9) { error.value = '单条记录最多 9 张图片'; break; }
      await uploadFile(await item.getType(type));
    }
  } catch (err) { error.value = `读取剪贴板失败：${err.message}`; }
  finally { uploading.value = false; }
}

async function removeImage(path) {
  const token = pending.value[path];
  images.value = images.value.filter(p => p !== path);
  if (!token) return;
  delete pending.value[path];
  try { await api.deleteImage(token); }
  catch (err) { error.value = `移除图片失败：${err.message}`; }
}

async function cleanupPending() {
  const tokens = Object.values(pending.value);
  pending.value = {};
  for (const token of tokens) {
    try { await api.deleteImage(token); } catch { /* 回收任务会兜底清理 */ }
  }
}

async function cancel() {
  await cleanupPending();
  emit('cancel');
}

onBeforeUnmount(() => {
  if (!saved.value) cleanupPending();
});

async function save() {
  if (!text.value.trim() && !images.value.length) { error.value = '请填写文字或粘贴至少一张截图'; return; }
  saving.value = true; error.value = '';
  try {
    const body = {
      projectCode: props.projectCode,
      section: props.section,
      content: text.value,
      images: images.value,
      type: type.value,
      tags: tagsText.value.split(/[、,，;；]/).map(tag => tag.trim()).filter(Boolean),
      standardRefs: standardRefs.value,
      taskId: taskId.value || null
    };
    if (props.initial?.id) await api.editRecord(props.initial.id, body);
    else await api.addRecord(body);
    saved.value = true;
    pending.value = {};
    emit('saved');
  } catch (e) { error.value = e.message; }
  finally { saving.value = false; }
}
</script>

<template>
  <div class="record-editor">
    <div class="record-meta-fields">
      <label v-if="types.length && !initial?.id" class="field-label">
        记录类型
        <select v-model="type">
          <option v-for="item in types" :key="item.key" :value="item.key">{{ item.label }}</option>
        </select>
      </label>
      <label class="field-label tags-field">
        标签（可选，用「、」分隔，最多 10 个）
        <input v-model="tagsText" placeholder="例如：数据中心、接口联调" autocomplete="off" />
      </label>
    </div>
    <div class="editor-toolbar">
      <div class="editor-tabs">
        <button :class="['tab', { active: mode === 'edit' }]" @click="mode = 'edit'">编辑内容</button>
        <button :class="['tab', { active: mode === 'preview' }]" @click="mode = 'preview'">预览效果</button>
      </div>
      <span>{{ text.length }} / 20000</span>
    </div>

    <div v-if="mode === 'edit'" class="editor-body">
      <textarea
        v-model="text"
        class="editor-textarea"
        rows="6"
        maxlength="20000"
        placeholder="记录产品方案、接口约束、依赖项、边界条件或当前风险…"
        @paste="onPaste"
      ></textarea>
      <div class="paste-zone" tabindex="0" @paste="onPaste">
        <template v-if="uploading">图片上传中…</template>
        <template v-else>
          <strong>粘贴产品截图</strong>
          <span>点击此框后粘贴，不提供附件上传；最多 9 张</span>
        </template>
      </div>
      <button class="btn btn-mini clipboard-btn" type="button" :disabled="uploading" @click="readClipboard">从剪贴板读取图片</button>
      <div v-if="images.length" class="thumbs">
        <div v-for="img in images" :key="img" class="thumb-item">
          <img :src="img" alt="截图" />
          <button class="thumb-remove" @click="removeImage(img)" title="移除图片">×</button>
        </div>
      </div>
    </div>

    <div v-else class="preview-body">
      <div class="preview-text">{{ text || '（无文字）' }}</div>
      <div class="thumbs" v-if="images.length">
        <a v-for="img in images" :key="img" :href="img" target="_blank"><img :src="img" alt="截图" /></a>
      </div>
      <div v-if="!images.length" class="muted">（无图片）</div>
    </div>

    <div v-if="error" class="inline-error">{{ error }}</div>
    <div class="task-picker">
      <label class="field-label">
        关联任务（可选）
        <input v-model="taskKeyword" placeholder="按任务标题或任务号搜索" autocomplete="off" />
      </label>
      <select v-model="taskId">
        <option value="">不关联任务</option>
        <option v-if="taskId && !tasks.some(t => String(t.techexcel_bug_id) === taskId)" :value="taskId">
          #{{ taskId }}（当前关联）
        </option>
        <option v-for="task in tasks" :key="task.techexcel_bug_id" :value="String(task.techexcel_bug_id)">
          #{{ task.techexcel_bug_id }} · {{ task.title }}（{{ task.status || '无状态' }}）
        </option>
      </select>
      <small class="muted">{{ taskLoading ? '任务加载中…' : `可选任务 ${tasks.length} 条` }}</small>
    </div>
    <StandardRefPicker v-model="standardRefs" :initial-details="standardRefDetails" />
    <div class="editor-actions">
      <span class="muted">{{ images.length ? `已添加 ${images.length} 张截图` : '文字和图片至少填写一项' }}</span>
      <button class="btn btn-ghost" @click="cancel">取消</button>
      <button class="btn btn-primary" :disabled="saving || uploading" @click="save">{{ saving ? '保存中…' : '保存提交' }}</button>
    </div>
  </div>
</template>

<style scoped>
.clipboard-btn { margin-top: 8px; }
.record-meta-fields { display: grid; grid-template-columns: minmax(160px, 220px) minmax(0, 1fr); gap: 12px; margin-bottom: 12px; }
.record-meta-fields select, .record-meta-fields input { width: 100%; min-height: 36px; margin-top: 4px; padding: 6px 10px; border: 1px solid #dce3ed; border-radius: 9px; background: #fff; color: var(--ink); font-size: 12px; }
@media (max-width: 640px) { .record-meta-fields { grid-template-columns: 1fr; } }
.task-picker { display: grid; gap: 6px; margin-top: 12px; }
.task-picker input, .task-picker select { width: 100%; min-height: 38px; padding: 7px 10px; border: 1px solid #dce3ed; border-radius: 9px; background: #fff; color: var(--ink); }
.task-picker small { color: var(--muted); font-size: 11px; }
</style>
