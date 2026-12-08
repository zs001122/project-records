<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import UiStatCard from '../components/ui/UiStatCard.vue';
import UiSparkline from '../components/ui/UiSparkline.vue';
import UiTable from '../components/ui/UiTable.vue';
import UiBadge from '../components/ui/UiBadge.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import UserAvatar from '../components/ui/UserAvatar.vue';
import AppIcon from '../components/ui/AppIcon.vue';
import { formatDateTime, formatNumber } from '../domain/format.js';
import { taskStatusTone, recordTypeLabel, recordTypeTone } from '../domain/recordTypes.js';

const props = defineProps({ ctx: { type: Object, required: true } });
const emit = defineEmits(['open']);

const data = ref(null);
const loading = ref(true);
const error = ref('');
const range = ref(7);
const projectCode = ref('');
const sort = ref({ key: 'lastRecordAt', dir: 'desc' });

const sectionMax = computed(() => Math.max(1, ...(data.value?.sectionDistribution || []).map(item => item.count)));
const taskStatusMax = computed(() => Math.max(1, ...(data.value?.taskStatusDistribution || []).map(item => item.count)));
const recordTypeMax = computed(() => Math.max(1, ...(data.value?.recordTypeDistribution || []).map(item => item.count)));
const taskCategoryMax = computed(() => Math.max(1, ...(data.value?.taskCategoryDistribution || []).map(item => item.count)));
const tagMax = computed(() => Math.max(1, ...(data.value?.tagDistribution || []).map(item => item.count)));
const trendPoints = computed(() => (data.value?.trend || []).map(item => ({ label: item.date, value: item.count })));
const trendTotal = computed(() => (data.value?.trend || []).reduce((sum, item) => sum + item.count, 0));
const columns = [
  { key: 'name', title: '项目', sortable: true },
  { key: 'coverage', title: '负责人覆盖', width: '140px', sortable: true },
  { key: 'recordCount', title: '记录', width: '80px', align: 'right', sortable: true },
  { key: 'taskCount', title: '任务', width: '80px', align: 'right', sortable: true },
  { key: 'lastRecordAt', title: '最近提交', width: '140px', sortable: true }
];
const sortedProjects = computed(() => {
  const rows = (data.value?.projects || []).map(project => ({
    ...project,
    coverage: Math.round(project.ownerCount / project.ownerTotal * 100)
  }));
  const { key, dir } = sort.value;
  return rows.sort((a, b) => {
    let result = 0;
    if (key === 'name') result = a.name.localeCompare(b.name, 'zh-Hans-CN');
    else if (key === 'coverage') result = a.coverage - b.coverage;
    else if (key === 'recordCount' || key === 'taskCount') result = a[key] - b[key];
    else result = String(a.lastRecordAt || '').localeCompare(String(b.lastRecordAt || ''));
    return (dir === 'asc' ? 1 : -1) * result;
  });
});

