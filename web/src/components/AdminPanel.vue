<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import { navigate } from '../router.js';
import UserSelect from './UserSelect.vue';
import TechExcelPanel from './TechExcelPanel.vue';
import OpenApiPanel from './OpenApiPanel.vue';
import AppIcon from './ui/AppIcon.vue';
import UiBadge from './ui/UiBadge.vue';

const props = defineProps({
  ctx: { type: Object, required: true },
  section: { type: String, default: 'features' }
});
const emit = defineEmits(['close', 'changed']);

const canRoles = computed(() => !!props.ctx.features?.['admin.project.manage']);
const canFeatures = computed(() => !!props.ctx.features?.['admin.feature.manage']);
const canOpenApi = computed(() => canRoles.value && !!props.ctx.user.isAdmin);
const canGovernance = computed(() => canRoles.value || canFeatures.value);
const tab = computed(() => {
  const fallback = canGovernance.value ? 'governance' : 'features';
  if (props.section === 'open-api') return canOpenApi.value ? 'open-api' : fallback;
  if (props.section === 'audit') return canRoles.value ? 'audit' : fallback;
  if (props.section === 'bindings') return canRoles.value ? 'bindings' : fallback;
  if (props.section === 'wecom') return canRoles.value ? 'wecom' : fallback;
  if (props.section === 'grants') return canRoles.value ? 'grants' : fallback;
  if (props.section === 'standards') return canRoles.value ? 'standards' : fallback;
  return ['governance', 'features', 'roles', 'techexcel'].includes(props.section) ? props.section : fallback;
});
function selectTab(key) {
  navigate({ name: 'admin', params: { section: key } });
}
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const notice = ref('');
const featureData = ref(null);
const roleData = ref(null);
const governanceData = ref(null);
const auditData = ref(null);
const auditLoading = ref(false);
const bindingRows = ref([]);
const bindingText = ref('');
const bindingPreview = ref(null);
const bindingBusy = ref(false);
const bindingCreateMissing = ref(false);
const botMappings = ref([]);
const botProjects = ref([]);
const botMappingBusy = ref(false);
const standardsGovernance = ref(null);
const standardsGovernanceLoading = ref(false);
const grantProjectCode = ref('');
const grantRows = ref([]);
const grantUserId = ref('');
const grantCapabilities = ref([]);
const grantExpiresAt = ref('');
const grantLoading = ref(false);
const grantSaving = ref(false);

const featureKey = ref('record.product_feature.write');
const scope = ref('global');
const targetKey = ref('');
const enabled = ref(true);
const featureUserDirty = ref(false);
const userId = ref('');
const roleUserDirty = ref(false);
const selectedRoles = ref([]);
const roleKey = ref('sys_admin');
const roleCapabilities = ref([]);

const systemRoles = computed(() => roleData.value?.roles.filter(role => role.scope === 'system') || []);
const systemUserRoles = computed(() => roleData.value?.userRoles.filter(item => item.scope === 'system') || []);
const selectedUser = computed(() => roleData.value?.users.find(user => user.id === userId.value) || null);
const selectedRole = computed(() => roleData.value?.roles.find(role => role.key === roleKey.value) || null);
const featureTargetReady = computed(() => scope.value === 'global' || (!!targetKey.value.trim() && !featureUserDirty.value));
const boundUserCount = computed(() => new Set(systemUserRoles.value.map(item => item.user_id)).size);
const scopeLabels = { global: '全局默认', project: '项目覆盖', user: '用户覆盖' };
const scopeDescriptions = { global: '作为所有项目的默认策略', project: '只影响指定项目', user: '优先于项目和全局策略' };
const capabilityMeta = {
  'admin:project': ['项目管理', '创建项目、编辑信息并设置负责人', '系统管理'],
  'admin:feature': ['功能管理', '配置全局、项目和用户级功能开关', '系统管理'],
  'timeline:all': ['查看全部时间轴', '查看项目内所有人员提交的记录', '时间轴与报告'],
  'timeline:append': ['追加任意板块', '以经理身份补充任意板块记录', '时间轴与报告'],
  'report:view': ['查看风险报告', '阅读项目风险分析报告及历史版本', '时间轴与报告'],
  'report:generate': ['生成风险报告', '基于产品特征生成新的分析报告', '时间轴与报告'],
  'section:software': ['软件板块', '填写和维护软件产品特征', '板块填写'],
  'section:hardware': ['硬件板块', '填写和维护硬件产品特征', '板块填写'],
  'section:structure': ['结构板块', '填写和维护结构产品特征', '板块填写'],
  'section:id': ['ID 板块', '填写和维护 ID 产品特征', '板块填写'],
  'section:manager': ['项目经理板块', '填写和维护项目管理特征', '板块填写'],
  'section:product': ['产品经理板块', '填写和维护产品管理特征', '板块填写']
};
const capabilityGroups = computed(() => {
  const groups = [];
  for (const capability of roleData.value?.allowedCapabilities || []) {
    const meta = capabilityMeta[capability] || [capability, '自定义角色能力', '其他能力'];
    let group = groups.find(item => item.label === meta[2]);
    if (!group) { group = { label: meta[2], items: [] }; groups.push(group); }
    group.items.push({ key: capability, label: meta[0], description: meta[1] });
  }
  return groups;
});
const projectBindingSummary = computed(() => {
  const summary = { total: governanceData.value?.binding?.total || props.ctx.projects?.length || 0, complete: governanceData.value?.binding?.statuses?.complete || 0, incomplete: governanceData.value?.binding?.statuses?.incomplete || 0, stale: governanceData.value?.binding?.statuses?.stale || 0 };
  if (governanceData.value?.binding) return summary;
  for (const project of props.ctx.projects || []) {
    const status = project.ownerBinding?.status || 'incomplete';
    if (status === 'complete') summary.complete += 1;
    else if (status === 'stale') summary.stale += 1;
    else summary.incomplete += 1;
  }
  return summary;
});
const governanceChecks = computed(() => [
  { key: 'identity', label: '身份与权限', detail: '平台用户、系统角色和功能策略', status: roleData.value || featureData.value ? 'ready' : 'pending', action: canRoles.value ? 'roles' : 'features' },
  { key: 'binding', label: '项目与人员绑定', detail: `${projectBindingSummary.value.complete}/${projectBindingSummary.value.total} 个项目完成负责人绑定`, status: projectBindingSummary.value.stale || projectBindingSummary.value.incomplete ? 'attention' : 'ready', action: 'bindings' },
  { key: 'source', label: 'TechExcel 原始数据', detail: '原始快照、预处理规则和逐行审计', status: canRoles.value ? 'ready' : 'pending', action: canRoles.value ? 'techexcel' : 'features' },
  { key: 'wecom', label: '企微机器人采集', detail: governanceData.value?.bot?.configured ? `已配置，${governanceData.value.bot.projectMapCount || 0} 个会话映射` : '尚未配置回调凭证', status: governanceData.value?.bot?.configured ? 'ready' : 'attention', action: 'wecom' },
  { key: 'trace', label: '审计与开放接口', detail: `${governanceData.value?.recentAudit?.length || 0} 条最近操作，开放接口${canOpenApi.value ? '可用' : '待配置'}`, status: governanceData.value?.recentAudit ? 'ready' : 'pending', action: 'audit' }
]);
const governanceReadyCount = computed(() => governanceChecks.value.filter(item => item.status === 'ready').length);
function governanceStatusLabel(status) {
  return status === 'ready' ? '已具备' : status === 'attention' ? '需要处理' : '待配置';
}
function governanceStatusTone(status) {
  return status === 'ready' ? 'green' : status === 'attention' ? 'amber' : 'gray';
}
function governanceAction(action) {
  if (action === 'projects' || action === 'inbox') return navigate({ name: action });
  if (['governance', 'features', 'roles', 'techexcel', 'open-api', 'audit', 'bindings', 'grants', 'standards', 'wecom'].includes(action)) return selectTab(action);
}

