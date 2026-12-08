<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { api } from '../api.js';
import RecordEditor from '../components/RecordEditor.vue';
import Timeline from '../components/Timeline.vue';
import ReportPanel from '../components/ReportPanel.vue';

const props = defineProps({ project: Object, user: Object, sections: Array });
const emit = defineEmits(['back']);

const feature = key => !!props.project.features?.[key];
const canMine = computed(() => props.project.writable.length > 0 && feature('record.product_feature.read.mine'));
const canTimeline = computed(() => feature('timeline.product_feature.read.all'));
const canReport = computed(() => feature('report.view'));
const canWrite = computed(() => feature('record.product_feature.write'));
const canAppend = computed(() => feature('timeline.product_feature.append'));
const initialTab = () => canMine.value ? 'mine' : (canTimeline.value ? 'timeline' : (canReport.value ? 'report' : ''));

const tab = ref(initialTab());
const records = ref([]);
const loading = ref(false);
const error = ref('');
const activeSection = ref(props.project.writable[0] || '');
const appendSection = ref(props.project.writable[0] || 'manager');
const editing = ref(null);

const writableSections = computed(() => props.project.writable
  .map(k => props.sections.find(s => s.key === k)).filter(Boolean));
const sectionLabel = (key) => props.sections.find(s => s.key === key)?.label || key;
const myRecords = computed(() => records.value.filter(r => r.section === activeSection.value && r.author_id === props.user.id));
const timelineRecords = computed(() => records.value);

async function load() {
  if (!canMine.value && !canTimeline.value) { records.value = []; return; }
  loading.value = true; error.value = '';
  try { records.value = (await api.records(props.project.code)).records; }
  catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
onMounted(load);
watch(() => props.project.code, () => {
  tab.value = initialTab();
  activeSection.value = props.project.writable[0] || '';
  editing.value = null;
  load();
});

function startCreate(section) {
  if (!canWrite.value && !canAppend.value) return;
  editing.value = { section };
}
function startEdit(record) { editing.value = { section: record.section, record }; }
function onSaved() { editing.value = null; load(); }
async function remove(record) {
  if (!confirm('确认删除这条记录？对应图片会一并删除，且不可恢复。')) return;
  try { await api.deleteRecord(record.id); await load(); }
  catch (e) { alert(e.message); }
}
</script>

<template>
  <div>
    <button class="back-link" @click="emit('back')">← 返回项目列表</button>

    <section class="detail-hero">
      <div class="eyebrow">PROJECT DETAIL</div>
      <div class="project-header">
        <div>
          <div class="project-code">{{ project.code }}</div>
          <h1>{{ project.name }}</h1>
        </div>
        <div class="role-row">
          <span v-if="canWrite" class="tag tag-blue" v-for="s in writableSections" :key="s.key">可填写 · {{ s.label }}</span>
          <span class="tag tag-green" v-if="canTimeline">完整时间轴</span>
          <span class="tag tag-green" v-if="project.features?.['report.generate']">可生成报告</span>
          <span class="tag">{{ records.length }} 条记录</span>
        </div>
      </div>
    </section>

    <div v-if="error" class="state-box error">{{ error }} <button class="btn" @click="load">重试</button></div>

    <section v-if="editing" class="panel editor-panel">
      <div class="panel-head">
        <div>
          <h3>{{ editing.record ? '编辑产品特征' : '新增产品特征' }}</h3>
          <p class="muted">文字与截图至少保留一项，保存后立即进入项目时间轴。</p>
        </div>
        <button class="btn btn-ghost" @click="editing = null">关闭</button>
      </div>
      <label v-if="canAppend && !editing.record && tab === 'timeline'" class="field-label">
        记录板块
        <select v-model="appendSection">
          <option v-for="s in sections" :key="s.key" :value="s.key">{{ s.label }}</option>
        </select>
      </label>
      <RecordEditor
        :project-code="project.code"
        :section="tab === 'timeline' && !editing.record ? appendSection : editing.section"
        :initial="editing.record"
        @saved="onSaved"
        @cancel="editing = null"
      />
    </section>

    <div class="tabs">
      <button v-if="canMine" :class="['tab', { active: tab === 'mine' }]" @click="tab = 'mine'">我的板块</button>
      <button v-if="canTimeline" :class="['tab', { active: tab === 'timeline' }]" @click="tab = 'timeline'">项目时间轴</button>
      <button v-if="canReport" :class="['tab', { active: tab === 'report' }]" @click="tab = 'report'">风险分析报告</button>
    </div>

    <div v-if="loading" class="state-box">正在加载项目内容…</div>

    <div v-else-if="tab === 'mine' && canMine" class="panel">
      <div class="section-tabs">
        <button v-for="s in writableSections" :key="s.key" :class="['section-tab', { active: activeSection === s.key }]" @click="activeSection = s.key">
          {{ s.label }}
        </button>
      </div>
      <div class="panel-head">
        <div>
          <h3>{{ sectionLabel(activeSection) }} · 产品特征</h3>
          <p class="muted">仅显示你提交的记录，每次提交都会生成一条新记录。</p>
        </div>
        <button v-if="canWrite" class="btn btn-primary" @click="startCreate(activeSection)">＋ 新增记录</button>
      </div>

      <div v-if="!myRecords.length" class="empty-inline">暂无记录。点击“新增记录”，输入文字或粘贴截图。</div>
      <div v-for="r in myRecords" :key="r.id" class="record-card">
        <div class="record-meta">
          <span class="tag tag-gray">{{ sectionLabel(r.section) }}</span>
          <span>{{ r.author_name }}</span>
          <span class="muted">{{ new Date(r.created_at).toLocaleString('zh-CN') }}</span>
          <span v-if="r.updated_at !== r.created_at" class="muted">（已编辑）</span>
          <span class="spacer"></span>
          <template v-if="canWrite">
            <button class="btn btn-mini" @click="startEdit(r)">编辑</button>
            <button class="btn btn-mini btn-danger" @click="remove(r)">删除</button>
          </template>
        </div>
        <div class="record-content">{{ r.content || '（仅图片）' }}</div>
        <div class="thumbs" v-if="r.images.length">
          <a v-for="img in r.images" :key="img" :href="img" target="_blank"><img :src="img" alt="截图" /></a>
        </div>
      </div>
    </div>

    <div v-else-if="tab === 'timeline' && canTimeline" class="panel">
      <div class="panel-head">
        <div>
          <h3>项目产品特征时间轴</h3>
          <p class="muted">按提交时间展示全部板块记录，他人内容保持只读。</p>
        </div>
        <button v-if="canAppend" class="btn btn-primary" @click="startCreate(appendSection)">＋ 追加内容</button>
      </div>
      <Timeline
        :records="timelineRecords"
        :user="user"
        :section-label="sectionLabel"
        :editable="canWrite || canAppend"
        @edit="startEdit"
        @delete="remove"
      />
    </div>

    <ReportPanel v-else-if="tab === 'report' && canReport" :project="project" />
    <div v-else class="empty-card">当前账号在此项目没有已开放的功能。</div>
  </div>
</template>
