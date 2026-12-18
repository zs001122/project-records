<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api } from '../api.js';
import { route, navigate, updateQuery } from '../router.js';
import RecordEditor from '../components/RecordEditor.vue';
import Timeline from '../components/Timeline.vue';
import ReportPanel from '../components/ReportPanel.vue';
import SpreadLinkPanel from '../components/SpreadLinkPanel.vue';
import UiTabs from '../components/ui/UiTabs.vue';
import UiTable from '../components/ui/UiTable.vue';
import UiPager from '../components/ui/UiPager.vue';
import UiToolbar from '../components/ui/UiToolbar.vue';
import UiBadge from '../components/ui/UiBadge.vue';
import UiModal from '../components/ui/UiModal.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import UserAvatar from '../components/ui/UserAvatar.vue';
import AppIcon from '../components/ui/AppIcon.vue';
import { taskStatusTone, writableRecordTypes, readableRecordTypes, anyTimelineReadable, anyTypeReadableMine } from '../domain/recordTypes.js';
import { formatDate, formatHours } from '../domain/format.js';
import { toastError, toastSuccess } from '../domain/toast.js';

const props = defineProps({ project: Object, user: Object, sections: Array });
const emit = defineEmits(['back']);

const feature = key => !!props.project?.features?.[key];
const canMine = computed(() => (props.project?.writable.length || 0) > 0 && anyTypeReadableMine(props.project));
const canTimeline = computed(() => anyTimelineReadable(props.project));
const canReport = computed(() => feature('report.view'));
const canWrite = computed(() => writableRecordTypes(props.project).length > 0);
const canAppend = computed(() => feature('timeline.product_feature.append'));
const canTasks = computed(() => feature('task.read'));
const editorTypes = computed(() => writableRecordTypes(props.project));
const readableTypes = computed(() => readableRecordTypes(props.project));

const tabs = computed(() => [
  { key: 'overview', label: '项目概览' },
  ...(canMine.value ? [{ key: 'mine', label: '我的板块' }] : []),
  ...(canTimeline.value ? [{ key: 'timeline', label: '项目时间轴' }] : []),
  ...(canTasks.value ? [{ key: 'tasks', label: '项目任务' }] : []),
  { key: 'links', label: '表格链接' },
  ...(canReport.value ? [{ key: 'report', label: '风险分析报告' }] : [])
]);
const defaultTab = computed(() => tabs.value[0]?.key || '');
const tab = computed(() => (tabs.value.some(item => item.key === route.query.tab) ? route.query.tab : defaultTab.value));
function setTab(value) {
  updateQuery({ tab: value });
}

// 项目切换时清除旧的 tab，避免复用同一个组件时把上一项目的筛选状态带过来。
function resetProjectQuery() {
  if (route.query.tab || Object.keys(route.query).length) updateQuery({}, { replace: true });
}

const writableSections = computed(() => (props.project?.writable || [])
  .map(key => props.sections.find(section => section.key === key)).filter(Boolean));
const sectionLabel = key => props.sections.find(section => section.key === key)?.label || key;
const ownersOf = computed(() => Object.values(props.project?.owners || {}).filter(Boolean));
const ownerBinding = computed(() => props.project?.ownerBinding || {
  status: 'incomplete', boundCount: ownersOf.value.length, total: 6, missingRoles: []
});
const bindingMeta = computed(() => ({
  complete: { label: '绑定完整', tone: 'green', detail: '六类负责人均已匹配' },
  incomplete: { label: '待补负责人', tone: 'amber', detail: '项目人员绑定尚未完成' },
  stale: { label: '需要复核', tone: 'red', detail: '存在停用或失效账号' }
}[ownerBinding.value.status] || { label: '待确认', tone: 'gray', detail: '等待人员主数据同步' }));
const overviewModules = computed(() => [
  {
    key: 'mine', icon: 'edit', title: '研发过程采集',
    description: canMine.value ? '填写本板块记录，保留过程事实和处理依据。' : '当前账号暂无可填写板块。',
    meta: canMine.value ? '可填写' : '待授权', tone: canMine.value ? 'green' : 'gray', tab: canMine.value ? 'mine' : ''
  },
  {
    key: 'timeline', icon: 'report', title: '项目时间轴',
    description: canTimeline.value ? '按类型、板块、任务和时间查看项目记录。' : '项目整体时间轴尚未对当前账号开放。',
    meta: canTimeline.value ? '可查看' : '未开放', tone: canTimeline.value ? 'blue' : 'gray', tab: canTimeline.value ? 'timeline' : ''
  },
  {
    key: 'tasks', icon: 'task', title: '任务与数据源',
    description: canTasks.value ? '查看 TechExcel 任务镜像和最近同步状态。' : '任务镜像尚未对当前账号开放。',
    meta: canTasks.value ? '只读镜像' : '未开放', tone: canTasks.value ? 'purple' : 'gray', tab: canTasks.value ? 'tasks' : ''
  },
  {
    key: 'links', icon: 'link', title: '协同资料',
    description: '登记项目表格、进度台账等外部资料入口，避免重复维护。',
    meta: '已预留', tone: 'gray', tab: 'links'
  },
  {
    key: 'standards', icon: 'book', title: '标准与条款',
    description: '后续在记录和评审结论中引用具体标准条款。',
    meta: '已启用', tone: 'blue', route: 'standards'
  },
  {
    key: 'conclusions', icon: 'report', title: '结论与知识沉淀',
    description: '审核通过的风险、评审和复盘结论进入知识资产。',
    meta: '已启用', tone: 'purple', route: 'conclusions'
  }
]);
function openOverviewModule(item) {
  if (item.route) return navigate({ name: item.route });
  if (item.tab) setTab(item.tab);
}
const appendSection = ref(props.project?.writable[0] || 'manager');
const activeSection = ref(props.project?.writable[0] || '');
const editing = ref(null);
const deleting = ref(null);

