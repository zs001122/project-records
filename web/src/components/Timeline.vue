<script setup>
defineProps({ records: Array, user: Object, sectionLabel: Function, editable: { type: Boolean, default: false } });
const emit = defineEmits(['edit', 'delete']);
const date = (s) => new Date(s).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
</script>

<template>
  <div class="timeline">
    <div v-if="!records.length" class="empty-inline">暂无产品特征记录。</div>
    <div v-for="r in records" :key="r.id" class="timeline-item">
      <div class="timeline-dot"></div>
      <div class="timeline-card">
        <div class="record-meta">
          <span class="tag tag-gray">{{ sectionLabel(r.section) }}</span>
          <span v-if="r.task_id" class="tag tag-blue">任务 #{{ r.task_id }}</span>
          <span v-if="r.task_title" class="muted">{{ r.task_title }}</span>
          <strong>{{ r.author_name }}</strong>
          <span class="muted">{{ date(r.created_at) }}</span>
          <span v-if="r.updated_at !== r.created_at" class="muted">（已编辑）</span>
          <span class="spacer"></span>
          <template v-if="editable && r.author_id === user.id">
            <button class="btn btn-mini" @click="emit('edit', r)">编辑</button>
            <button class="btn btn-mini btn-danger" @click="emit('delete', r)">删除</button>
          </template>
          <span v-else class="tag tag-gray">只读</span>
        </div>
        <div class="record-content">{{ r.content || '（仅图片）' }}</div>
        <div class="thumbs" v-if="r.images.length">
          <a v-for="img in r.images" :key="img" :href="img" target="_blank"><img :src="img" alt="截图" /></a>
        </div>
      </div>
    </div>
  </div>
</template>
