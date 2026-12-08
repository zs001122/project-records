<script setup>
import UiBadge from './ui/UiBadge.vue';
import UserAvatar from './ui/UserAvatar.vue';
import AppIcon from './ui/AppIcon.vue';
import { recordTypeLabel, recordTypeTone } from '../domain/recordTypes.js';
import { formatDateTime } from '../domain/format.js';

defineProps({
  records: { type: Array, default: () => [] },
  user: { type: Object, required: true },
  sectionLabel: { type: Function, required: true },
  editable: Boolean,
  convertingId: { type: Number, default: null }
});
const emit = defineEmits(['edit', 'delete', 'open-task', 'create-conclusion']);
</script>

<template>
  <div class="record-list">
    <article v-for="record in records" :key="record.id" class="record-item">
      <div class="record-item-head">
        <UiBadge tone="gray">{{ sectionLabel(record.section) }}</UiBadge>
        <UiBadge :tone="recordTypeTone(record.type)">{{ recordTypeLabel(record.type) }}</UiBadge>
        <UiBadge v-for="tag in record.tags" :key="tag" tone="gray">#{{ tag }}</UiBadge>
        <a v-if="record.task_id" class="task-link" href="#" @click.prevent="emit('open-task', record.task_id)">
          <AppIcon name="task" :size="12" />
          #{{ record.task_id }} {{ record.task_title }}
        </a>
        <span class="spacer"></span>
        <UserAvatar :name="record.author_name" :size="22" />
        <span>{{ record.author_name }}</span>
        <span class="muted">{{ formatDateTime(record.created_at) }}</span>
        <span v-if="record.updated_at !== record.created_at" class="muted">（已编辑）</span>
        <button v-if="record.type === 'review_note'" class="btn btn-mini btn-secondary" :disabled="convertingId === record.id" @click="emit('create-conclusion', record)">
          {{ convertingId === record.id ? '提交中…' : '转结论文档' }}
        </button>
        <template v-if="editable && record.author_id === user.id">
          <button class="btn btn-mini" @click="emit('edit', record)"><AppIcon name="edit" :size="12" /> 编辑</button>
          <button class="btn btn-mini btn-danger" @click="emit('delete', record)"><AppIcon name="trash" :size="12" /> 删除</button>
        </template>
        <UiBadge v-else tone="gray">只读</UiBadge>
      </div>
      <div class="record-item-body">{{ record.content || '（仅图片）' }}</div>
      <div v-if="record.standard_ref_details?.length" class="record-standard-refs">
        <span v-for="item in record.standard_ref_details" :key="item.ref" class="record-standard-ref" :title="item.content">
          <AppIcon name="book" :size="12" />
          {{ item.standardCode }}@{{ item.version }}:{{ item.clauseNo }}{{ item.title ? ` · ${item.title}` : '' }}
        </span>
      </div>
      <div v-if="record.images.length" class="thumbs">
        <a v-for="img in record.images" :key="img" :href="img" target="_blank"><img :src="img" alt="截图" /></a>
      </div>
    </article>
  </div>
</template>
