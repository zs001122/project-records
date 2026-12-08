<script setup>
import { computed, ref, onMounted } from 'vue';
import { api } from './api.js';
import { route, navigate } from './router.js';
import ProjectList from './views/ProjectList.vue';
import ProjectDetail from './views/ProjectDetail.vue';
import ProjectDashboard from './views/ProjectDashboard.vue';
import GuideView from './views/GuideView.vue';
import Standards from './views/Standards.vue';
import ConclusionDocs from './views/ConclusionDocs.vue';
import AdminPanel from './components/AdminPanel.vue';
import McpConnectDialog from './components/McpConnectDialog.vue';
import AppIcon from './components/ui/AppIcon.vue';
import UiToast from './components/ui/UiToast.vue';
import UserAvatar from './components/ui/UserAvatar.vue';

const loading = ref(true);
const error = ref('');
const ctx = ref(null);
const mcpOpen = ref(false);
const redirecting = ref(false);
const drawerOpen = ref(false);

const canAdmin = computed(() => !!(ctx.value?.features?.['admin.project.manage'] || ctx.value?.features?.['admin.feature.manage']));
const navItems = computed(() => [
  { name: 'dashboard', label: '项目看板', icon: 'dashboard' },
  { name: 'projects', label: '项目工作台', icon: 'folder' },
  { name: 'standards', label: '评审标准', icon: 'book' },
  { name: 'conclusions', label: '结论文档', icon: 'report' },
  { name: 'guide', label: '采集指引', icon: 'guide' },
  ...(canAdmin.value ? [{ name: 'admin', label: '角色与功能', icon: 'settings' }] : [])
]);
const currentProject = computed(() => {
  if (route.name !== 'project') return null;
  return ctx.value?.projects.find(project => project.code === route.params.code) || null;
});
const pageTitle = computed(() => {
  if (route.name === 'dashboard') return '项目看板';
  if (route.name === 'guide') return '采集指引';
  if (route.name === 'standards') return '评审标准库';
  if (route.name === 'conclusions') return '结论文档';
  if (route.name === 'admin') return '角色与功能';
  if (route.name === 'project') return currentProject.value?.name || route.params.code;
  return '项目工作台';
});

async function load() {
  loading.value = true;
  error.value = '';
  redirecting.value = false;
  if (new URLSearchParams(location.search).get('silentSignin') === '1') {
    try { await api.logout(); } catch { /* 忽略退出失败 */ }
  }
  try {
    ctx.value = await api.context();
    if (route.name === 'admin' && !canAdmin.value) navigate({ name: 'projects' }, { replace: true });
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

function go(name) {
  drawerOpen.value = false;
  navigate({ name, params: name === 'admin' ? { section: route.params.section || 'features' } : {} });
}
function openProject(project) {
  navigate({ name: 'project', params: { code: project.code } });
}
async function logout() {
  await api.logout();
  ctx.value = null;
  await load();
}

onMounted(load);
</script>

<template>
  <div class="app-shell">
    <div v-if="drawerOpen" class="drawer-overlay" @click="drawerOpen = false"></div>
    <aside :class="['app-sidebar', { open: drawerOpen }]">
      <div class="brand">
        <div class="brand-mark">G</div>
        <div>
          <div class="brand-title">项目记录</div>
          <div class="brand-sub">GVS KNOWLEDGE BASE</div>
        </div>
      </div>

      <nav class="side-nav">
        <div class="side-caption">工作区</div>
        <button
          v-for="item in navItems"
          :key="item.name"
          :class="['side-nav-item', { active: route.name === item.name || (item.name === 'projects' && route.name === 'project') }]"
          @click="go(item.name)"
        >
          <AppIcon :name="item.icon" :size="16" />
          {{ item.label }}
        </button>
      </nav>

      <div class="sidebar-note">
        <div class="sidebar-note-title">研发过程信息收集</div>
        <div class="sidebar-note-text">项目、任务与产品特征统一沉淀，支持按板块授权填写与风险分析。</div>
      </div>
    </aside>

    <div class="app-main">
      <header class="topbar">
        <button class="btn btn-ghost btn-mini drawer-toggle" aria-label="打开导航" @click="drawerOpen = !drawerOpen">
          <AppIcon name="menu" :size="18" />
        </button>
        <div class="breadcrumb">
          <span>工作台</span>
          <span>/</span>
          <strong>{{ pageTitle }}</strong>
        </div>
        <div class="topbar-right" v-if="ctx">
          <span v-if="ctx.user.isAdmin" class="tag tag-green">管理员</span>
          <button class="btn btn-secondary btn-mini" @click="mcpOpen = true">MCP 接入</button>
          <div class="user-profile">
            <UserAvatar :name="ctx.user.name" :size="28" />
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
          <ProjectDashboard v-if="route.name === 'dashboard'" :ctx="ctx" @open="openProject" />
          <GuideView v-else-if="route.name === 'guide'" />
          <Standards v-else-if="route.name === 'standards'" :ctx="ctx" />
          <ConclusionDocs v-else-if="route.name === 'conclusions'" :ctx="ctx" />
          <ProjectList v-else-if="route.name === 'projects'" :ctx="ctx" @open="openProject" @changed="load" />
          <ProjectDetail
            v-else-if="route.name === 'project'"
            :project="currentProject"
            :user="ctx.user"
            :sections="ctx.sections"
            @back="go('projects')"
          />
          <AdminPanel
            v-else-if="route.name === 'admin' && canAdmin"
            :ctx="ctx"
            :section="route.params.section || 'features'"
            @changed="load"
          />
        </template>
      </main>
    </div>
    <McpConnectDialog v-if="mcpOpen" @close="mcpOpen = false" />
    <UiToast />
  </div>
</template>