// 记录列表：我的板块与时间轴共用接口，支持筛选与分页
const records = reactive({ rows: [], total: 0, page: 1, pageSize: 10, loading: false, error: '' });
const recordFilters = reactive({ q: '', section: '', taskId: '', type: 'all', order: 'desc', from: '', to: '' });
const taskOptions = ref([]);

async function loadTaskOptions() {
  if (!props.project?.code || !canTasks.value) { taskOptions.value = []; return; }
  try {
    const data = await api.tasks(props.project.code, { pageSize: 100 });
    taskOptions.value = data.tasks;
  } catch { taskOptions.value = []; }
}

async function loadRecords(reset = false) {
  if (!props.project?.code || (tab.value !== 'mine' && tab.value !== 'timeline')) return;
  if (reset) records.page = 1;
  records.loading = true;
  records.error = '';
  try {
    const params = {
      q: recordFilters.q,
      taskId: recordFilters.taskId,
      type: recordFilters.type,
      order: recordFilters.order,
      from: recordFilters.from,
      to: recordFilters.to,
      page: records.page,
      pageSize: records.pageSize
    };
    if (tab.value === 'mine') {
      params.mine = '1';
      params.section = activeSection.value;
    } else {
      params.section = recordFilters.section;
    }
    const data = await api.records(props.project.code, params);
    records.rows = data.records;
    records.total = data.total;
  } catch (e) {
    records.error = e.message;
  } finally {
    records.loading = false;
  }
}

// 任务列表
const tasks = reactive({ rows: [], total: 0, page: 1, pageSize: 20, statuses: [], assignees: [], syncedAt: null, loading: false, error: '' });
const taskFilters = reactive({ status: '', assignee: '', q: '', sort: '', dir: 'desc' });
const taskColumns = [
  { key: 'techexcel_bug_id', title: '任务号', width: '100px', sortable: true },
  { key: 'title', title: '标题', sortable: true },
  { key: 'status', title: '状态', width: '120px', sortable: true },
  { key: 'assignee_names', title: '负责人', width: '150px' },
  { key: 'plan_end', title: '计划完成', width: '110px', sortable: true },
  { key: 'actual_end', title: '实际完成', width: '110px', sortable: true },
  { key: 'hours', title: '花费/预计', width: '110px', align: 'right' }
];

async function loadTasks(reset = false) {
  if (!props.project?.code || tab.value !== 'tasks') return;
  if (reset) tasks.page = 1;
  tasks.loading = true;
  tasks.error = '';
  try {
    const data = await api.tasks(props.project.code, {
      status: taskFilters.status,
      assignee: taskFilters.assignee,
      q: taskFilters.q,
      sort: taskFilters.sort,
      dir: taskFilters.dir,
      page: tasks.page,
      pageSize: tasks.pageSize
    });
    tasks.rows = data.tasks;
    tasks.total = data.total;
    tasks.statuses = data.statuses;
    tasks.assignees = data.assignees;
    tasks.syncedAt = data.syncedAt;
  } catch (e) {
    tasks.error = e.message;
  } finally {
    tasks.loading = false;
  }
}

