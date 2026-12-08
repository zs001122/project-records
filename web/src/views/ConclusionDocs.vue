<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { api } from '../api.js';
import { route, updateQuery } from '../router.js';
import UiToolbar from '../components/ui/UiToolbar.vue';
import UiTabs from '../components/ui/UiTabs.vue';
import UiBadge from '../components/ui/UiBadge.vue';
import UiEmptyState from '../components/ui/UiEmptyState.vue';
import UiModal from '../components/ui/UiModal.vue';
import UiPager from '../components/ui/UiPager.vue';
import AppIcon from '../components/ui/AppIcon.vue';
import { formatDateTime } from '../domain/format.js';
import { toastError, toastSuccess } from '../domain/toast.js';

const props = defineProps({ ctx: { type: Object, required: true } });
const DOC_TYPES = [
  { key: 'risk_report', label: '风险分析报告', tone: 'amber' },
  { key: 'review_summary', label: '评审结论', tone: 'blue' },
  { key: 'project_retro', label: '项目复盘结论', tone: 'purple' },
  { key: 'custom', label: '其他结论', tone: 'gray' }
];
const STATUS = {
  pending_review: { label: '待审核', tone: 'amber' },
  archived: { label: '已入库', tone: 'green' },
  rejected: { label: '已驳回', tone: 'red' }
};
const typeMeta = key => DOC_TYPES.find(item => item.key === key) || DOC_TYPES[3];
const statusMeta = key => STATUS[key] || STATUS.pending_review;
const sourceLabel = doc => doc.source_type === 'report' ? `AI 风险报告 #${doc.source_id}` : doc.source_type === 'record' ? `评审记录 #${doc.source_id}` : '手工编写';

const scope = ref(route.query.scope === 'mine' || route.query.scope === 'review' ? route.query.scope : 'archived');
const canReviewAny = computed(() => props.ctx.user.isAdmin || props.ctx.projects.some(item => item.canAppend));
const tabs = computed(() => [
  { key: 'archived', label: '入库文档' },
  ...(canReviewAny.value ? [{ key: 'review', label: `待审核${reviewCount.value ? ` (${reviewCount.value})` : ''}` }] : []),
  { key: 'mine', label: '我提交的' }
]);
const docs = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(12);
const reviewCount = ref(0);
const loading = ref(false);
const error = ref('');
const filters = reactive({ q: '', docType: '', projectCode: '', tag: '', status: '' });
const selected = ref(null);
const editorOpen = ref(false);
const saving = ref(false);
const reviewNote = ref('');
const form = reactive({ id: null, projectCode: '', docType: 'custom', title: '', section: '', tagsText: '', content: '' });
let timer;