async function load() {
  loading.value = true;
  error.value = '';
  try {
    data.value = await api.dashboard({ range: range.value, projectCode: projectCode.value });
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch([range, projectCode], load);

function openProject(code) {
  const project = props.ctx.projects.find(item => item.code === code);
  if (project) emit('open', project);
}
const percent = (value, max) => `${Math.round(value / max * 100)}%`;
</script>

<template>
  <div class="dashboard-page">
    <div class="workspace-hero">
      <div>
        <div class="eyebrow">PROJECT OVERVIEW</div>
        <h1>项目看板</h1>
        <p class="hero-description">{{ data?.scopeNote || '数据按当前账号权限统计。' }}任务统计来自 techexcel 只读镜像。</p>
      </div>
      <div class="page-head-actions">
        <select v-model="projectCode" class="dashboard-project-filter">
          <option value="">全部项目</option>
          <option v-for="project in ctx.projects" :key="project.code" :value="project.code">{{ project.code }} · {{ project.name }}</option>
        </select>
        <div class="ui-segmented">
          <button :class="{ active: range === 7 }" @click="range = 7">近 7 天</button>
          <button :class="{ active: range === 30 }" @click="range = 30">近 30 天</button>
        </div>
        <button class="btn" :disabled="loading" @click="load"><AppIcon name="refresh" :size="14" /> {{ loading ? '刷新中…' : '刷新' }}</button>
      </div>
    </div>

    <div v-if="error" class="state-box error">
      {{ error }}
      <button class="btn" @click="load">重试</button>
    </div>
    <div v-else-if="loading && !data" class="state-box">正在汇总项目数据…</div>

    <template v-else-if="data">
      <div class="stats-grid stats-grid-four">
        <UiStatCard label="项目总数" :value="formatNumber(data.totals.projects)" icon="folder" :note="`${data.totals.activeProjects} 个项目已有提交`" />
        <UiStatCard label="研发过程记录" :value="formatNumber(data.totals.records)" icon="report" tone="green" :note="`${data.totals.contributors} 位提交人`" />
        <UiStatCard label="任务总数" :value="formatNumber(data.totals.tasks)" icon="task" tone="purple" :note="`未完成 ${formatNumber(data.totals.openTasks)} 条`" />
        <UiStatCard label="风险分析报告" :value="formatNumber(data.totals.reports)" icon="book" tone="amber" note="按当前账号可见范围统计" />
        <UiStatCard label="滚动跟进表格" :value="formatNumber(data.totals.spreadLinks)" icon="link" note="平台只登记链接，内容留在共享表格" />
      </div>

      <div class="dashboard-grid">
        <section class="panel dashboard-card">
          <div class="panel-head">
            <div>
              <h3>提交趋势</h3>
              <p class="muted">近 {{ range }} 天共提交 {{ trendTotal }} 条研发过程记录</p>
            </div>
          </div>
          <UiSparkline :points="trendPoints" :height="190" />
        </section>

        <section class="panel dashboard-card">
          <div class="panel-head">
            <div>
              <h3>板块记录分布</h3>
              <p class="muted">按板块统计当前可见记录</p>
            </div>
          </div>
          <div class="bar-chart">
            <div v-for="item in data.sectionDistribution" :key="item.key" class="bar-row">
              <span class="bar-label">{{ item.label }}</span>
              <div class="bar-track"><div class="bar-fill" :style="{ width: percent(item.count, sectionMax) }"></div></div>
              <span class="bar-value">{{ item.count }}</span>
            </div>
          </div>
        </section>

        <section class="panel dashboard-card">
          <div class="panel-head">
            <div>
              <h3>记录类型分布</h3>
              <p class="muted">六类研发过程记录的类型构成</p>
            </div>
          </div>
          <div class="bar-chart">
            <div v-for="item in data.recordTypeDistribution" :key="item.type" class="bar-row">
              <span class="bar-label"><UiBadge :tone="recordTypeTone(item.type)">{{ recordTypeLabel(item.type) }}</UiBadge></span>
              <div class="bar-track"><div class="bar-fill" :style="{ width: percent(item.count, recordTypeMax) }"></div></div>
              <span class="bar-value">{{ item.count }}</span>
            </div>
          </div>
        </section>

        <section class="panel dashboard-card">
          <div class="panel-head">
            <div>
              <h3>任务状态分布</h3>
              <p class="muted">techexcel 任务镜像，按状态聚合</p>
            </div>
          </div>
          <UiEmptyState v-if="!data.taskStatusDistribution.length" icon="task" title="还没有任务数据" description="管理员在 techexcel 导入页上传导出文件后，这里会显示任务分布。" />
          <div v-else class="bar-chart">
            <div v-for="item in data.taskStatusDistribution" :key="item.status" class="bar-row">
              <span class="bar-label"><UiBadge :tone="taskStatusTone(item.status)">{{ item.status || '无状态' }}</UiBadge></span>
              <div class="bar-track"><div class="bar-fill" :style="{ width: percent(item.count, taskStatusMax) }"></div></div>
              <span class="bar-value">{{ item.count }}</span>
            </div>
          </div>
        </section>

        <section class="panel dashboard-card">
          <div class="panel-head">
            <div>
              <h3>任务分类分布</h3>
              <p class="muted">按 techexcel 任务分类统计，最多显示 10 类</p>
            </div>
          </div>
          <UiEmptyState v-if="!data.taskCategoryDistribution?.length" icon="task" title="暂无任务分类" />
          <div v-else class="bar-chart">
            <div v-for="item in data.taskCategoryDistribution" :key="item.category" class="bar-row">
              <span class="bar-label" :title="item.category">{{ item.category }}</span>
              <div class="bar-track"><div class="bar-fill" :style="{ width: percent(item.count, taskCategoryMax) }"></div></div>
              <span class="bar-value">{{ item.count }}</span>
            </div>
          </div>
        </section>

        <section class="panel dashboard-card">
          <div class="panel-head">
            <div>
              <h3>记录标签分布</h3>
              <p class="muted">当前可见记录中使用最多的 12 个标签</p>
            </div>
          </div>
          <UiEmptyState v-if="!data.tagDistribution?.length" icon="tag" title="暂无标签" description="在记录编辑器中添加标签后，这里会显示标签分布。" />
          <div v-else class="bar-chart">
            <div v-for="item in data.tagDistribution" :key="item.tag" class="bar-row">
              <span class="bar-label"><UiBadge tone="gray">#{{ item.tag }}</UiBadge></span>
              <div class="bar-track"><div class="bar-fill" :style="{ width: percent(item.count, tagMax) }"></div></div>
              <span class="bar-value">{{ item.count }}</span>
            </div>
          </div>
          <div v-if="data.latestSnapshotDate" class="snapshot-note">每日维度快照：{{ data.latestSnapshotDate }}</div>
        </section>

        <section class="panel dashboard-card">
          <div class="panel-head">
            <div>
              <h3>最新动态</h3>
              <p class="muted">最近提交的研发过程记录，点击可进入项目</p>
            </div>
          </div>
          <UiEmptyState v-if="!data.recentRecords.length" icon="inbox" title="暂无提交" />
          <div v-else class="activity-list">
            <button v-for="record in data.recentRecords" :key="record.id" class="activity-item" @click="openProject(record.projectCode)">
              <UserAvatar :name="record.authorName" :size="26" />
              <div class="activity-main">
                <div class="activity-title">
                  <UiBadge tone="blue">{{ record.sectionLabel }}</UiBadge>
                  <strong>{{ record.projectName }}</strong>
                </div>
                <span class="activity-excerpt">{{ record.excerpt }}</span>
                <span class="muted">{{ record.authorName }} · {{ formatDateTime(record.createdAt) }}</span>
              </div>
              <AppIcon name="right" :size="14" />
            </button>
          </div>
        </section>
      </div>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h3>项目活跃情况</h3>
            <p class="muted">点击表头可排序，点击行进入项目</p>
          </div>
        </div>
        <UiTable
          :columns="columns"
          :rows="sortedProjects"
          row-key="code"
          :sort="sort"
          clickable
          empty-text="当前账号下还没有可见项目"
          @sort="sort = $event"
          @row-click="row => openProject(row.code)"
        >
          <template #cell-name="{ row }">
            <div>{{ row.name }}</div>
            <span class="code">{{ row.code }}</span>
          </template>
          <template #cell-coverage="{ row }">
            <div class="coverage-cell">
              <div class="coverage-track"><span class="coverage-fill" :style="{ width: `${row.coverage}%` }"></span></div>
              <small>{{ row.ownerCount }}/{{ row.ownerTotal }}</small>
            </div>
          </template>
          <template #cell-lastRecordAt="{ row }">{{ row.lastRecordAt ? formatDateTime(row.lastRecordAt) : '暂无提交' }}</template>
        </UiTable>
      </section>
    </template>
  </div>
</template>

<style scoped>
.dashboard-project-filter { max-width: 320px; min-height: 36px; padding: 6px 10px; border: 1px solid var(--line-strong); border-radius: var(--radius-md); background: #fff; color: var(--ink); font-size: 12px; }
.snapshot-note { margin-top: 12px; color: var(--muted); font-size: 10px; text-align: right; }
</style>