watch(() => [recordFilters.q, recordFilters.section, recordFilters.taskId, recordFilters.type, recordFilters.order, recordFilters.from, recordFilters.to], () => loadRecords(true));
watch(activeSection, () => { if (tab.value === 'mine') loadRecords(true); });
watch(() => [taskFilters.status, taskFilters.assignee, taskFilters.q, taskFilters.sort, taskFilters.dir], () => loadTasks(true));
watch(tab, () => { loadRecords(); loadTasks(); });
watch(() => props.project?.code, () => {
  resetProjectQuery();
  activeSection.value = props.project?.writable[0] || '';
  appendSection.value = props.project?.writable[0] || 'manager';
  editing.value = null;
  records.page = 1;
  tasks.page = 1;
  Object.assign(recordFilters, { q: '', section: '', taskId: '', type: 'all', order: 'desc', from: '', to: '' });
  Object.assign(taskFilters, { status: '', assignee: '', q: '', sort: '', dir: 'desc' });
  loadTaskOptions();
  loadRecords();
  loadTasks();
});
onMounted(() => { loadTaskOptions(); loadRecords(); loadTasks(); });

function startCreate(section) {
  if (!canWrite.value && !canAppend.value) return;
  editing.value = { section };
}
function startEdit(record) {
  editing.value = { section: record.section, record };
}
async function onSaved() {
  editing.value = null;
  toastSuccess('记录已保存');
  await loadRecords();
}
async function confirmDelete() {
  const record = deleting.value;
  if (!record) return;
  try {
    await api.deleteRecord(record.id);
    deleting.value = null;
    toastSuccess('记录已删除');
    await loadRecords();
  } catch (e) {
    toastError(e.message);
  }
}
function openTask(taskId) {
  taskFilters.q = String(taskId);
  taskFilters.sort = '';
  setTab('tasks');
}
const convertingRecordId = ref(null);
async function createConclusion(record) {
  if (convertingRecordId.value) return;
  convertingRecordId.value = record.id;
  try {
    await api.conclusionFromRecord({ recordId: record.id });
    toastSuccess('已生成结论文档并提交人工审核，审核通过后入库');
  } catch (e) { toastError(e.message); }
  finally { convertingRecordId.value = null; }
}
</script>