async function load() {
  loading.value = true; error.value = '';
  try {
    const data = await api.conclusionDocs({ scope: scope.value, ...filters, page: page.value, pageSize: pageSize.value });
    docs.value = data.docs; total.value = data.total; reviewCount.value = data.reviewCount;
  } catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
function changeScope(value) {
  scope.value = value; page.value = 1;
  filters.status = '';
  updateQuery({ scope: value === 'archived' ? '' : value });
  load();
}
function showCreate() {
  Object.assign(form, { id: null, projectCode: props.ctx.projects[0]?.code || '', docType: 'custom', title: '', section: '', tagsText: '', content: '' });
  editorOpen.value = true;
}
function showEdit(doc) {
  Object.assign(form, { id: doc.id, projectCode: doc.project_code, docType: doc.doc_type, title: doc.title, section: doc.section, tagsText: doc.tags.join('、'), content: doc.content });
  selected.value = null; editorOpen.value = true;
}
async function save() {
  saving.value = true;
  try {
    const body = { projectCode: form.projectCode, docType: form.docType, title: form.title, section: form.section, content: form.content, tags: form.tagsText.split(/[、,，;；]/).map(value => value.trim()).filter(Boolean) };
    if (form.id) await api.updateConclusionDoc(form.id, body);
    else await api.createConclusionDoc(body);
    toastSuccess(form.id ? '文档已更新并重新进入待审核' : '结论文档已提交，等待人工审核');
    editorOpen.value = false; await load();
  } catch (e) { toastError(e.message); }
  finally { saving.value = false; }
}
async function openDoc(doc) {
  reviewNote.value = '';
  try { selected.value = await api.conclusionDoc(doc.id); }
  catch (e) { toastError(e.message); }
}
async function review(decision) {
  if (!selected.value) return;
  saving.value = true;
  try {
    await api.reviewConclusionDoc(selected.value.id, { decision, note: reviewNote.value });
    toastSuccess(decision === 'approve' ? '审核通过，文档已入库' : '文档已驳回');
    selected.value = null; await load();
  } catch (e) { toastError(e.message); }
  finally { saving.value = false; }
}
watch(() => [filters.q, filters.docType, filters.projectCode, filters.tag, filters.status], () => {
  clearTimeout(timer); timer = setTimeout(() => { page.value = 1; load(); }, 250);
});
watch(page, load);
onMounted(load);
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div class="conclusions-page">
    <div class="page-heading">
      <div>
        <h2>结论文档</h2>
        <p>分析结果先形成结论文档，经项目经理、产品经理或系统管理员审核后才入库；未审核内容不进入公共检索。</p>
      </div>
      <button class="btn btn-primary" :disabled="!ctx.projects.length" @click="showCreate"><AppIcon name="plus" :size="14" /> 新建结论文档</button>
    </div>

    <UiTabs :items="tabs" :model-value="scope" @update:model-value="changeScope" />
    <UiToolbar :search="filters.q" placeholder="搜索标题、内容、项目或提交人" @update:search="filters.q = $event">
      <template #filters>
        <select v-model="filters.docType"><option value="">全部类型</option><option v-for="item in DOC_TYPES" :key="item.key" :value="item.key">{{ item.label }}</option></select>
        <select v-model="filters.projectCode"><option value="">全部项目</option><option v-for="item in ctx.projects" :key="item.code" :value="item.code">{{ item.code }} · {{ item.name }}</option></select>
        <select v-if="scope === 'mine'" v-model="filters.status"><option value="">全部状态</option><option value="pending_review">待审核</option><option value="archived">已入库</option><option value="rejected">已驳回</option></select>
        <input v-model="filters.tag" class="tag-filter" placeholder="标签" />
      </template>
    </UiToolbar>
    <div v-if="error" class="inline-error">{{ error }}</div>
    <div v-if="loading" class="state-box">正在加载结论文档…</div>
    <UiEmptyState v-else-if="!docs.length" icon="report" :title="scope === 'review' ? '没有待审核文档' : scope === 'mine' ? '还没有提交结论文档' : '入库文档为空'"
      :description="scope === 'archived' ? '审核通过的结论文档会出现在这里，供检索复用。' : '可手工编写，或从 AI 风险报告和评审结论记录生成。'" />
    <div v-else class="conclusion-grid">
      <article v-for="doc in docs" :key="doc.id" class="conclusion-card" @click="openDoc(doc)">
        <div class="conclusion-card-top">
          <UiBadge :tone="typeMeta(doc.doc_type).tone">{{ typeMeta(doc.doc_type).label }}</UiBadge>
          <UiBadge :tone="statusMeta(doc.status).tone">{{ statusMeta(doc.status).label }}</UiBadge>
        </div>
        <h3>{{ doc.title }}</h3>
        <p class="conclusion-excerpt">{{ doc.content }}</p>
        <div class="conclusion-tags"><span v-for="tag in doc.tags" :key="tag">#{{ tag }}</span></div>
        <div class="conclusion-card-meta">
          <span>{{ doc.project_code }} · {{ doc.project_name }}</span>
          <span>{{ sourceLabel(doc) }}</span>
        </div>
        <div class="conclusion-card-foot">
          <span>{{ doc.author_name }} · {{ formatDateTime(doc.created_at) }}</span>
          <span class="conclusion-card-actions"><UiBadge v-if="doc.canReview" tone="amber">待你审核</UiBadge><button class="btn btn-mini btn-ghost" @click.stop="openDoc(doc)">查看详情</button></span>
        </div>
      </article>
    </div>
    <UiPager :page="page" :page-size="pageSize" :page-size-options="[12, 24, 48]" :total="total" @update:page="page = $event" @update:pageSize="pageSize = $event; page = 1; load()" />

    <UiModal v-if="editorOpen" :title="form.id ? '编辑结论文档' : '新建结论文档'" large @close="editorOpen = false">
      <div class="form-grid">
        <label>所属项目<select v-model="form.projectCode" :disabled="!!form.id"><option v-for="item in ctx.projects" :key="item.code" :value="item.code">{{ item.code }} · {{ item.name }}</option></select></label>
        <label>文档类型<select v-model="form.docType"><option v-for="item in DOC_TYPES" :key="item.key" :value="item.key">{{ item.label }}</option></select></label>
        <label class="form-span">标题<input v-model="form.title" maxlength="200" placeholder="一句话概括结论" /></label>
        <label>板块（可选）<select v-model="form.section"><option value="">不指定</option><option v-for="item in ctx.sections" :key="item.key" :value="item.key">{{ item.label }}</option></select></label>
        <label>标签<input v-model="form.tagsText" placeholder="例如：电源、评审、整改" /></label>
        <label class="form-span">结论内容<textarea v-model="form.content" rows="14" maxlength="50000" placeholder="记录结论、依据、适用范围和后续建议。提交后仍需人工审核，不会直接入库。" /></label>
      </div>
      <template #footer><button class="btn btn-ghost" @click="editorOpen = false">取消</button><button class="btn btn-primary" :disabled="saving" @click="save">{{ form.id ? '保存并重新送审' : '提交审核' }}</button></template>
    </UiModal>

    <UiModal v-if="selected" :title="selected.title" large @close="selected = null">
      <div class="doc-detail-meta">
        <UiBadge :tone="typeMeta(selected.doc_type).tone">{{ typeMeta(selected.doc_type).label }}</UiBadge>
        <UiBadge :tone="statusMeta(selected.status).tone">{{ statusMeta(selected.status).label }}</UiBadge>
        <span>{{ selected.project_code }} · {{ selected.project_name }}</span>
        <span>{{ sourceLabel(selected) }}</span>
      </div>
      <div class="doc-detail-info">
        <span>提交人：{{ selected.author_name }}</span><span>提交时间：{{ formatDateTime(selected.created_at) }}</span>
        <span v-if="selected.reviewer_name">审核人：{{ selected.reviewer_name }}</span><span v-if="selected.reviewed_at">审核时间：{{ formatDateTime(selected.reviewed_at) }}</span>
      </div>
      <div v-if="selected.review_note" class="review-note"><strong>审核意见</strong><p>{{ selected.review_note }}</p></div>
      <div class="doc-content">{{ selected.content }}</div>
      <div v-if="selected.standard_refs.length" class="doc-standard-refs"><strong>引用标准条款</strong><code v-for="ref in selected.standard_refs" :key="ref">{{ ref }}</code></div>
      <div v-if="selected.canReview" class="review-box">
        <label>审核意见（驳回时必填）<textarea v-model="reviewNote" rows="3" placeholder="说明审核意见或需要补充的内容" /></label>
      </div>
      <template #footer>
        <button v-if="selected.canEdit" class="btn btn-secondary" @click="showEdit(selected)">编辑并重新送审</button>
        <template v-if="selected.canReview">
          <button class="btn btn-danger" :disabled="saving" @click="review('reject')">驳回</button>
          <button class="btn btn-primary" :disabled="saving" @click="review('approve')">审核通过并入库</button>
        </template>
        <button v-else class="btn btn-ghost" @click="selected = null">关闭</button>
      </template>
    </UiModal>
  </div>
</template>

<style scoped>
.conclusions-page { display: grid; gap: 16px; }
.page-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.page-heading h2 { margin: 0 0 5px; }
.page-heading p { margin: 0; color: var(--muted); }
.tag-filter { width: 100px; }
.conclusion-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.conclusion-card { display: flex; flex-direction: column; min-width: 0; min-height: 250px; padding: 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); cursor: pointer; transition: border-color .15s, box-shadow .15s; }
.conclusion-card:hover { border-color: #b9c9ec; box-shadow: 0 5px 18px rgba(31, 52, 91, .06); }
.conclusion-card-top, .conclusion-card-meta, .conclusion-card-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.conclusion-card h3 { margin: 12px 0 8px; font-size: 15px; }
.conclusion-excerpt { display: -webkit-box; flex: 1; margin: 0; overflow: hidden; color: #53627a; font-size: 12px; line-height: 1.75; white-space: pre-wrap; -webkit-line-clamp: 4; -webkit-box-orient: vertical; }
.conclusion-tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0; color: #5870a1; font-size: 10px; }
.conclusion-card-meta { align-items: flex-start; flex-direction: column; color: var(--muted); font-size: 10px; }
.conclusion-card-foot { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--line); color: var(--muted); font-size: 10px; }
.conclusion-card-actions { display: inline-flex; align-items: center; gap: 6px; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.form-grid label, .review-box label { display: grid; gap: 5px; font-size: 12px; }
.form-grid input, .form-grid select, .form-grid textarea, .review-box textarea { width: 100%; padding: 8px 10px; border: 1px solid #dce3ed; border-radius: 8px; background: #fff; color: var(--ink); }
.form-span { grid-column: 1 / -1; }
.doc-detail-meta, .doc-detail-info { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; color: var(--muted); font-size: 11px; }
.doc-detail-info { margin-top: 10px; }
.doc-content { margin: 18px 0; padding: 18px; border-radius: 10px; background: #f8fafc; line-height: 1.85; white-space: pre-wrap; }
.review-note { margin-top: 14px; padding: 12px; border-radius: 8px; background: #fff7e8; color: #805716; }
.review-note p { margin: 5px 0 0; }
.doc-standard-refs { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.doc-standard-refs code { padding: 4px 6px; border-radius: 5px; background: #eef4ff; color: #315b9e; font-size: 10px; }
.review-box { margin-top: 16px; }
@media (max-width: 1100px) { .conclusion-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 640px) { .conclusion-grid, .form-grid { grid-template-columns: 1fr; } .page-heading { flex-direction: column; } }
</style>
