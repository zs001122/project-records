<script setup>
import { onMounted, reactive, ref } from 'vue';
import { api } from '../api.js';
import UiBadge from './ui/UiBadge.vue';
import UiModal from './ui/UiModal.vue';
import AppIcon from './ui/AppIcon.vue';
import { formatDateTime } from '../domain/format.js';
import { toastError, toastSuccess } from '../domain/toast.js';

const tokens = ref([]);
const projects = ref([]);
const latestSnapshotDate = ref('');
const loading = ref(false);
const saving = ref(false);
const runningSnapshot = ref(false);
const error = ref('');
const createdToken = ref('');
const form = reactive({ name: '', allProjects: false, projectScopes: [], rateLimitPerMin: 60, expiresAt: '' });
const endpoints = [
  ['GET', '/api/open/v1/projects', '项目清单'],
  ['GET', '/api/open/v1/records', '研发过程记录'],
  ['GET', '/api/open/v1/tasks', 'techexcel 任务镜像'],
  ['GET', '/api/open/v1/dimensions', '每日维度快照'],
  ['GET', '/api/open/v1/standards', '评审标准与条款'],
  ['GET', '/api/open/v1/conclusion-docs', '已入库结论文档']
];
async function load() {
  loading.value = true; error.value = '';
  try {
    const data = await api.openApiTokens();
    tokens.value = data.tokens; projects.value = data.projects; latestSnapshotDate.value = data.latestSnapshotDate;
  } catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
async function createToken() {
  saving.value = true;
  try {
    const result = await api.createOpenApiToken({
      name: form.name, allProjects: form.allProjects, projectScopes: form.projectScopes,
      rateLimitPerMin: Number(form.rateLimitPerMin), expiresAt: form.expiresAt ? new Date(form.expiresAt).toISOString() : null
    });
    createdToken.value = result.token;
    Object.assign(form, { name: '', allProjects: false, projectScopes: [], rateLimitPerMin: 60, expiresAt: '' });
    await load();
  } catch (e) { toastError(e.message); }
  finally { saving.value = false; }
}
async function toggle(token) {
  try {
    await api.updateOpenApiToken(token.id, { status: token.status === 'active' ? 'disabled' : 'active' });
    toastSuccess(token.status === 'active' ? '令牌已停用' : '令牌已重新启用');
    await load();
  } catch (e) { toastError(e.message); }
}
async function runSnapshot() {
  runningSnapshot.value = true;
  try {
    const result = await api.runDimensionSnapshot();
    latestSnapshotDate.value = result.date;
    toastSuccess(`维度快照已生成，共 ${result.count} 项`);
  } catch (e) { toastError(e.message); }
  finally { runningSnapshot.value = false; }
}
async function copyToken() {
  try { await navigator.clipboard.writeText(createdToken.value); toastSuccess('令牌已复制'); }
  catch { toastError('复制失败，请手工选择令牌复制'); }
}
onMounted(load);
</script>

<template>
  <div class="open-api-panel">
    <section class="panel api-intro">
      <div>
        <div class="section-eyebrow">READ ONLY OPEN API</div>
        <h2>研发只读开放接口</h2>
        <p class="muted">Bearer 令牌 + 项目范围 + 每分钟限流 + 请求审计。记录、任务和结论文档默认不返回作者或审核人姓名。</p>
      </div>
      <button class="btn btn-secondary" :disabled="runningSnapshot" @click="runSnapshot"><AppIcon name="refresh" :size="14" /> {{ runningSnapshot ? '生成中…' : '立即生成维度快照' }}</button>
    </section>

    <section class="panel token-create">
      <div class="panel-head"><div><h3>创建访问令牌</h3><p class="muted">令牌只在创建成功时完整显示一次，平台仅保存 SHA-256 哈希。</p></div></div>
      <div class="token-form">
        <label>令牌名称<input v-model="form.name" placeholder="例如：研发横向评审只读" /></label>
        <label>每分钟请求上限<input v-model.number="form.rateLimitPerMin" type="number" min="1" max="1000" /></label>
        <label>过期时间（可选）<input v-model="form.expiresAt" type="datetime-local" /></label>
        <label class="scope-all"><input v-model="form.allProjects" type="checkbox" /> 允许全部项目</label>
        <label v-if="!form.allProjects" class="scope-projects">项目范围（按住 Ctrl / Command 多选，至少选择一项）
          <select v-model="form.projectScopes" multiple size="5">
            <option v-for="project in projects" :key="project.code" :value="project.code">{{ project.code }} · {{ project.name }}</option>
          </select>
        </label>
        <button class="btn btn-primary" :disabled="saving || !form.name.trim() || (!form.allProjects && !form.projectScopes.length)" @click="createToken">{{ saving ? '创建中…' : '创建令牌' }}</button>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><div><h3>令牌列表</h3><p class="muted">最新维度快照：{{ latestSnapshotDate || '尚未生成' }}；服务启动后每天自动补齐。</p></div></div>
      <div v-if="loading" class="state-box">正在加载令牌…</div>
      <div v-else-if="error" class="inline-error">{{ error }}</div>
      <div v-else-if="!tokens.length" class="state-box">尚未创建开放接口令牌。</div>
      <div v-else class="token-list">
        <div v-for="token in tokens" :key="token.id" class="token-item">
          <div class="token-main">
            <div class="token-title"><strong>{{ token.name }}</strong><UiBadge :tone="token.status === 'active' ? 'green' : 'gray'">{{ token.status === 'active' ? '启用中' : '已停用' }}</UiBadge></div>
            <code>{{ token.tokenHint }}</code>
            <span class="muted">{{ token.allProjects ? '全部项目' : token.projectScopes.length ? token.projectScopes.join('、') : '无项目范围' }} · {{ token.rateLimitPerMin }} 次/分钟</span>
            <span class="muted">最近使用：{{ token.lastUsedAt ? formatDateTime(token.lastUsedAt) : '从未使用' }}{{ token.expiresAt ? ` · 过期：${formatDateTime(token.expiresAt)}` : '' }}</span>
          </div>
          <button :class="['btn btn-mini', token.status === 'active' ? 'btn-danger' : 'btn-secondary']" @click="toggle(token)">{{ token.status === 'active' ? '停用' : '启用' }}</button>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><div><h3>接口入口</h3><p class="muted">详细参数、返回示例和错误码见仓库 docs/open-api.md。</p></div></div>
      <div class="endpoint-list">
        <div v-for="[method, path, description] in endpoints" :key="path" class="endpoint-item"><UiBadge tone="green">{{ method }}</UiBadge><code>{{ path }}</code><span>{{ description }}</span></div>
      </div>
      <pre class="api-example">Authorization: Bearer &lt;令牌&gt;

GET /api/open/v1/records?projectCode=1A2601&type=issue&pageSize=20</pre>
    </section>

    <UiModal v-if="createdToken" title="令牌创建成功，请立即保存" @close="createdToken = ''">
      <p class="muted">完整令牌只显示这一次，关闭后无法再次查询。请通过安全方式交给调用方。</p>
      <code class="created-token">{{ createdToken }}</code>
      <template #footer><button class="btn btn-ghost" @click="createdToken = ''">关闭</button><button class="btn btn-primary" @click="copyToken">复制令牌</button></template>
    </UiModal>
  </div>
</template>

<style scoped>
.open-api-panel { display: grid; gap: 16px; }
.api-intro { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.api-intro h2 { margin: 4px 0; }
.api-intro p { margin: 0; }
.token-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: end; }
.token-form label { display: grid; gap: 5px; font-size: 12px; }
.token-form input:not([type='checkbox']), .token-form select { width: 100%; padding: 8px 10px; border: 1px solid #dce3ed; border-radius: 8px; background: #fff; color: var(--ink); }
.scope-all { display: flex !important; align-items: center; gap: 8px; min-height: 38px; }
.scope-projects { grid-column: 1 / -1; }
.token-list { display: grid; gap: 8px; }
.token-item { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px; border: 1px solid var(--line); border-radius: 9px; }
.token-main { display: grid; gap: 4px; min-width: 0; }
.token-title { display: flex; align-items: center; gap: 8px; }
.token-main code { color: #52627d; font-size: 11px; }
.token-main .muted { font-size: 11px; }
.endpoint-list { display: grid; gap: 7px; }
.endpoint-item { display: grid; grid-template-columns: 48px minmax(0, 1fr) 180px; gap: 10px; align-items: center; font-size: 12px; }
.endpoint-item code { color: #315b9e; }
.api-example { margin: 16px 0 0; padding: 14px; overflow: auto; border-radius: 9px; background: #162137; color: #d7e5ff; font-size: 11px; line-height: 1.7; }
.created-token { display: block; margin-top: 14px; padding: 14px; overflow-wrap: anywhere; border-radius: 8px; background: #f0f4fa; color: #244d91; }
@media (max-width: 640px) { .api-intro { align-items: flex-start; flex-direction: column; } .token-form { grid-template-columns: 1fr; } .endpoint-item { grid-template-columns: 48px minmax(0, 1fr); } .endpoint-item span { grid-column: 2; } }
</style>