<template>
  <UiEmptyState v-if="!project" icon="alert" title="项目不存在或无权访问" description="请返回项目工作台，选择你有权限的项目。">
    <button class="btn" @click="emit('back')">返回项目工作台</button>
  </UiEmptyState>

  <div v-else>
    <button class="back-link" @click="emit('back')"><AppIcon name="back" :size="13" /> 返回项目工作台</button>

    <section class="detail-hero">
      <div class="project-header">
        <div>
          <div class="eyebrow">PROJECT DETAIL</div>
          <div class="project-header-title">
            <span class="project-code">{{ project.code }}</span>
            <h1>{{ project.name }}</h1>
          </div>
          <div v-if="project.techexcelName && project.techexcelName !== project.name" class="muted">{{ project.techexcelName }}</div>
          <div class="role-row" style="margin-top: 10px">
            <UiBadge v-for="section in writableSections" :key="section.key" tone="green">可填写 · {{ section.label }}</UiBadge>
            <UiBadge v-if="canTimeline" tone="blue">完整时间轴</UiBadge>
            <UiBadge v-if="project.businessUnit" tone="gray">{{ project.businessUnit }}</UiBadge>
          </div>
        </div>
        <div class="detail-owners">
          <span class="ui-avatar-group">
            <UserAvatar v-for="owner in ownersOf.slice(0, 5)" :key="owner.id" :name="owner.name" :size="28" />
          </span>
          <span class="muted">{{ ownersOf.length ? `${ownersOf.length} 位负责人` : '尚未指定负责人' }}</span>
        </div>
      </div>
      <div class="project-meta-strip">
        <div class="project-meta-item">
          <span class="meta-label">项目人员绑定</span>
          <span class="meta-value"><UiBadge :tone="bindingMeta.tone">{{ bindingMeta.label }}</UiBadge><small>{{ ownerBinding.boundCount || 0 }}/{{ ownerBinding.total || 6 }} 个角色</small></span>
        </div>
        <div class="project-meta-item">
          <span class="meta-label">数据来源</span>
          <span class="meta-value">{{ project.sourceSystem === 'techexcel' ? 'TechExcel 原始导入' : '平台维护' }}</span>
        </div>
        <div class="project-meta-item">
          <span class="meta-label">当前权限</span>
          <span class="meta-value">{{ canTimeline ? '可查看项目记录' : canMine ? '可填写所属板块' : '受限查看' }}</span>
        </div>
      </div>
    </section>

    <UiTabs :items="tabs" :model-value="tab" @update:modelValue="setTab" />

    <section v-if="tab === 'overview'" class="project-overview">
      <div class="overview-intro">
        <div>
          <div class="eyebrow">PROJECT OPERATING MAP</div>
          <h2>从项目事实采集到知识沉淀</h2>
          <p class="muted">当前主线是研发过程信息收集和基础治理，标准与结论文档已接入，后续评审、指标和企微采集继续沿用同一项目上下文。</p>
        </div>
        <UiBadge :tone="bindingMeta.tone">{{ bindingMeta.detail }}</UiBadge>
      </div>
      <div class="overview-module-grid">
        <button
          v-for="item in overviewModules"
          :key="item.key"
          :class="['overview-module', { disabled: !item.tab && !item.route }]"
          :disabled="!item.tab && !item.route"
          @click="openOverviewModule(item)"
        >
          <div class="overview-module-top">
            <span :class="['overview-module-icon', `overview-module-icon-${item.tone}`]"><AppIcon :name="item.icon" :size="17" /></span>
            <UiBadge :tone="item.tone">{{ item.meta }}</UiBadge>
          </div>
          <strong>{{ item.title }}</strong>
          <span>{{ item.description }}</span>
          <span v-if="item.tab || item.route" class="overview-module-link">进入模块 <AppIcon name="right" :size="12" /></span>
          <span v-else class="overview-module-link muted">等待后续开放</span>
        </button>
      </div>
      <div class="overview-next-step">
        <div class="next-step-icon"><AppIcon name="guide" :size="16" /></div>
        <div><strong>建议的下一步</strong><p>先完成项目负责人绑定，再从对应板块提交第一条过程记录。项目经理可在时间轴中补充跨板块信息。</p></div>
        <button class="btn btn-secondary btn-mini" @click="navigate({ name: 'guide' })">查看采集规则</button>
      </div>
    </section>

    <template v-if="tab === 'mine' || tab === 'timeline'">
      <section class="panel">
        <div class="panel-head">
          <div>
            <h3>{{ tab === 'mine' ? '我的板块' : '项目时间轴' }}</h3>
            <p class="muted">{{ tab === 'mine' ? '只显示你在当前板块提交的记录' : '按板块、任务和关键词检索项目记录' }}</p>
          </div>
          <button v-if="tab === 'mine' && canWrite" class="btn btn-primary" @click="startCreate(activeSection)">
            <AppIcon name="plus" :size="14" /> 新增记录
          </button>
          <button v-else-if="tab === 'timeline' && canAppend" class="btn btn-primary" @click="startCreate(appendSection)">
            <AppIcon name="plus" :size="14" /> 追加内容
          </button>
        </div>

        <div v-if="tab === 'mine'" class="section-tabs">
          <button
            v-for="section in writableSections"
            :key="section.key"
            :class="['section-tab', { active: activeSection === section.key }]"
            @click="activeSection = section.key"
          >{{ section.label }}</button>
        </div>
        <label v-if="tab === 'timeline' && canAppend" class="field-label">
          追加到板块
          <select v-model="appendSection">
            <option v-for="section in sections" :key="section.key" :value="section.key">{{ section.label }}</option>
          </select>
        </label>

        <UiToolbar :search="recordFilters.q" placeholder="搜索记录内容或提交人" @update:search="recordFilters.q = $event">
          <template #filters>
            <select v-model="recordFilters.type">
              <option value="all">全部类型</option>
              <option v-for="item in readableTypes" :key="item.key" :value="item.key">{{ item.label }}</option>
            </select>
            <select v-if="tab === 'timeline'" v-model="recordFilters.section">
              <option value="">全部板块</option>
              <option v-for="section in sections" :key="section.key" :value="section.key">{{ section.label }}</option>
            </select>
            <select v-model="recordFilters.taskId">
              <option value="">全部任务</option>
              <option v-for="task in taskOptions" :key="task.techexcel_bug_id" :value="String(task.techexcel_bug_id)">
                #{{ task.techexcel_bug_id }} {{ task.title }}
              </option>
            </select>
            <select v-model="recordFilters.order">
              <option value="desc">最新在前</option>
              <option value="asc">最早在前</option>
            </select>
          </template>
          <template #actions>
            <input v-model="recordFilters.from" type="date" title="开始日期" />
            <input v-model="recordFilters.to" type="date" title="结束日期" />
          </template>
        </UiToolbar>

        <div v-if="records.error" class="state-box error">
          {{ records.error }}
          <button class="btn" @click="loadRecords()">重试</button>
        </div>
        <div v-else-if="records.loading" class="state-box">正在加载记录…</div>
        <UiEmptyState v-else-if="!records.rows.length" icon="report" title="没有符合条件的记录" description="调整筛选条件，或点击右上角新增一条记录。" />
        <Timeline
          v-else
          :records="records.rows"
          :user="user"
          :section-label="sectionLabel"
          :editable="canWrite || canAppend"
          :converting-id="convertingRecordId"
          @edit="startEdit"
          @delete="deleting = $event"
          @open-task="openTask"
          @create-conclusion="createConclusion"
        />
        <UiPager
          :total="records.total"
          :page="records.page"
          :page-size="records.pageSize"
          :page-size-options="[10, 20, 50]"
          @update:page="records.page = $event; loadRecords()"
          @update:pageSize="records.pageSize = $event; loadRecords(true)"
        />
      </section>
    </template>

    <section v-else-if="tab === 'tasks'" class="panel">
      <div class="panel-head">
        <div>
          <h3>项目任务</h3>
          <p class="muted">techexcel 只读任务镜像{{ tasks.syncedAt ? ` · 最近同步 ${tasks.syncedAt.slice(0, 16).replace('T', ' ')}` : '' }}</p>
        </div>
        <span class="count-badge">{{ tasks.total }} 条</span>
      </div>
      <UiToolbar :search="taskFilters.q" placeholder="搜索任务标题或任务号" @update:search="taskFilters.q = $event">
        <template #filters>
          <select v-model="taskFilters.status">
            <option value="">全部状态</option>
            <option v-for="item in tasks.statuses" :key="item.status" :value="item.status">{{ item.status || '无状态' }}（{{ item.count }}）</option>
          </select>
          <select v-model="taskFilters.assignee">
            <option value="">全部负责人</option>
            <option v-for="item in tasks.assignees" :key="item.id" :value="item.id">{{ item.name }}（{{ item.count }}）</option>
          </select>
        </template>
        <template #actions>
          <button class="btn btn-mini" @click="loadTasks()"><AppIcon name="refresh" :size="13" /> 刷新</button>
        </template>
      </UiToolbar>

      <div v-if="tasks.error" class="state-box error">
        {{ tasks.error }}
        <button class="btn" @click="loadTasks()">重试</button>
      </div>
      <UiTable
        v-else
        :columns="taskColumns"
        :rows="tasks.rows"
        row-key="techexcel_bug_id"
        :loading="tasks.loading"
        :sort="{ key: taskFilters.sort, dir: taskFilters.dir }"
        empty-text="没有符合条件的任务"
        @sort="taskFilters.sort = $event.key; taskFilters.dir = $event.dir"
      >
        <template #cell-techexcel_bug_id="{ row }"><span class="code">#{{ row.techexcel_bug_id }}</span></template>
        <template #cell-title="{ row }">
          <div class="task-title">{{ row.title }}</div>
          <span v-if="row.milestone" class="muted">{{ row.milestone }}</span>
        </template>
        <template #cell-status="{ row }"><UiBadge :tone="taskStatusTone(row.status)" dot>{{ row.status || '无状态' }}</UiBadge></template>
        <template #cell-assignee_names="{ row }">{{ row.assignee_names.join('、') || '—' }}</template>
        <template #cell-plan_end="{ row }"><span class="cell-date">{{ formatDate(row.plan_end) }}</span></template>
        <template #cell-actual_end="{ row }"><span class="cell-date">{{ formatDate(row.actual_end) }}</span></template>
        <template #cell-hours="{ row }">{{ formatHours(row.spent_hours) }} / {{ formatHours(row.est_hours) }}</template>
      </UiTable>
      <UiPager
        :total="tasks.total"
        :page="tasks.page"
        :page-size="tasks.pageSize"
        @update:page="tasks.page = $event; loadTasks()"
        @update:pageSize="tasks.pageSize = $event; loadTasks(true)"
      />
    </section>

    <SpreadLinkPanel v-else-if="tab === 'links'" :project="project" />
    <ReportPanel v-else-if="tab === 'report'" :project="project" />
    <UiEmptyState v-else icon="alert" title="当前账号在此项目没有已开放的功能" />

    <UiModal
      v-if="editing"
      :title="editing.record ? '编辑产品特征' : `新增产品特征 · ${sectionLabel(editing.section)}`"
      large
      @close="editing = null"
    >
      <RecordEditor
        :project-code="project.code"
        :section="editing.section"
        :initial="editing.record"
        :types="editorTypes"
        @saved="onSaved"
        @cancel="editing = null"
      />
    </UiModal>

    <UiModal v-if="deleting" title="删除记录" @close="deleting = null">
      <p>确认删除这条记录？对应图片会一并删除，且不可恢复。</p>
      <div class="record-item-body">{{ deleting.content || '（仅图片）' }}</div>
      <template #footer>
        <button class="btn btn-ghost" @click="deleting = null">取消</button>
        <button class="btn btn-primary" @click="confirmDelete">确认删除</button>
      </template>
    </UiModal>
  </div>
