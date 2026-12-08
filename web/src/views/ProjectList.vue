<script setup>
import { computed, ref } from 'vue';
import ProjectForm from '../components/ProjectForm.vue';

const props = defineProps({ ctx: { type: Object, required: true } });
const emit = defineEmits(['open', 'changed']);

const isAdmin = computed(() => !!props.ctx.user.isAdmin);
const canManageProjects = computed(() => !!props.ctx.features?.['admin.project.manage']);
const writableProjects = computed(() => props.ctx.projects.filter(project => project.writable.length).length);
const managerProjects = computed(() => props.ctx.projects.filter(project => project.canViewAll).length);
const editing = ref(null);

const label = (key) => props.ctx.sections.find(s => s.key === key)?.label || key;
const ownerText = (p) => props.ctx.sections
  .filter(s => p.owners?.[s.key])
  .map(s => `${label(s.key)}：${p.owners[s.key].name}`)
  .join('　');
</script>

<template>
  <div>
    <div class="workspace-hero">
      <div>
        <div class="eyebrow">PROJECT WORKSPACE</div>
        <h1>{{ isAdmin ? '项目工作台' : '我的项目' }}</h1>
        <p class="hero-description">
          {{ isAdmin ? '集中管理项目和负责人，也可以进入任意项目查看产品特征与风险分析。角色与功能已移至左侧独立菜单。' : '这里展示与你相关的项目。进入后可填写负责板块、查看时间轴或阅读风险分析报告。' }}
        </p>
      </div>
      <div class="page-head-actions">
        <button v-if="canManageProjects && !editing" class="btn btn-primary" @click="editing = {}">＋ 新建项目</button>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">可见项目</div>
        <div class="stat-value">{{ ctx.projects.length }}</div>
        <div class="stat-note">按项目归属与管理权限计算</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">可填写项目</div>
        <div class="stat-value">{{ writableProjects }}</div>
        <div class="stat-note">至少拥有一个板块填写权限</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">管理视角</div>
        <div class="stat-value">{{ managerProjects }}</div>
        <div class="stat-note">可查看完整项目时间轴</div>
      </div>
    </div>

    <ProjectForm
      v-if="canManageProjects && editing"
      :project="editing.code ? editing : null"
      :sections="ctx.sections"
      @saved="editing = null; emit('changed')"
      @cancel="editing = null"
    />

    <div class="card-grid">
      <article
        class="project-card"
        v-for="p in ctx.projects"
        :key="p.code"
        tabindex="0"
        @click="!editing && emit('open', p)"
        @keydown.enter="!editing && emit('open', p)"
      >
        <div class="card-top">
          <span class="project-code">{{ p.code }}</span>
          <span class="tag tag-blue" v-if="p.canViewAll">管理视角</span>
        </div>
        <h2>{{ p.name }}</h2>
        <div class="card-labels">
          <span class="tag tag-blue" v-for="s in p.writable" :key="s">可填写 · {{ label(s) }}</span>
          <span v-if="!p.writable.length" class="tag">只读访问</span>
        </div>
        <p v-if="canManageProjects" class="owner-text">{{ ownerText(p) || '尚未指定负责人' }}</p>
        <div class="card-foot">
          <span class="enter-link">进入项目 <span class="arrow">→</span></span>
          <div class="card-foot-actions">
            <button v-if="canManageProjects" class="btn btn-mini" @click.stop="editing = p">设置负责人</button>
          </div>
        </div>
      </article>
    </div>

    <div v-if="!ctx.projects.length && !editing" class="empty-card">
      {{ isAdmin ? '还没有项目。点击“新建项目”创建第一个工作区。' : '当前账号没有归属项目，请联系项目管理员分配角色。' }}
    </div>
  </div>
</template>
