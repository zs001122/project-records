<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api } from '../api.js';
import ProjectForm from '../components/ProjectForm.vue';
import UiToolbar from '../components/ui/UiToolbar.vue';
import UiPager from '../components/ui/UiPager.vue';
import UiTable from '../components/ui/UiTable.vue';
import UiBadge from '../components/ui/UiBadge.vue';
import UiModal from '../components/ui/UiModal.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import UserAvatar from '../components/ui/UserAvatar.vue';
import AppIcon from '../components/ui/AppIcon.vue';
import { formatDateTime } from '../domain/format.js';
import { toastSuccess } from '../domain/toast.js';

const props = defineProps({ ctx: { type: Object, required: true } });
const emit = defineEmits(['open', 'changed']);

const filters = reactive({ q: '', owner: '', businessUnit: '', sort: 'code' });
const viewMode = ref('cards');
const page = ref(1);
const pageSize = ref(24);
const data = ref({ projects: [], total: 0, facets: { businessUnits: [] } });
const loading = ref(false);
const error = ref('');
const editing = ref(null);

const canManageProjects = computed(() => !!props.ctx.features?.['admin.project.manage']);
const ownerOptions = computed(() => {
  const map = new Map();
  for (const project of props.ctx.projects) {
    for (const owner of Object.values(project.owners || {})) {
      if (owner?.id) map.set(owner.id, owner.name);
    }
  }
  return [...map.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
});
const columns = [
  { key: 'code', title: '项目编码', width: '140px' },
  { key: 'name', title: '项目名称' },
  { key: 'owners', title: '负责人', width: '200px' },
  { key: 'businessUnit', title: '事业部', width: '120px' },
  { key: 'taskCount', title: '任务', width: '130px', align: 'right' },
  { key: 'lastRecordAt', title: '最近记录', width: '130px' }
];

async function load(reset = false) {
  if (reset) page.value = 1;
  loading.value = true;
  error.value = '';
  try {
    data.value = await api.projects({ ...filters, page: page.value, pageSize: pageSize.value });
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch(() => [filters.q, filters.owner, filters.businessUnit, filters.sort], () => load(true));
watch(pageSize, () => load(true));

function ownersOf(project) {
  return Object.values(project.owners || {}).filter(Boolean);
}
function open(project) {
  emit('open', project);
}
async function onSaved() {
  editing.value = null;
  emit('changed');
  await load();
  toastSuccess('项目已保存');
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <div class="eyebrow">PROJECT WORKSPACE</div>
        <h1>项目工作台</h1>
        <p class="hero-description">按编码、负责人和事业部检索项目；任务数据来自 techexcel 只读镜像。</p>
      </div>
      <div class="page-head-actions">
        <span class="count-badge">{{ data.total }} 个项目</span>
        <button v-if="canManageProjects" class="btn btn-primary" @click="editing = {}">
          <AppIcon name="plus" :size="14" /> 新建项目
        </button>
      </div>
    </div>

    <UiToolbar :search="filters.q" placeholder="搜索项目编码、名称或 techexcel 全名" @update:search="filters.q = $event">
      <template #filters>
        <select v-model="filters.owner">
          <option value="">全部负责人</option>
          <option v-for="owner in ownerOptions" :key="owner.id" :value="owner.id">{{ owner.name }}</option>
        </select>
        <select v-model="filters.businessUnit">
          <option value="">全部事业部</option>
          <option v-for="unit in data.facets.businessUnits" :key="unit" :value="unit">{{ unit }}</option>
        </select>
        <select v-model="filters.sort">
          <option value="code">按编码</option>
          <option value="name">按名称</option>
          <option value="tasks">按任务数</option>
          <option value="recent">按最近记录</option>
        </select>
      </template>
      <template #actions>
        <div class="ui-segmented">
          <button :class="{ active: viewMode === 'cards' }" @click="viewMode = 'cards'">卡片</button>
          <button :class="{ active: viewMode === 'table' }" @click="viewMode = 'table'">表格</button>
        </div>
        <button class="btn btn-mini" @click="load()"><AppIcon name="refresh" :size="13" /> 刷新</button>
      </template>
    </UiToolbar>

    <div v-if="error" class="state-box error">
      {{ error }}
      <button class="btn" @click="load()">重试</button>
    </div>

    <template v-else-if="viewMode === 'cards'">
      <div v-if="loading" class="card-grid">
        <div v-for="i in 6" :key="i" class="project-card-v2">
          <span class="ui-skeleton" style="width: 60%"></span>
          <span class="ui-skeleton" style="width: 90%"></span>
          <span class="ui-skeleton" style="width: 40%"></span>
        </div>
      </div>
      <UiEmptyState
        v-else-if="!data.projects.length"
        icon="folder"
        title="没有符合条件的项目"
        description="调整搜索关键词或筛选条件；管理员也可以在 techexcel 导入页导入项目与任务。"
      />
      <div v-else class="card-grid">
        <article
          v-for="project in data.projects"
          :key="project.code"
          class="project-card-v2"
          tabindex="0"
          @click="open(project)"
          @keydown.enter="open(project)"
        >
          <div class="pc-top">
            <span class="project-code">{{ project.code }}</span>
            <UiBadge v-if="project.canViewAll" tone="blue">管理视角</UiBadge>
            <UiBadge v-else tone="gray">只读</UiBadge>
          </div>
          <h3>{{ project.name }}</h3>
          <div v-if="project.techexcelName && project.techexcelName !== project.name" class="pc-techexcel">{{ project.techexcelName }}</div>
          <div class="pc-owners">
            <template v-if="ownersOf(project).length">
              <span class="ui-avatar-group">
                <UserAvatar v-for="owner in ownersOf(project).slice(0, 4)" :key="owner.id" :name="owner.name" :size="24" />
              </span>
              <span class="muted">{{ ownersOf(project).length }} 位负责人</span>
            </template>
            <span v-else class="muted">尚未指定负责人</span>
          </div>
          <div class="pc-foot">
            <div class="pc-stats">
              <span><AppIcon name="task" :size="13" /> {{ project.taskCount }}</span>
              <span v-if="project.openTaskCount" class="muted">未完成 {{ project.openTaskCount }}</span>
            </div>
            <span class="muted">{{ project.lastRecordAt ? formatDateTime(project.lastRecordAt) : '暂无记录' }}</span>
          </div>
          <div v-if="canManageProjects" class="pc-foot" style="border: 0; padding-top: 0">
            <UiBadge v-for="section in project.writable" :key="section" tone="green">可填写 · {{ section }}</UiBadge>
            <button class="btn btn-mini" @click.stop="editing = project"><AppIcon name="edit" :size="12" /> 设置负责人</button>
          </div>
        </article>
      </div>
    </template>

    <UiTable
      v-else
      :columns="columns"
      :rows="data.projects"
      row-key="code"
      :loading="loading"
      clickable
      empty-text="没有符合条件的项目"
      @row-click="open"
    >
      <template #cell-code="{ row }"><span class="project-code">{{ row.code }}</span></template>
      <template #cell-name="{ row }">
        <div>{{ row.name }}</div>
        <div v-if="row.techexcelName && row.techexcelName !== row.name" class="muted">{{ row.techexcelName }}</div>
      </template>
      <template #cell-owners="{ row }">
        <span v-if="ownersOf(row).length" class="ui-avatar-group">
          <UserAvatar v-for="owner in ownersOf(row).slice(0, 3)" :key="owner.id" :name="owner.name" :size="22" />
          <span class="ui-avatar-more">{{ ownersOf(row).length }} 人</span>
        </span>
        <span v-else class="muted">—</span>
      </template>
      <template #cell-taskCount="{ row }">
        <span>{{ row.taskCount }}</span>
        <span v-if="row.openTaskCount" class="muted">（未完成 {{ row.openTaskCount }}）</span>
      </template>
      <template #cell-lastRecordAt="{ row }">{{ row.lastRecordAt ? formatDateTime(row.lastRecordAt) : '—' }}</template>
    </UiTable>

    <UiPager
      :total="data.total"
      :page="page"
      :page-size="pageSize"
      :page-size-options="[12, 24, 48, 96]"
      @update:page="page = $event; load()"
      @update:pageSize="pageSize = $event"
    />

    <UiModal v-if="editing" :title="editing.code ? `设置负责人 · ${editing.code}` : '新建项目'" large @close="editing = null">
      <ProjectForm :project="editing.code ? editing : null" :sections="ctx.sections" @saved="onSaved" @cancel="editing = null" />
    </UiModal>
  </div>
</template>