</template>

<style scoped>
.project-header-title { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin: 6px 0; }
.project-header-title h1 { margin: 0; font-size: 24px; }
.detail-owners { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.project-meta-strip { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px; margin-top: 22px; border: 1px solid #e3e9f4; border-radius: 12px; background: #e3e9f4; overflow: hidden; }
.project-meta-item { display: grid; gap: 5px; padding: 12px 14px; background: rgba(255,255,255,.7); }
.meta-label { color: var(--faint); font-size: 10px; }
.meta-value { display: flex; align-items: center; gap: 7px; color: #40516e; font-size: 12px; font-weight: 650; }
.meta-value small { color: var(--muted); font-size: 10px; font-weight: 500; }
.project-overview { display: grid; gap: 16px; }
.overview-intro { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; padding: 4px 2px 5px; }
.overview-intro h2 { margin: 0 0 4px; font-size: 20px; }
.overview-intro p { margin: 0; }
.overview-module-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.overview-module { display: grid; min-height: 176px; align-content: start; gap: 10px; padding: 17px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); color: var(--ink); box-shadow: var(--shadow-card); text-align: left; cursor: pointer; transition: border-color .15s, transform .15s, box-shadow .15s; }
.overview-module:hover:not(:disabled) { border-color: var(--primary-border); box-shadow: 0 9px 24px rgba(23,43,77,.08); transform: translateY(-2px); }
.overview-module:disabled { cursor: default; opacity: .72; }
.overview-module-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.overview-module-icon { display: grid; width: 32px; height: 32px; place-items: center; border-radius: 10px; background: var(--primary-soft); color: var(--primary); }
.overview-module-icon-green { background: var(--success-soft); color: var(--success); }
.overview-module-icon-purple { background: var(--purple-soft); color: var(--purple); }
.overview-module-icon-gray { background: #f0f3f8; color: #78869a; }
.overview-module > strong { font-size: 14px; }
.overview-module > span:not(.overview-module-link) { min-height: 38px; color: var(--muted); font-size: 11px; line-height: 1.7; }
.overview-module-link { display: inline-flex; align-items: center; gap: 5px; color: var(--primary); font-size: 11px; font-weight: 650; }
.overview-next-step { display: flex; align-items: center; gap: 12px; padding: 14px 16px; border: 1px solid #dce7fb; border-radius: 13px; background: linear-gradient(90deg, #f4f7ff, #fbfcff); }
.next-step-icon { display: grid; width: 32px; height: 32px; flex: 0 0 32px; place-items: center; border-radius: 9px; background: #e1eaff; color: var(--primary); }
.overview-next-step strong { color: #354d80; font-size: 12px; }
.overview-next-step p { margin: 3px 0 0; color: var(--muted); font-size: 11px; }
.overview-next-step .btn { margin-left: auto; flex: 0 0 auto; }
.task-title { color: #2f4058; font-size: 13px; line-height: 1.5; white-space: pre-wrap; }
.cell-date { white-space: nowrap; }
.ui-tabs { margin-bottom: 18px; }
@media (max-width: 900px) { .overview-module-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .project-meta-strip { grid-template-columns: 1fr; } }
@media (max-width: 640px) { .overview-intro { flex-direction: column; } .overview-module-grid { grid-template-columns: 1fr; } .overview-next-step { align-items: flex-start; flex-wrap: wrap; } .overview-next-step .btn { margin-left: 44px; } }
</style>