const projectGrantCapabilities = computed(() => (roleData.value?.allowedCapabilities || []).filter(key => key.startsWith('section:') || ['timeline:all', 'timeline:append', 'report:view', 'report:generate'].includes(key)));
const grantCapabilityGroups = computed(() => [
  { label: '板块填写', items: projectGrantCapabilities.value.filter(key => key.startsWith('section:')) },
  { label: '时间轴与报告', items: projectGrantCapabilities.value.filter(key => !key.startsWith('section:')) }
]);
const grantSelectedProject = computed(() => props.ctx.projects?.find(item => item.code === grantProjectCode.value) || null);
const grantSelectedUser = computed(() => roleData.value?.users?.find(item => item.id === grantUserId.value) || null);
function capabilityLabel(key) { return capabilityMeta[key]?.[0] || key; }
async function loadProjectGrants() {
  if (!grantProjectCode.value) { grantRows.value = []; return; }
  grantLoading.value = true;
  try { grantRows.value = (await api.grants(grantProjectCode.value)).grants || []; }
  catch (e) { error.value = e.message; }
  finally { grantLoading.value = false; }
}
async function saveProjectGrant() {
  if (!grantProjectCode.value || !grantUserId.value) { error.value = '请选择项目和平台用户'; return; }
  grantSaving.value = true; error.value = ''; notice.value = '';
  try {
    await api.updateGrant(grantProjectCode.value, {
      userId: grantUserId.value,
      capabilities: grantCapabilities.value,
      expiresAt: grantExpiresAt.value ? new Date(grantExpiresAt.value).toISOString() : null
    });
    notice.value = grantCapabilities.value.length ? '项目授权已保存。' : '项目授权已撤销。';
    grantCapabilities.value = [];
    grantExpiresAt.value = '';
    await loadProjectGrants();
  } catch (e) { error.value = e.message; }
  finally { grantSaving.value = false; }
}
function editProjectGrant(row) {
  grantUserId.value = row.user_id;
  grantCapabilities.value = [...(row.capabilities || [])];
  grantExpiresAt.value = row.expires_at ? new Date(row.expires_at).toISOString().slice(0, 16) : '';
}

function userName(id) {
  return roleData.value?.users.find(user => user.id === id)?.name || id || '系统';
}
function flagTarget(flag) {
  if (flag.scope === 'global') return '全部项目与用户';
  if (flag.scope === 'user') {
    const user = featureData.value?.users.find(item => item.id === flag.target_key);
    return `${user?.name || flag.target_key} · ${flag.target_key}`;
  }
  return flag.target_key;
}
watch(scope, () => { targetKey.value = ''; featureUserDirty.value = false; });
watch(userId, id => {
  selectedRoles.value = systemUserRoles.value.filter(item => item.user_id === id).map(item => item.role_key);
});
watch(tab, () => { error.value = ''; notice.value = ''; if (tab.value === 'audit') loadAudit(); if (tab.value === 'wecom') loadBotMappings(); if (tab.value === 'standards') loadStandardsGovernance(); });

