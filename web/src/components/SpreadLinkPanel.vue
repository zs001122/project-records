<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import UiModal from './ui/UiModal.vue';
import UiEmptyState from './ui/UiEmptyState.vue';
import UiBadge from './ui/UiBadge.vue';
import UserAvatar from './ui/UserAvatar.vue';
import AppIcon from './ui/AppIcon.vue';
import { formatDateTime } from '../domain/format.js';
import { toastError, toastSuccess } from '../domain/toast.js';

const props = defineProps({ project: { type: Object, required: true } });

const links = ref([]);
const editable = ref(false);
const loading = ref(false);
const error = ref('');
const editing = ref(null);
const deleting = ref(null);
const saving = ref(false);
const form = ref({ name: '', url: '', ownerId: '', note: '' });

const owners = computed(() => Object.values(props.project.owners || {}).filter(Boolean));
const hostOf = url => {
  try { return new URL(url).host; } catch { return url; }
};

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const data = await api.spreadLinks(props.project.code);
    links.value = data.links;
    editable.value = data.editable;
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch(() => props.project.code, load);

function startCreate() {
  form.value = { name: '', url: '', ownerId: '', note: '' };
  editing.value = {};
}
function startEdit(link) {
  form.value = { name: link.name, url: link.url, ownerId: link.owner_id || '', note: link.note };
  editing.value = link;
}
async function save() {
  saving.value = true;
  try {
    if (editing.value.id) await api.updateSpreadLink(editing.value.id, form.value);
    else await api.createSpreadLink(props.project.code, form.value);
    editing.value = null;
    toastSuccess('表格链接已保存');
    await load();
  } catch (e) {
    toastError(e.message);
  } finally {
    saving.value = false;
  }
}
async function confirmDelete() {
  try {
    await api.deleteSpreadLink(deleting.value.id);
    deleting.value = null;
    toastSuccess('表格链接已删除');
    await load();
  } catch (e) {
    toastError(e.message);
  }
}
</script>

<template>
  <section class="panel">
    <div class="panel-head">
      <div>
        <h3>滚动跟进表格</h3>
        <p class="muted">进度表、问题跟踪表、物料清单等仍保留在企微表格或共享表格，平台只登记链接与负责人。</p>
      </div>
      <button v-if="editable" class="btn btn-primary" @click="startCreate"><AppIcon name="plus" :size="14" /> 登记链接</button>
    </div>

    <div v-if="error" class="state-box error">
      {{ error }}
      <button class="btn" @click="load">重试</button>
    </div>
    <div v-else-if="loading" class="state-box">正在加载表格链接…</div>
    <UiEmptyState
      v-else-if="!links.length"
      icon="link"
      title="还没有登记表格链接"
      description="把项目里持续滚动跟进的共享表格登记在这里，团队成员可以直接跳转，不必把表格内容搬进平台。"
    />
    <div v-else class="spread-list">
      <article v-for="link in links" :key="link.id" class="spread-item">
        <div class="spread-main">
          <div class="spread-title">
            <AppIcon name="link" :size="14" />
            <strong>{{ link.name }}</strong>
            <UiBadge tone="gray">{{ hostOf(link.url) }}</UiBadge>
          </div>
          <div v-if="link.note" class="muted">{{ link.note }}</div>
          <div class="spread-meta">
            <template v-if="link.owner_name">
              <UserAvatar :name="link.owner_name" :size="20" />
              <span>{{ link.owner_name }}</span>
            </template>
            <span v-else class="muted">未指定负责人</span>
            <span class="muted">登记于 {{ formatDateTime(link.created_at) }}</span>
          </div>
        </div>
        <div class="spread-actions">
          <a class="btn btn-mini" :href="link.url" target="_blank" rel="noopener"><AppIcon name="external" :size="12" /> 打开</a>
          <template v-if="editable">
            <button class="btn btn-mini" @click="startEdit(link)"><AppIcon name="edit" :size="12" /> 编辑</button>
            <button class="btn btn-mini btn-danger" @click="deleting = link"><AppIcon name="trash" :size="12" /> 删除</button>
          </template>
        </div>
      </article>
    </div>

    <UiModal v-if="editing" :title="editing.id ? '编辑表格链接' : '登记表格链接'" @close="editing = null">
      <label class="field-label">
        表格名称
        <input v-model="form.name" placeholder="例如：IoT 二期问题跟踪表" maxlength="100" />
      </label>
      <label class="field-label">
        链接地址
        <input v-model="form.url" placeholder="https://…" />
      </label>
      <label class="field-label">
        负责人（可选）
        <select v-model="form.ownerId">
          <option value="">不指定</option>
          <option v-for="owner in owners" :key="owner.id" :value="owner.id">{{ owner.name }}</option>
        </select>
      </label>
      <label class="field-label">
        备注（可选）
        <input v-model="form.note" placeholder="例如：每周五更新，滚动跟进用" maxlength="200" />
      </label>
      <template #footer>
        <button class="btn btn-ghost" @click="editing = null">取消</button>
        <button class="btn btn-primary" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</button>
      </template>
    </UiModal>

    <UiModal v-if="deleting" title="删除表格链接" @close="deleting = null">
      <p>确认删除「{{ deleting.name }}」的登记？只删除平台里的链接登记，不影响共享表格本身。</p>
      <template #footer>
        <button class="btn btn-ghost" @click="deleting = null">取消</button>
        <button class="btn btn-primary" @click="confirmDelete">确认删除</button>
      </template>
    </UiModal>
  </section>
</template>

<style scoped>
.spread-list { display: flex; flex-direction: column; gap: 10px; }
.spread-item { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 14px 16px; border: 1px solid var(--line); border-radius: var(--radius-lg); background: #fff; }
.spread-main { min-width: 0; }
.spread-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 4px; }
.spread-title strong { color: #2f4058; font-size: 14px; }
.spread-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 8px; color: var(--muted); font-size: 12px; }
.spread-actions { display: flex; flex-shrink: 0; gap: 6px; }
</style>
