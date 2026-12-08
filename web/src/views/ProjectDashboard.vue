<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../api.js';

const props = defineProps({ ctx: { type: Object, required: true } });
const emit = defineEmits(['open']);
const data = ref(null);
const loading = ref(true);
const error = ref('');

const maxSection = computed(() => Math.max(1, ...(data.value?.sectionDistribution || []).map(item => item.count)));
const maxTrend = computed(() => Math.max(1, ...(data.value?.trend || []).map(item => item.count)));
const trendTotal = computed(() => (data.value?.trend || []).reduce((sum, item) => sum + item.count, 0));

async function load() {
  loading.value = true; error.value = '';
  try { data.value = await api.dashboard(); }
  catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
onMounted(load);

const percent = (value, max) => `${Math.round(value / max * 100)}%`;
const barHeight = value => `${Math.max(3, Math.round(value / maxTrend.value * 100))}%`;
const coverage = project => Math.round(project.ownerCount / project.ownerTotal * 100);
const shortDate = value => value ? new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '暂无提交';
const trendLabel = value => value.slice(5).replace('-', '/');

function openProject(code) {
  const project = props.ctx.projects.find(item => item.code === code);
  if (project) emit('open', project);
}
</script>

<template>
  <div class="dashboard-page">
    <div class="workspace-hero">
      <div>
        <div class="eyebrow">PROJECT OVERVIEW</div>
        <h1>项目看板</h1>
        <p class="hero-description">从提交活跃度、板块覆盖和报告产出了解项目进展。{{ data?.scopeNote || '数据按当前账号权限统计。' }}</p>
      </div>
      <button class="btn" :disabled="loading" @click="load">{{ loading ? '刷新中…' : '刷新数据' }}</button>
    </div>

    <div v-if="error" class="state-box error">{{ error }} <button class="btn" @click="load">重试</button></div>
    <div v-else-if="loading" class="state-box">正在汇总项目数据…</div>

    <template v-else-if="data">
      <div class="stats-grid stats-grid-four">
        <div class="stat-card">
          <div class="stat-label">项目总数</div>
          <div class="stat-value">{{ data.totals.projects }}</div>
          <div class="stat-note">{{ data.totals.activeProjects }} 个已有提交</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">产品特征</div>
          <div class="stat-value">{{ data.totals.records }}</div>
          <div class="stat-note">当前可见记录</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">风险报告</div>
          <div class="stat-value">{{ data.totals.reports }}</div>
          <div class="stat-note">当前可查看报告</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">参与人员</div>
          <div class="stat-value">{{ data.totals.contributors }}</div>
          <div class="stat-note">产品特征提交人</div>
        </div>
      </div>

      <div class="dashboard-grid">
        <section class="panel dashboard-card">
          <div class="panel-head">
            <div>
              <h3>板块记录分布</h3>
              <p class="muted">识别信息集中板块和待补充板块</p>
            </div>
          </div>
          <div class="bar-chart">
            <div v-for="item in data.sectionDistribution" :key="item.key" class="bar-row">
              <span class="bar-label">{{ item.label }}</span>
              <div class="bar-track"><div class="bar-fill" :style="{ width: percent(item.count, maxSection) }"></div></div>
              <span class="bar-value">{{ item.count }}</span>
            </div>
          </div>
        </section>

        <section class="panel dashboard-card">
          <div class="panel-head">
            <div>
              <h3>近 7 日提交趋势</h3>
              <p class="muted">共提交 {{ trendTotal }} 条产品特征</p>
            </div>
          </div>
          <div class="trend-chart">
            <div v-for="item in data.trend" :key="item.date" class="trend-column">
              <span class="trend-count">{{ item.count || '' }}</span>
              <div class="trend-track"><div class="trend-bar" :style="{ height: barHeight(item.count) }"></div></div>
              <span class="trend-date">{{ trendLabel(item.date) }}</span>
            </div>
          </div>
        </section>
      </div>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h3>项目活跃情况</h3>
            <p class="muted">负责人覆盖、记录与报告产出</p>
          </div>
        </div>
        <div class="project-table-scroll">
          <div class="project-table">
            <div class="project-row project-row-head">
              <span>项目</span><span>负责人覆盖</span><span>记录</span><span>报告</span><span>最近提交</span>
            </div>
            <button v-for="project in data.projects" :key="project.code" class="project-row" @click="openProject(project.code)">
              <span class="project-cell-name"><strong>{{ project.name }}</strong><small>{{ project.code }}</small></span>
              <span class="coverage-cell">
                <span class="coverage-track"><span class="coverage-fill" :style="{ width: `${coverage(project)}%` }"></span></span>
                <small>{{ project.ownerCount }}/{{ project.ownerTotal }}</small>
              </span>
              <span>{{ project.recordCount }}</span>
              <span>{{ project.reportCount }}</span>
              <span class="muted">{{ shortDate(project.lastRecordAt) }}</span>
            </button>
            <div v-if="!data.projects.length" class="empty-inline">暂无可统计项目。</div>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h3>最新动态</h3>
            <p class="muted">最近提交的产品特征</p>
          </div>
        </div>
        <div class="activity-list">
          <button v-for="record in data.recentRecords" :key="record.id" class="activity-item" @click="openProject(record.projectCode)">
            <span class="activity-dot"></span>
            <span class="activity-main">
              <span class="activity-title"><strong>{{ record.projectName }}</strong><span class="tag tag-blue">{{ record.sectionLabel }}</span></span>
              <span class="activity-excerpt">{{ record.excerpt }}</span>
              <span class="muted">{{ record.authorName }} · {{ shortDate(record.createdAt) }}</span>
            </span>
            <span class="arrow">→</span>
          </button>
          <div v-if="!data.recentRecords.length" class="empty-inline">暂无产品特征动态。</div>
        </div>
      </section>
    </template>
  </div>
</template>