async function load() {
  loading.value = true; error.value = '';
  try {
    if (canRoles.value) governanceData.value = await api.governanceOverview();
    if (canFeatures.value) featureData.value = await api.adminFeatures();
    if (canRoles.value) {
      roleData.value = await api.adminRoles();
      selectRole(roleKey.value);
    }
  } catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
onMounted(load);

async function loadStandardsGovernance() {
  standardsGovernanceLoading.value = true;
  try { standardsGovernance.value = await api.standardsGovernance(); }
  catch (e) { error.value = e.message; }
  finally { standardsGovernanceLoading.value = false; }
}

async function loadAudit() {
  auditLoading.value = true;
  try { auditData.value = await api.auditLogs({ pageSize: 50 }); }
  catch (e) { error.value = e.message; }
  finally { auditLoading.value = false; }
}

async function loadBotMappings() {
  botMappingBusy.value = true;
  try {
    const result = await api.wecomBotMappings();
    botMappings.value = result.mappings.map(item => ({ ...item, readonly: item.source === 'env' }));
    botProjects.value = result.projects || [];
  } catch (e) { error.value = e.message; }
  finally { botMappingBusy.value = false; }
}
function addBotMapping() { botMappings.value.push({ keyType: 'chatid', keyValue: '', projectCode: '', source: 'database' }); }
function removeBotMapping(index) { botMappings.value.splice(index, 1); }
async function saveBotMappings() {
  botMappingBusy.value = true;
  try {
    const result = await api.updateWecomBotMappings(botMappings.value.filter(item => !item.readonly).map(item => ({ keyType: item.keyType, keyValue: item.keyValue, projectCode: item.projectCode })));
    botMappings.value = result.mappings.map(item => ({ ...item, readonly: item.source === 'env' }));
    notice.value = '企微群会话映射已保存。';
    governanceData.value = await api.governanceOverview();
  } catch (e) { error.value = e.message; }
  finally { botMappingBusy.value = false; }
}

function parseBindingRows() {
  try {
    const value = JSON.parse(bindingText.value || '[]');
    if (!Array.isArray(value)) throw new Error('必须是数组');
    bindingRows.value = value;
    error.value = '';
  } catch (e) { error.value = `绑定数据 JSON 无法解析：${e.message}`; }
}
async function previewProjectBindings() {
  parseBindingRows();
  if (!bindingRows.value.length) return;
  bindingBusy.value = true;
  try { bindingPreview.value = await api.previewProjectBindings({ rows: bindingRows.value }); }
  catch (e) { error.value = e.message; }
  finally { bindingBusy.value = false; }
}
async function applyProjectBindings() {
  if (!bindingPreview.value) return;
  bindingBusy.value = true;
  try {
    const result = await api.applyProjectBindings({ rows: bindingRows.value, createMissingProjects: bindingCreateMissing.value });
    bindingPreview.value = result;
    notice.value = `负责人绑定已应用：${result.applied.length} 个项目，跳过 ${result.skipped.length} 个项目。`;
    governanceData.value = await api.governanceOverview();
    emit('changed');
  } catch (e) { error.value = e.message; }
  finally { bindingBusy.value = false; }
}

async function syncUsers() {
  saving.value = true; error.value = ''; notice.value = '';
  try {
    await api.syncUsers();
    roleData.value = await api.adminRoles();
    if (canFeatures.value) featureData.value = await api.adminFeatures();
    notice.value = '平台用户资料已同步。';
  } catch (e) { error.value = e.message; }
  finally { saving.value = false; }
}

function flagValue(key) {
  const flag = featureData.value?.flags?.find(item => item.key === key && item.scope === scope.value && item.target_key === (scope.value === 'global' ? '' : targetKey.value.trim()));
  if (flag) return !!flag.enabled;
  return featureData.value?.defaults?.[key];
}

async function saveFeature() {
  if (!featureTargetReady.value) { error.value = scope.value === 'project' ? '请输入项目编码' : '请确认选择平台用户'; return; }
  saving.value = true; error.value = ''; notice.value = '';
  try {
    await api.updateFeature(featureKey.value, { scope: scope.value, targetKey: targetKey.value.trim(), enabled: enabled.value });
    featureData.value = await api.adminFeatures();
    notice.value = '功能策略已保存并生效。';
  } catch (e) { error.value = e.message; }
  finally { saving.value = false; }
}

function selectRole(key) {
  roleKey.value = key;
  roleCapabilities.value = roleData.value?.permissions
    ?.filter(item => item.role_key === key && !item.project_code)
    .map(item => item.capability) || [];
}

async function saveRolePermissions() {
  saving.value = true; error.value = ''; notice.value = '';
  try {
    await api.updateRolePermissions(roleKey.value, roleCapabilities.value);
    roleData.value = await api.adminRoles();
    notice.value = `「${selectedRole.value?.name || roleKey.value}」的角色能力已保存。`;
  } catch (e) { error.value = e.message; }
  finally { saving.value = false; }
}

async function saveUserRoles() {
  if (!userId.value.trim() || roleUserDirty.value) { error.value = '请选择并确认平台用户'; return; }
  saving.value = true; error.value = ''; notice.value = '';
  try {
    await api.updateUserRoles(userId.value.trim(), selectedRoles.value);
    roleData.value = await api.adminRoles();
    emit('changed');
    notice.value = `「${selectedUser.value?.name || userId.value}」的系统角色已保存。`;
  } catch (e) { error.value = e.message; }
  finally { saving.value = false; }
}

function toggleRoleCapability(capability, checked) {
  roleCapabilities.value = checked
    ? [...new Set([...roleCapabilities.value, capability])]
    : roleCapabilities.value.filter(item => item !== capability);
}
</script>

<template>
  <div class="admin-page">
    <header class="workspace-hero admin-hero">
      <div>
        <div class="eyebrow">ACCESS & CAPABILITY</div>
        <h1>角色与功能</h1>
        <p class="hero-description">统一管理平台用户、业务角色和功能开放策略。权限由本系统维护，所有变更仍会经过后端接口校验。</p>
      </div>
      <div class="admin-priority">
        <span>策略优先级</span>
        <strong>用户覆盖 → 项目覆盖 → 全局默认</strong>
      </div>
    </header>

    <div class="admin-layout">
      <nav class="admin-subnav" aria-label="角色与功能管理">
        <button v-if="canGovernance" :class="{ active: tab === 'governance' }" @click="selectTab('governance')">
          <AppIcon name="dashboard" :size="15" />
          <span>治理总览<small>采集、权限与数据状态</small></span>
        </button>
        <button v-if="canFeatures" :class="{ active: tab === 'features' }" @click="selectTab('features')">
          <AppIcon name="settings" :size="15" />
          <span>功能开关<small>全局 / 项目 / 用户策略</small></span>
        </button>
        <button v-if="canRoles" :class="{ active: tab === 'roles' }" @click="selectTab('roles')">
          <AppIcon name="users" :size="15" />
          <span>业务角色<small>系统角色与能力映射</small></span>
        </button>
        <button v-if="canRoles" :class="{ active: tab === 'techexcel' }" @click="selectTab('techexcel')">
          <AppIcon name="database" :size="15" />
          <span>techexcel 导入<small>导入、规则与姓名映射</small></span>
        </button>
        <button v-if="canRoles" :class="{ active: tab === 'bindings' }" @click="selectTab('bindings')">
          <AppIcon name="link" :size="15" />
          <span>项目人员绑定<small>预览、冲突与应用</small></span>
        </button>
        <button v-if="canRoles" :class="{ active: tab === 'wecom' }" @click="selectTab('wecom')">
          <AppIcon name="inbox" :size="15" />
          <span>企微机器人<small>群会话与项目映射</small></span>
        </button>
        <button v-if="canRoles" :class="{ active: tab === 'standards' }" @click="selectTab('standards'); loadStandardsGovernance()">
          <AppIcon name="book" :size="15" />
          <span>标准库治理<small>标准、版本、条款与引用</small></span>
        </button>
        <button v-if="canRoles" :class="{ active: tab === 'audit' }" @click="selectTab('audit')">
          <AppIcon name="report" :size="15" />
          <span>审计追溯<small>查看治理操作记录</small></span>
        </button>
        <button v-if="canRoles" :class="{ active: tab === 'grants' }" @click="selectTab('grants')">
          <AppIcon name="users" :size="15" />
          <span>项目级授权<small>用户、能力与有效期</small></span>
        </button>
        <button v-if="canOpenApi" :class="{ active: tab === 'open-api' }" @click="selectTab('open-api')">
          <AppIcon name="link" :size="15" />
          <span>开放接口<small>只读令牌与维度快照</small></span>
        </button>
      </nav>

      <div class="admin-content">
    <div v-if="error" class="inline-error admin-message">{{ error }}</div>
    <div v-if="notice" class="inline-success admin-message">{{ notice }}</div>
    <div v-if="loading" class="state-box">正在加载权限配置…</div>
    <div v-else-if="(tab === 'features' && !featureData) || (tab === 'roles' && !roleData)" class="state-box">
      页面数据尚未加载。
      <button class="btn" @click="load">重新加载</button>
    </div>

    <template v-else-if="tab === 'governance'">
      <section class="stats-grid admin-stats governance-stats">
        <div class="stat-card"><div class="stat-label">治理项</div><div class="stat-value">{{ governanceChecks.length }}</div><div class="stat-note">一期采集与基础治理范围</div></div>
        <div class="stat-card"><div class="stat-label">已具备</div><div class="stat-value text-success">{{ governanceReadyCount }}</div><div class="stat-note">已完成基础能力建设</div></div>
        <div class="stat-card"><div class="stat-label">项目负责人完整</div><div class="stat-value">{{ projectBindingSummary.complete }} / {{ projectBindingSummary.total }}</div><div class="stat-note">剩余 {{ projectBindingSummary.incomplete + projectBindingSummary.stale }} 个项目需处理</div></div>
      </section>

      <section class="panel governance-intro">
        <div>
          <div class="section-eyebrow">GOVERNANCE CENTER</div>
          <h2>采集与基础治理总览</h2>
          <p class="muted">先确认身份权限、项目人员绑定、原始数据预处理和企微消息入库，再逐步扩展知识库和智能分析能力。</p>
        </div>
        <div class="governance-principles"><span>权限先行</span><span>原始数据保留</span><span>人工确认入库</span><span>全程可追溯</span></div>
      </section>

      <section class="governance-check-grid">
        <article v-for="item in governanceChecks" :key="item.key" class="panel governance-check-card">
          <div class="governance-check-head"><div class="governance-check-icon"><AppIcon :name="item.key === 'identity' ? 'users' : item.key === 'binding' ? 'link' : item.key === 'source' ? 'database' : item.key === 'wecom' ? 'inbox' : 'report'" :size="16" /></div><UiBadge :tone="governanceStatusTone(item.status)">{{ governanceStatusLabel(item.status) }}</UiBadge></div>
          <h3>{{ item.label }}</h3><p>{{ item.detail }}</p>
          <button class="btn btn-ghost btn-mini" @click="governanceAction(item.action)">{{ item.status === 'attention' ? '立即处理' : '查看设置' }} <span aria-hidden="true">→</span></button>
        </article>
      </section>

      <section class="governance-lower-grid">
        <section class="panel governance-flow"><div class="panel-head"><div><div class="section-eyebrow">COLLECTION FLOW</div><h2>一期治理流程</h2></div></div><ol><li><strong>TechExcel 原始导入</strong><span>保留源字段与导入批次</span></li><li><strong>预处理与项目人员绑定</strong><span>识别缺失、失效和冲突数据</span></li><li><strong>企微机器人采集</strong><span>消息验签、去重并进入待归类</span></li><li><strong>人工确认入库</strong><span>选择板块、类型、任务和标准条款</span></li></ol></section>
        <section class="panel governance-rules"><div class="panel-head"><div><div class="section-eyebrow">OPERATING RULES</div><h2>当前治理边界</h2></div></div><ul><li>机器人消息不会直接生成正式研发记录。</li><li>项目权限先于记录读取、图片访问和报告生成。</li><li>TechExcel 原始数据不覆盖人工维护的负责人绑定。</li><li>标准条款进入标准库后，评审记录可引用具体条款。</li></ul></section>
      </section>
    </template>

    <template v-else-if="tab === 'features' && featureData">
      <section class="stats-grid admin-stats">
        <div class="stat-card">
          <div class="stat-label">可管理功能</div>
          <div class="stat-value">{{ Object.keys(featureData.defaults).length }}</div>
          <div class="stat-note">当前账号可配置的功能项</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">默认开放</div>
          <div class="stat-value">{{ Object.values(featureData.defaults).filter(Boolean).length }}</div>
          <div class="stat-note">未被覆盖时默认开放</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">策略覆盖</div>
          <div class="stat-value">{{ featureData.flags.length }}</div>
          <div class="stat-note">全局、项目与用户级配置</div>
        </div>
      </section>

      <div class="feature-workspace">
        <section class="panel policy-editor">
          <div class="panel-head">
            <div>
              <div class="section-eyebrow">POLICY EDITOR</div>
              <h2>配置功能策略</h2>
              <p class="muted">选择功能、生效范围和开放状态后保存。</p>
            </div>
          </div>

          <div class="policy-section">
            <h3>1. 选择功能</h3>
            <label class="admin-field">
              <span>功能名称</span>
              <select v-model="featureKey">
                <option v-for="(_, key) in featureData.defaults" :key="key" :value="key">{{ featureData.labels[key] || key }}</option>
              </select>
            </label>
            <div class="selected-key code">{{ featureKey }}</div>
          </div>

          <div class="policy-section">
            <h3>2. 设置生效范围</h3>
            <div class="scope-options">
              <label v-for="value in ['global', 'project', 'user']" :key="value" :class="['scope-option', { active: scope === value }]">
                <input v-model="scope" type="radio" name="feature-scope" :value="value" />
                <span><strong>{{ scopeLabels[value] }}</strong><small>{{ scopeDescriptions[value] }}</small></span>
              </label>
            </div>
            <label v-if="scope === 'project'" class="admin-field target-field">
              <span>项目编码</span>
              <input v-model="targetKey" placeholder="例如：DEMO-001" autocomplete="off" />
            </label>
            <div v-if="scope === 'user'" class="admin-field target-field">
              <label>平台用户</label>
              <UserSelect v-model="targetKey" :users="featureData.users" @dirty="featureUserDirty = $event" />
            </div>
          </div>

          <div class="policy-section">
            <h3>3. 设置开放状态</h3>
            <div class="status-options">
              <label :class="['status-option', 'is-open', { active: enabled }]">
                <input v-model="enabled" type="radio" name="feature-status" :value="true" />
                <span><strong>开放</strong><small>允许符合权限的用户使用</small></span>
              </label>
              <label :class="['status-option', 'is-closed', { active: !enabled }]">
                <input v-model="enabled" type="radio" name="feature-status" :value="false" />
                <span><strong>关闭</strong><small>在指定范围内停用此功能</small></span>
              </label>
            </div>
          </div>

          <div class="policy-summary">
            <span>当前生效值</span>
            <strong :class="flagValue(featureKey) ? 'text-success' : 'text-danger'">{{ flagValue(featureKey) ? '开放' : '关闭' }}</strong>
            <small>{{ scopeLabels[scope] }}{{ scope !== 'global' && targetKey ? ` · ${targetKey}` : '' }}</small>
          </div>
          <button class="btn btn-primary policy-save" :disabled="saving || !featureTargetReady" @click="saveFeature">
            {{ saving ? '正在保存…' : '保存功能策略' }}
          </button>
        </section>

        <section class="panel override-panel">
          <div class="panel-head">
            <div>
              <div class="section-eyebrow">POLICY OVERRIDES</div>
              <h2>已配置覆盖</h2>
              <p class="muted">查看所有非默认策略及其适用范围。</p>
            </div>
            <span class="count-badge">{{ featureData.flags.length }} 条</span>
          </div>
          <div class="priority-note"><strong>生效顺序</strong><span>用户级优先，其次项目级，最后使用全局默认值。</span></div>
          <div v-if="!featureData.flags.length" class="empty-inline override-empty">暂无策略覆盖，所有功能均使用系统默认值。</div>
          <div v-else class="override-list">
            <article v-for="flag in featureData.flags" :key="`${flag.key}-${flag.scope}-${flag.target_key}`" class="override-item">
              <div class="override-top">
                <strong>{{ featureData.labels[flag.key] || flag.key }}</strong>
                <span :class="flag.enabled ? 'tag tag-green' : 'tag tag-danger'">{{ flag.enabled ? '开放' : '关闭' }}</span>
              </div>
              <div class="override-key code">{{ flag.key }}</div>
              <div class="override-target">
                <span class="tag tag-blue">{{ scopeLabels[flag.scope] || flag.scope }}</span>
                <span>{{ flagTarget(flag) }}</span>
              </div>
            </article>
          </div>
        </section>
      </div>
    </template>

    <template v-else-if="tab === 'roles' && roleData">
      <section class="stats-grid admin-stats">
        <div class="stat-card">
          <div class="stat-label">业务角色</div>
          <div class="stat-value">{{ roleData.roles.length }}</div>
          <div class="stat-note">{{ systemRoles.length }} 个系统角色 · {{ roleData.roles.length - systemRoles.length }} 个项目角色</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">已授权用户</div>
          <div class="stat-value">{{ boundUserCount }}</div>
          <div class="stat-note">至少绑定一个系统角色</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">平台用户</div>
          <div class="stat-value">{{ roleData.users.length }}</div>
          <div class="stat-note">可用于角色分配的活跃用户</div>
        </div>
      </section>

      <div class="role-top-grid">
        <section class="panel assignment-panel">
          <div class="panel-head">
            <div>
              <div class="section-eyebrow">USER ASSIGNMENT</div>
              <h2>分配系统角色</h2>
              <p class="muted">选择用户后自动带出当前绑定。</p>
            </div>
            <button class="btn btn-secondary btn-mini" :disabled="saving" @click="syncUsers">{{ saving ? '处理中…' : '同步平台用户' }}</button>
          </div>
          <div class="admin-field">
            <label>平台用户</label>
            <UserSelect v-model="userId" :users="roleData.users" @dirty="roleUserDirty = $event" />
          </div>
          <div v-if="selectedUser" class="selected-user-card">
            <div class="selected-user-avatar">{{ selectedUser.name.slice(0, 1) }}</div>
            <div><strong>{{ selectedUser.name }}</strong><span>{{ selectedUser.accountName || selectedUser.id }}{{ selectedUser.title ? ` · ${selectedUser.title}` : '' }}</span></div>
          </div>
          <div v-else class="selection-hint">请先从平台用户中选择需要授权的人员。</div>

          <div class="role-choice-list">
            <label v-for="role in systemRoles" :key="role.key" :class="['role-choice', { active: selectedRoles.includes(role.key) }]">
              <input v-model="selectedRoles" type="checkbox" :value="role.key" />
              <span><strong>{{ role.name }}</strong><small>{{ role.description }}</small><span class="code">{{ role.key }}</span></span>
            </label>
          </div>
          <div class="panel-action-footer">
            <span class="muted">已选择 {{ selectedRoles.length }} 个系统角色</span>
            <button class="btn btn-primary" :disabled="saving || !userId || roleUserDirty" @click="saveUserRoles">{{ saving ? '正在保存…' : '保存用户角色' }}</button>
          </div>
        </section>

        <section class="panel bindings-panel">
          <div class="panel-head">
            <div>
              <div class="section-eyebrow">ROLE BINDINGS</div>
              <h2>当前系统角色绑定</h2>
              <p class="muted">已生效的用户角色及授权来源。</p>
            </div>
            <span class="count-badge">{{ systemUserRoles.length }} 条</span>
          </div>
          <div v-if="!systemUserRoles.length" class="empty-inline">暂无系统角色绑定。</div>
          <div v-else class="binding-list">
            <article v-for="item in systemUserRoles" :key="`${item.user_id}-${item.role_key}`" class="binding-item">
              <div class="binding-user"><strong>{{ userName(item.user_id) }}</strong><span class="code">{{ item.user_id }}</span></div>
              <div class="binding-role"><span class="tag tag-blue">{{ roleData.roles.find(role => role.key === item.role_key)?.name || item.role_key }}</span><span class="code">{{ item.role_key }}</span></div>
              <div class="binding-source">由 {{ userName(item.granted_by) }} 授权</div>
            </article>
          </div>
        </section>
      </div>

      <section class="panel role-capability-panel">
        <div class="panel-head">
          <div>
            <div class="section-eyebrow">ROLE CAPABILITIES</div>
            <h2>角色能力配置</h2>
            <p class="muted">先选择角色，再勾选该角色可执行的业务能力。</p>
          </div>
          <span class="count-badge">{{ roleCapabilities.length }} / {{ roleData.allowedCapabilities.length }} 项已选</span>
        </div>
        <div class="role-capability-layout">
          <aside class="role-selector" aria-label="选择业务角色">
            <button v-for="role in roleData.roles" :key="role.key" :class="['role-selector-item', { active: roleKey === role.key }]" @click="selectRole(role.key)">
              <span><strong>{{ role.name }}</strong><small>{{ role.scope === 'system' ? '系统角色' : '项目角色' }}</small></span>
              <span class="code">{{ role.key }}</span>
            </button>
          </aside>
          <div class="capability-editor">
            <div class="selected-role-summary">
              <div><h3>{{ selectedRole?.name }}</h3><p>{{ selectedRole?.description }}</p></div>
              <span :class="selectedRole?.scope === 'system' ? 'tag tag-blue' : 'tag'">{{ selectedRole?.scope === 'system' ? '系统角色' : '项目角色' }}</span>
            </div>
            <div v-for="group in capabilityGroups" :key="group.label" class="capability-group">
              <h3>{{ group.label }}</h3>
              <div class="capability-grid">
                <label v-for="capability in group.items" :key="capability.key" :class="['capability-option', { active: roleCapabilities.includes(capability.key) }]">
                  <input type="checkbox" :checked="roleCapabilities.includes(capability.key)" @change="toggleRoleCapability(capability.key, $event.target.checked)" />
                  <span><strong>{{ capability.label }}</strong><small>{{ capability.description }}</small><span class="code">{{ capability.key }}</span></span>
                </label>
              </div>
            </div>
            <div class="panel-action-footer">
              <span class="muted">修改将应用于所有拥有此角色的用户</span>
              <button class="btn btn-primary" :disabled="saving" @click="saveRolePermissions">{{ saving ? '正在保存…' : '保存角色能力' }}</button>
            </div>
          </div>
        </div>
      </section>
    </template>

    <template v-else-if="tab === 'techexcel' && canRoles">
      <TechExcelPanel />
    </template>
    <template v-else-if="tab === 'bindings' && canRoles">
      <section class="panel governance-binding-panel">
        <div class="panel-head"><div><div class="section-eyebrow">PROJECT OWNER BINDING</div><h2>项目与人员绑定</h2><p class="muted">先粘贴源数据并预览匹配结果，确认缺失、未匹配和冲突后再应用。默认不创建新项目、不覆盖已有负责人。</p></div></div>
        <label class="admin-field"><span>源数据 JSON 数组</span><textarea v-model="bindingText" rows="8" placeholder='[{"project_code":"P001","project_name":"示例项目","owner_software":"工号或姓名"}]'></textarea></label>
        <div class="binding-actions"><label class="inline-check"><input v-model="bindingCreateMissing" type="checkbox" /> 允许创建缺失项目</label><button class="btn btn-secondary" :disabled="bindingBusy" @click="previewProjectBindings">{{ bindingBusy ? '处理中…' : '预览绑定结果' }}</button><button class="btn btn-primary" :disabled="bindingBusy || !bindingPreview" @click="applyProjectBindings">应用可匹配绑定</button></div>
        <div v-if="bindingPreview" class="binding-preview">
          <div class="binding-preview-summary"><UiBadge tone="blue">总计 {{ bindingPreview.summary.total }}</UiBadge><UiBadge tone="green">可应用 {{ bindingPreview.summary.applicable }}</UiBadge><UiBadge tone="amber">未匹配 {{ bindingPreview.summary.unresolved }}</UiBadge><UiBadge tone="red">冲突 {{ bindingPreview.summary.conflicts }}</UiBadge></div>
          <div class="binding-preview-table"><table class="tx-table"><thead><tr><th>项目</th><th>状态</th><th>拟绑定</th><th>缺失/未匹配</th></tr></thead><tbody><tr v-for="row in bindingPreview.rows" :key="row.rowNumber"><td>{{ row.projectCode || '未提供编码' }}<small>{{ row.projectName }}</small></td><td><UiBadge :tone="row.canApply ? 'green' : row.conflicts.length ? 'red' : 'amber'">{{ row.canApply ? '可应用' : row.exists ? '需处理' : '项目不存在' }}</UiBadge></td><td>{{ Object.keys(row.proposedOwners || {}).join('、') || '—' }}</td><td>{{ [...(row.missingAfter || []), ...(row.unresolved || []).map(item => `${item.role}:${item.value}`)].join('、') || '—' }}</td></tr></tbody></table></div>
        </div>
      </section>
    </template>
    <template v-else-if="tab === 'wecom' && canRoles">
      <section class="panel governance-binding-panel">
        <div class="panel-head"><div><div class="section-eyebrow">WECOM BOT MAPPING</div><h2>企微群会话映射</h2><p class="muted">将智能机器人回调中的 chatid 或 aibotid 映射到项目。数据库配置优先于环境变量，保存后新消息立即生效。</p></div><div class="binding-actions"><button class="btn btn-secondary" :disabled="botMappingBusy" @click="addBotMapping">新增映射</button><button class="btn btn-primary" :disabled="botMappingBusy" @click="saveBotMappings">{{ botMappingBusy ? '保存中…' : '保存映射' }}</button></div></div>
        <div v-if="!botMappings.length" class="empty-inline">暂无会话映射。未映射消息会进入待归类队列。</div>
        <div v-else class="bot-map-list"><div v-for="(mapping, index) in botMappings" :key="`${mapping.keyType}-${mapping.keyValue}-${index}`" class="bot-map-row"><select v-model="mapping.keyType" :disabled="mapping.readonly"><option value="chatid">群会话 ID</option><option value="aibotid">机器人 ID</option><option value="env">兼容键</option></select><input v-model="mapping.keyValue" placeholder="chatid 或 aibotid" :disabled="mapping.readonly" /><select v-model="mapping.projectCode" :disabled="mapping.readonly"><option value="">选择项目</option><option v-for="project in botProjects" :key="project.code" :value="project.code">{{ project.code }} · {{ project.name }}</option></select><span class="tag" :class="mapping.source === 'env' ? 'tag-amber' : 'tag-green'">{{ mapping.source === 'env' ? '环境变量（只读）' : '数据库' }}</span><button v-if="!mapping.readonly" class="btn btn-mini btn-danger" @click="removeBotMapping(index)">删除</button><span v-else class="muted">需修改环境变量</span></div></div>
        <div class="priority-note"><strong>映射规则</strong><span>优先使用消息中的项目编码，其次查找数据库映射，再查找环境变量映射。未找到映射的消息由管理员在待归类页面处理。</span></div>
      </section>
    </template>
    <template v-else-if="tab === 'audit' && canRoles">
      <section class="panel audit-panel"><div class="panel-head"><div><div class="section-eyebrow">AUDIT TRAIL</div><h2>审计追溯</h2><p class="muted">记录角色、功能、项目、导入和消息治理操作。敏感令牌不会出现在列表中。</p></div><button class="btn btn-mini" :disabled="auditLoading" @click="loadAudit">刷新</button></div><div v-if="auditLoading" class="state-box">正在加载审计记录…</div><div v-else-if="!auditData?.rows?.length" class="empty-inline">暂无审计记录。</div><div v-else class="audit-table-wrap"><table class="tx-table"><thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>详情</th></tr></thead><tbody><tr v-for="row in auditData.rows" :key="row.id"><td>{{ new Date(row.createdAt).toLocaleString('zh-CN') }}</td><td>{{ row.actorName }}<small>{{ row.actorId }}</small></td><td><span class="code">{{ row.action }}</span></td><td>{{ row.targetType }} / {{ row.targetId }}</td><td class="audit-detail">{{ typeof row.detail === 'string' ? row.detail : JSON.stringify(row.detail) }}</td></tr></tbody></table></div></section>
    </template>
    <template v-else-if="tab === 'grants' && canRoles && roleData">
      <div class="grant-layout">
        <section class="panel grant-editor-panel">
          <div class="panel-head"><div><div class="section-eyebrow">PROJECT GRANTS</div><h2>项目级授权</h2><p class="muted">为指定项目的指定用户授予额外能力。清空能力并保存即可撤销该用户的项目授权。</p></div></div>
          <label class="admin-field"><span>项目</span><select v-model="grantProjectCode" @change="loadProjectGrants"><option value="">选择项目</option><option v-for="project in props.ctx.projects" :key="project.code" :value="project.code">{{ project.code }} · {{ project.name }}</option></select></label>
          <label class="admin-field"><span>平台用户</span><select v-model="grantUserId"><option value="">选择用户</option><option v-for="user in roleData.users" :key="user.id" :value="user.id">{{ user.name }} · {{ user.id }}</option></select></label>
          <div v-for="group in grantCapabilityGroups" :key="group.label" class="grant-capability-group"><h3>{{ group.label }}</h3><label v-for="key in group.items" :key="key" :class="['capability-option', { active: grantCapabilities.includes(key) }]"><input v-model="grantCapabilities" type="checkbox" :value="key" /><span><strong>{{ capabilityLabel(key) }}</strong><small>{{ key }}</small></span></label></div>
          <label class="admin-field"><span>过期时间（可选）</span><input v-model="grantExpiresAt" type="datetime-local" /></label>
          <button class="btn btn-primary" :disabled="grantSaving || !grantProjectCode || !grantUserId" @click="saveProjectGrant">{{ grantSaving ? '保存中…' : '保存项目授权' }}</button>
        </section>
        <section class="panel grant-list-panel"><div class="panel-head"><div><h2>当前项目授权</h2><p class="muted">{{ grantSelectedProject ? `${grantSelectedProject.code} · ${grantSelectedProject.name}` : '选择项目后查看已授权用户' }}</p></div><span class="count-badge">{{ grantRows.length }} 条</span></div><div v-if="grantLoading" class="state-box">正在加载授权…</div><div v-else-if="!grantProjectCode" class="empty-inline">请先选择项目。</div><div v-else-if="!grantRows.length" class="empty-inline">当前项目没有额外授权。</div><div v-else class="grant-list"><article v-for="row in grantRows" :key="`${row.project_code}-${row.user_id}`" class="grant-item"><div><strong>{{ roleData.users.find(user => user.id === row.user_id)?.name || row.user_id }}</strong><small class="code">{{ row.user_id }}</small></div><div class="grant-capabilities"><UiBadge v-for="key in row.capabilities" :key="key" tone="blue">{{ capabilityLabel(key) }}</UiBadge></div><div class="grant-expiry">{{ row.expires_at ? `至 ${new Date(row.expires_at).toLocaleString('zh-CN')}` : '长期有效' }}</div><button class="btn btn-mini btn-ghost" @click="editProjectGrant(row)">编辑</button></article></div></section>
      </div>
    </template>
    <template v-else-if="tab === 'standards' && canRoles">
      <section class="standards-governance-panel"><div class="panel-head"><div><div class="section-eyebrow">STANDARDS GOVERNANCE</div><h2>标准库治理统计</h2><p class="muted">查看标准启用状态、版本与条款规模，以及研发记录和结论文档的引用情况。</p></div><button class="btn btn-secondary" :disabled="standardsGovernanceLoading" @click="loadStandardsGovernance">刷新</button></div><div v-if="standardsGovernanceLoading" class="state-box">正在加载标准库统计…</div><template v-else-if="standardsGovernance"><div class="standards-governance-stats"><div class="stat-card"><div class="stat-label">标准总数</div><div class="stat-value">{{ standardsGovernance.totals.standards }}</div><div class="stat-note">启用 {{ standardsGovernance.totals.active }} · 停用 {{ standardsGovernance.totals.disabled }}</div></div><div class="stat-card"><div class="stat-label">版本总数</div><div class="stat-value">{{ standardsGovernance.totals.versions }}</div><div class="stat-note">历史版本持续保留</div></div><div class="stat-card"><div class="stat-label">条款总数</div><div class="stat-value">{{ standardsGovernance.totals.clauses }}</div><div class="stat-note">可被评审记录引用</div></div><div class="stat-card"><div class="stat-label">引用次数</div><div class="stat-value">{{ standardsGovernance.totals.recordReferences + standardsGovernance.totals.conclusionReferences }}</div><div class="stat-note">记录 {{ standardsGovernance.totals.recordReferences }} · 文档 {{ standardsGovernance.totals.conclusionReferences }}</div></div></div><div class="standards-governance-grid"><section><h3>分类分布</h3><div v-for="item in standardsGovernance.categories" :key="item.category" class="governance-bar-row"><span>{{ item.category }}</span><strong>{{ item.count }}</strong></div></section><section class="standards-governance-table"><h3>标准明细</h3><table class="tx-table"><thead><tr><th>标准</th><th>状态</th><th>版本</th><th>条款</th><th>记录引用</th><th>文档引用</th><th>更新</th></tr></thead><tbody><tr v-for="item in standardsGovernance.standards" :key="item.code"><td>{{ item.code }}<small>{{ item.name }}</small></td><td><UiBadge :tone="item.status === 'active' ? 'green' : 'gray'">{{ item.status === 'active' ? '启用' : '停用' }}</UiBadge></td><td>{{ item.versionCount }} / {{ item.currentVersion }}</td><td>{{ item.clauseCount }}</td><td>{{ item.recordReferenceCount }}</td><td>{{ item.conclusionReferenceCount }}</td><td>{{ new Date(item.updatedAt).toLocaleDateString('zh-CN') }}</td></tr></tbody></table></section></div></template></section>
    </template>
    <template v-else-if="tab === 'open-api' && canOpenApi">
      <OpenApiPanel />
    </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.admin-page { min-width: 0; }
.admin-content { min-width: 0; }
.admin-hero { align-items: center; padding: 26px 28px; border: 1px solid #dfe6f3; border-radius: 18px; background: linear-gradient(135deg, #fff 0%, #f3f6ff 100%); }
.admin-priority { display: flex; flex: 0 0 auto; flex-direction: column; gap: 4px; padding: 13px 16px; border-left: 3px solid #7c9ef2; border-radius: 4px 10px 10px 4px; background: rgba(255,255,255,.8); }
.admin-priority span { color: var(--muted); font-size: 11px; }
.admin-priority strong { color: #38547e; font-size: 12px; }
.admin-view-tabs { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-bottom: 20px; }
.admin-view-tab { display: flex; flex-direction: column; gap: 3px; padding: 15px 18px; border: 1px solid var(--line); border-radius: 13px; background: #fff; color: var(--ink); text-align: left; cursor: pointer; transition: border-color .15s, background .15s, box-shadow .15s; }
.admin-view-tab strong { font-size: 14px; }
.admin-view-tab span { color: var(--muted); font-size: 12px; }
.admin-view-tab:hover { border-color: #b9c9ef; }
.admin-view-tab.active { border-color: #9db5ef; background: var(--primary-soft); box-shadow: inset 3px 0 0 var(--primary); }
.admin-view-tab.active strong { color: var(--primary); }
.admin-view-tab:focus-visible, .role-selector-item:focus-visible { outline: 3px solid rgba(53,99,233,.16); outline-offset: 1px; }
.admin-message { margin-bottom: 16px; }
.inline-success { padding: 10px 13px; border: 1px solid #bde5d4; border-radius: 10px; background: #effaf5; color: #187457; font-size: 13px; }
.admin-stats { margin-bottom: 20px; }
.governance-intro { display: flex; align-items: center; justify-content: space-between; gap: 24px; margin-bottom: 18px; background: linear-gradient(135deg, #fff 0%, #f4f7ff 100%); }
.governance-intro h2 { margin: 4px 0; }
.governance-intro p { max-width: 650px; margin: 0; }
.governance-principles { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 7px; max-width: 260px; }
.governance-principles span { padding: 7px 9px; border: 1px solid #d9e3f6; border-radius: 999px; background: #fff; color: #46639a; font-size: 11px; }
.governance-check-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin-bottom: 18px; }
.governance-check-card { display: flex; min-height: 190px; flex-direction: column; gap: 9px; padding: 15px; }
.governance-check-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.governance-check-icon { display: grid; width: 31px; height: 31px; place-items: center; border-radius: 9px; background: var(--primary-soft); color: var(--primary); }
.governance-check-card h3 { margin: 2px 0 0; color: #33445f; font-size: 13px; }
.governance-check-card p { min-height: 38px; margin: 0; color: var(--muted); font-size: 11px; line-height: 1.6; }
.governance-check-card .btn { align-self: flex-start; margin-top: auto; }
.governance-lower-grid { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(320px, .9fr); gap: 18px; }
.governance-flow ol, .governance-rules ul { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.governance-flow li { display: grid; grid-template-columns: 26px minmax(140px, 1fr) minmax(140px, 1fr); gap: 10px; align-items: center; padding: 10px 0; border-top: 1px solid #edf1f6; counter-increment: governance-step; }
.governance-flow ol { counter-reset: governance-step; }
.governance-flow li::before { content: counter(governance-step); display: grid; width: 24px; height: 24px; place-items: center; border-radius: 50%; background: var(--primary-soft); color: var(--primary); font-size: 11px; font-weight: 700; }
.governance-flow li strong { color: #364a6d; font-size: 12px; }
.governance-flow li span { color: var(--muted); font-size: 11px; }
.governance-rules li { position: relative; padding-left: 17px; color: #586a84; font-size: 12px; line-height: 1.7; }
.governance-rules li::before { position: absolute; left: 0; color: var(--primary); content: '✓'; font-weight: 700; }
.section-eyebrow { margin-bottom: 5px; color: #8291aa; font-size: 10px; font-weight: 750; letter-spacing: .12em; }
.feature-workspace { display: grid; grid-template-columns: minmax(340px, 400px) minmax(0, 1fr); gap: 20px; align-items: start; }
.policy-section { padding: 17px 0; border-top: 1px solid #edf1f6; }
.policy-section h3 { margin-bottom: 12px; color: #42536d; font-size: 12px; font-weight: 700; }
.admin-field { display: block; color: #65748c; font-size: 12px; }
.admin-field > span, .admin-field > label { display: block; margin-bottom: 6px; }
.admin-field > input, .admin-field > select { width: 100%; min-height: 40px; padding: 8px 11px; border: 1px solid #dce3ed; border-radius: 9px; background: #fff; color: var(--ink); }
.selected-key { overflow-wrap: anywhere; margin-top: 7px; padding: 7px 9px; border-radius: 7px; background: #f5f7fa; }
.scope-options { display: flex; flex-direction: column; gap: 7px; }
.scope-option, .status-option, .role-choice, .capability-option { display: flex; align-items: flex-start; gap: 10px; border: 1px solid #e1e7f0; border-radius: 10px; background: #fff; cursor: pointer; transition: border-color .15s, background .15s; }
.scope-option { padding: 10px 11px; }
.scope-option:hover, .status-option:hover, .role-choice:hover, .capability-option:hover { border-color: #b9c9ef; }
.scope-option.active, .status-option.active, .role-choice.active, .capability-option.active { border-color: #a9bdef; background: #f5f8ff; }
.scope-option input, .status-option input, .role-choice input, .capability-option input { width: 16px; height: 16px; flex: 0 0 16px; margin: 3px 0 0; accent-color: var(--primary); }
.scope-option span, .status-option span, .role-choice > span, .capability-option > span { display: flex; min-width: 0; flex-direction: column; }
.scope-option strong, .status-option strong, .role-choice strong, .capability-option strong { color: #33445f; font-size: 12px; }
.scope-option small, .status-option small, .role-choice small, .capability-option small { margin-top: 1px; color: var(--muted); font-size: 11px; line-height: 1.5; }
.target-field { margin-top: 12px; }
.status-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.status-option { padding: 11px; }
.status-option.is-open.active { border-color: #9dd6bf; background: #f0faf5; }
.status-option.is-closed.active { border-color: #edb9b9; background: #fff5f5; }
.policy-summary { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; margin: 2px 0 14px; padding: 12px; border-radius: 10px; background: #f5f7fb; }
.policy-summary > span { color: #5d6d85; font-size: 12px; }
.policy-summary small { grid-column: 1 / -1; overflow: hidden; color: var(--muted); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.text-success { color: var(--success); }
.text-danger { color: var(--danger); }
.policy-save { width: 100%; }
.priority-note { display: flex; flex-direction: column; gap: 2px; margin-bottom: 16px; padding: 11px 13px; border-radius: 10px; background: var(--primary-soft); color: #52688e; font-size: 11px; }
.priority-note strong { color: #3e5d99; font-size: 12px; }
.override-list { display: flex; flex-direction: column; gap: 9px; }
.override-item { padding: 13px 14px; border: 1px solid #e6ebf3; border-radius: 11px; background: #fafbfc; }
.override-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.override-top strong { color: #34455f; font-size: 13px; }
.override-key { overflow-wrap: anywhere; margin: 4px 0 10px; }
.override-target { display: flex; align-items: center; gap: 8px; min-width: 0; color: #5f6f87; font-size: 12px; }
.override-target > span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag-danger { background: #fff0f0; color: #c34343; }
.override-empty { margin-top: 12px; }
.role-top-grid { display: grid; grid-template-columns: minmax(340px, 400px) minmax(0, 1fr); gap: 20px; align-items: start; }
:deep(.user-select) { margin-top: 0; }
:deep(.user-select-search), :deep(.user-select select) { min-height: 40px; padding: 8px 11px; border-color: #dce3ed; border-radius: 9px; }
:deep(.user-select-search) { margin-bottom: 7px; }
.selected-user-card { display: flex; align-items: center; gap: 10px; margin-top: 12px; padding: 11px; border: 1px solid #dbe5f8; border-radius: 10px; background: #f6f9ff; }
.selected-user-avatar { width: 34px; height: 34px; display: grid; flex: 0 0 34px; place-items: center; border-radius: 10px; background: #e2ebff; color: var(--primary); font-weight: 750; }
.selected-user-card > div:last-child { display: flex; min-width: 0; flex-direction: column; }
.selected-user-card strong { color: #334b75; font-size: 13px; }
.selected-user-card span { overflow: hidden; color: var(--muted); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.selection-hint { margin-top: 12px; padding: 10px 11px; border-radius: 9px; background: #f6f8fb; color: var(--muted); font-size: 11px; }
.role-choice-list { display: flex; flex-direction: column; gap: 8px; margin-top: 16px; }
.role-choice { padding: 11px; }
.role-choice .code, .capability-option .code { margin-top: 4px; font-size: 10px; }
.panel-action-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 17px; padding-top: 15px; border-top: 1px solid #edf1f6; }
.binding-list { max-height: 430px; overflow: auto; padding-right: 3px; }
.binding-item { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(120px, 1fr) auto; align-items: center; gap: 12px; padding: 13px 2px; border-top: 1px solid #edf1f6; }
.binding-item:first-child { border-top: 0; }
.binding-user, .binding-role { display: flex; min-width: 0; flex-direction: column; align-items: flex-start; gap: 3px; }
.binding-user strong { color: #34455f; font-size: 13px; }
.binding-user .code { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.binding-source { color: var(--muted); font-size: 11px; white-space: nowrap; }
.role-capability-layout { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 22px; }
.role-selector { display: flex; flex-direction: column; gap: 5px; padding: 7px; border: 1px solid #e7ecf3; border-radius: 12px; background: #f7f9fc; }
.role-selector-item { display: flex; flex-direction: column; gap: 4px; width: 100%; padding: 10px 11px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: #4b5c75; text-align: left; cursor: pointer; }
.role-selector-item:hover { background: #fff; }
.role-selector-item.active { border-color: #cfdbfa; background: #fff; box-shadow: 0 3px 10px rgba(31,52,94,.05); }
.role-selector-item.active strong, .role-selector-item.active > .code { color: var(--primary); }
.role-selector-item > span:first-child { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.role-selector-item strong { font-size: 12px; }
.role-selector-item small { color: var(--muted); font-size: 10px; }
.role-selector-item > .code { font-size: 10px; }
.capability-editor { min-width: 0; }
.selected-role-summary { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 20px; padding: 13px 15px; border-radius: 11px; background: #f5f8ff; }
.selected-role-summary h3 { color: #334b75; }
.selected-role-summary p { margin: 4px 0 0; color: var(--muted); font-size: 12px; }
.capability-group { margin-top: 18px; }
.capability-group > h3 { margin-bottom: 9px; color: #60708a; font-size: 12px; }
.capability-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.capability-option { padding: 11px 12px; }
.governance-binding-panel, .audit-panel { display: grid; gap: 16px; }
.governance-binding-panel textarea { width: 100%; padding: 10px 11px; border: 1px solid #dce3ed; border-radius: 9px; background: #fff; color: var(--ink); font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; resize: vertical; }
.binding-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.binding-actions .inline-check { margin-right: auto; }
.binding-preview-summary { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.binding-preview-table, .audit-table-wrap { overflow: auto; }
.binding-preview-table small, .audit-table-wrap small { display: block; margin-top: 3px; color: var(--muted); font-size: 10px; }
.audit-detail { max-width: 380px; overflow: hidden; color: #586a84; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.bot-mapping-row { display: grid; grid-template-columns: 150px minmax(180px, 1fr) minmax(220px, 1fr) auto; gap: 8px; align-items: center; padding: 10px; border: 1px solid var(--line); border-radius: 9px; }
.bot-mapping-row input, .bot-mapping-row select { min-height: 38px; padding: 8px 10px; border: 1px solid #dce3ed; border-radius: 8px; background: #fff; color: var(--ink); }
.bot-mapping-actions { display: flex; justify-content: space-between; gap: 10px; margin-top: 4px; }
.governance-bar-row { display: flex; justify-content: space-between; padding: 9px 0; border-top: 1px solid #edf1f6; color: #586a84; font-size: 12px; }
.governance-bar-row strong { color: var(--primary); }
.bot-map-list { display: grid; gap: 8px; }
.bot-map-row { display: grid; grid-template-columns: 125px minmax(150px, 1fr) minmax(180px, 1fr) 76px 52px; gap: 8px; align-items: center; }
.bot-map-row input, .bot-map-row select { min-height: 38px; padding: 8px 10px; border: 1px solid #dce3ed; border-radius: 8px; background: #fff; color: var(--ink); }
.standards-governance-panel { display: grid; gap: 16px; }
.standards-governance-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.standards-governance-grid { display: grid; grid-template-columns: minmax(180px, .35fr) minmax(0, 1fr); gap: 18px; }
.standards-governance-grid section { padding: 14px; border: 1px solid #e7ecf3; border-radius: 11px; background: #fafbfc; }
.standards-governance-grid h3 { margin-bottom: 10px; color: #40516d; font-size: 13px; }
.governance-stat-row { display: flex; justify-content: space-between; padding: 9px 0; border-top: 1px solid #edf1f6; color: var(--muted); font-size: 12px; }
.governance-stat-row strong { color: var(--ink); }
.standards-governance-table { overflow: auto; }
.standards-governance-table small { display: block; margin-top: 3px; color: var(--muted); font-size: 10px; }
.grant-layout { display: grid; grid-template-columns: minmax(320px, 390px) minmax(0, 1fr); gap: 18px; align-items: start; }
.grant-editor-panel, .grant-list-panel { display: grid; gap: 14px; }
.grant-capability-group { display: grid; gap: 7px; }
.grant-capability-group h3 { color: #60708a; font-size: 12px; }
.grant-capability-group .capability-option { padding: 9px 10px; }
.grant-list { display: grid; gap: 8px; }
.grant-item { display: grid; grid-template-columns: minmax(130px, .8fr) minmax(180px, 1.4fr) minmax(110px, .7fr) auto; gap: 10px; align-items: center; padding: 12px; border: 1px solid var(--line); border-radius: 9px; }
.grant-item > div:first-child { display: grid; gap: 3px; }
.grant-item small, .grant-expiry { color: var(--muted); font-size: 10px; }
.grant-capabilities { display: flex; flex-wrap: wrap; gap: 4px; }
@media (max-width: 1050px) {
  .feature-workspace, .role-top-grid { grid-template-columns: 1fr; }
  .role-capability-layout { grid-template-columns: 190px minmax(0, 1fr); }
  .binding-list { max-height: none; }
  .governance-check-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .standards-governance-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 720px) {
  .admin-hero { align-items: flex-start; padding: 20px; }
  .admin-priority { width: 100%; }
  .admin-view-tab { padding: 12px; }
  .admin-view-tab span { font-size: 11px; }
  .role-capability-layout { grid-template-columns: 1fr; }
  .role-selector { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .capability-editor { padding-top: 2px; }
  .capability-grid { grid-template-columns: 1fr; }
  .panel-action-footer { align-items: stretch; flex-direction: column; }
  .panel-action-footer .btn { width: 100%; }
  .binding-item { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .binding-source { grid-column: 1 / -1; }
  .governance-intro { align-items: flex-start; flex-direction: column; }
  .governance-principles { justify-content: flex-start; max-width: none; }
  .governance-check-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .governance-lower-grid { grid-template-columns: 1fr; }
  .standards-governance-grid { grid-template-columns: 1fr; }
  .binding-actions { align-items: stretch; flex-direction: column; }
  .binding-actions .inline-check { margin-right: 0; }
  .binding-actions .btn { width: 100%; }
  .bot-map-row { grid-template-columns: 1fr; }
  .grant-layout { grid-template-columns: 1fr; }
  .grant-item { grid-template-columns: 1fr auto; }
  .grant-capabilities, .grant-expiry { grid-column: 1 / -1; }
}
@media (max-width: 480px) {
  .admin-view-tabs { gap: 8px; }
  .admin-view-tab span { display: none; }
  .status-options, .role-selector { grid-template-columns: 1fr; }
  .selected-role-summary { flex-direction: column; }
  .governance-check-grid { grid-template-columns: 1fr; }
  .standards-governance-stats { grid-template-columns: 1fr; }
  .governance-flow li { grid-template-columns: 26px 1fr; }
  .governance-flow li span { grid-column: 2; }
}
</style>
