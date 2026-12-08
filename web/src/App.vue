<script setup>
import { computed, ref, onMounted } from 'vue';
import { api } from './api.js';
import ProjectList from './views/ProjectList.vue';
import ProjectDetail from './views/ProjectDetail.vue';
import ProjectDashboard from './views/ProjectDashboard.vue';
import AdminPanel from './components/AdminPanel.vue';
import McpConnectDialog from './components/McpConnectDialog.vue';

const loading = ref(true);
const error = ref('');
const ctx = ref(null);
const current = ref(null);
const view = ref('dashboard');
const mcpOpen = ref(false);
const redirecting = ref(false);
const canAdmin = computed(() => !!(ctx.value?.features?.['admin.project.manage'] || ctx.value?.features?.['admin.feature.manage']));
const pageTitle = computed(() => {
  if (view.value === 'dashboard') return '项目看板';
  if (view.value === 'admin') return '角色与功能';
  return current.value ? current.value.name : '项目列表';
});

async function load() {
  loading.value = true;
  error.value = '';
  redirecting.value = false;
  if (new URLSearchParams(location.search).get('silentSignin') === '1') {
    try { await api.logout(); } catch {}
  }
  try {
    ctx.value = await api.context();
    if (view.value === 'admin' && !canAdmin.value) view.value = 'projects';
  } catch (e) {
    if (e.status === 401) {
      try {
        const config = await api.authConfig();
        if (config.enabled) {
          redirecting.value = true;
          api.loginWithCasdoor(config);
          return;
        }
      } catch (configError) {
        console.error('[auth] 获取 Casdoor 配置失败:', configError);
      }
    }
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}

function navigate(target) {
  view.value = target;
  current.value = null;
}
function openProject(project) {
  current.value = project;
  view.value = 'projects';
}
async function logout() {
  await api.logout();
  ctx.value = null;
  current.value = null;
  view.value = 'projects';
  await load();
}

onMounted(load);
</script>

<template>
  <div class="app-shell">
    <aside class="app-sidebar">
      <div class="brand">
        <div class="brand-mark">G</div>
        <div>
          <div class="brand-title">项目记录</div>
          <div class="brand-sub">PRODUCT WORKSPACE</div>
        </div>
      </div>

      <nav class="side-nav">
        <div class="side-caption">工作区</div>
        <button :class="['side-nav-item', { active: view === 'dashboard' }]" @click="navigate('dashboard')">项目看板</button>
        <button :class="['side-nav-item', { active: view === 'projects' }]" @click="navigate('projects')">项目工作台</button>
        <button v-if="canAdmin" :class="['side-nav-item', { active: view === 'admin' }]" @click="navigate('admin')">角色与功能</button>
      </nav>

      <div class="sidebar-note">
        <div class="sidebar-note-title">产品特征与风险分析</div>
        <div class="sidebar-note-text">按项目沉淀软件、硬件、结构、ID 与产品管理信息，所有操作按本地角色授权。</div>
      </div>
    </aside>

    <div class="app-main">
      <header class="topbar">
        <div class="breadcrumb">
          <span>工作台</span>
          <span>/</span>
          <strong>{{ pageTitle }}</strong>
        </div>
        <div class="topbar-right" v-if="ctx">
          <span v-if="ctx.user.isAdmin" class="tag tag-green">管理员</span>
          <button class="btn btn-secondary btn-mini" @click="mcpOpen = true">MCP 接入</button>
          <div class="user-profile">
            <div class="user-avatar">{{ ctx.user.name.slice(0, 1) }}</div>
            <span class="user-name">{{ ctx.user.name }}</span>
          </div>
          <button v-if="ctx.auth && ctx.auth.casdoor" class="btn btn-ghost btn-mini" @click="logout">退出</button>
        </div>
      </header>

      <main class="page">
        <div v-if="redirecting" class="state-box">正在跳转 Casdoor 登录…</div>
        <div v-else-if="loading" class="state-box">正在加载工作区…</div>
        <div v-else-if="error" class="state-box error">
          <div>{{ error }}</div>
          <button class="btn" @click="load">重新加载</button>
        </div>
        <template v-else-if="ctx">
          <ProjectDashboard v-if="view === 'dashboard'" :ctx="ctx" @open="openProject" />
          <AdminPanel v-else-if="view === 'admin'" :ctx="ctx" @close="navigate('projects')" @changed="load" />
          <ProjectList v-else-if="!current" :ctx="ctx" @open="openProject" @changed="load" />
          <ProjectDetail v-else :project="current" :user="ctx.user" :sections="ctx.sections" @back="current = null" />
        </template>
      </main>
    </div>
    <McpConnectDialog v-if="mcpOpen" @close="mcpOpen = false" />
  </div>
</template>
