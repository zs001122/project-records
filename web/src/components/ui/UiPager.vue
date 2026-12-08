<script setup>
import { computed } from 'vue';

const props = defineProps({
  total: { type: Number, default: 0 },
  page: { type: Number, default: 1 },
  pageSize: { type: Number, default: 20 },
  pageSizeOptions: { type: Array, default: () => [20, 50, 100] }
});
const emit = defineEmits(['update:page', 'update:pageSize']);

const pages = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)));
const items = computed(() => {
  const current = Math.min(props.page, pages.value);
  const result = [];
  const push = value => { if (!result.includes(value)) result.push(value); };
  push(1);
  for (let p = current - 1; p <= current + 1; p++) if (p > 1 && p < pages.value) push(p);
  if (pages.value > 1) push(pages.value);
  const withGaps = [];
  for (let i = 0; i < result.length; i++) {
    if (i > 0 && result[i] - result[i - 1] > 1) withGaps.push('…');
    withGaps.push(result[i]);
  }
  return withGaps;
});
function go(page) {
  const target = Math.min(Math.max(1, page), pages.value);
  if (target !== props.page) emit('update:page', target);
}
</script>

<template>
  <div v-if="total" class="ui-pager">
    <span class="ui-pager-total">共 {{ total }} 条</span>
    <select :value="pageSize" @change="emit('update:pageSize', Number($event.target.value))">
      <option v-for="option in pageSizeOptions" :key="option" :value="option">{{ option }} 条/页</option>
    </select>
    <div class="ui-pager-pages">
      <button :disabled="page <= 1" @click="go(page - 1)">上一页</button>
      <template v-for="(item, index) in items" :key="`${item}-${index}`">
        <span v-if="item === '…'" class="muted">…</span>
        <button v-else :class="{ active: item === page }" @click="go(item)">{{ item }}</button>
      </template>
      <button :disabled="page >= pages" @click="go(page + 1)">下一页</button>
    </div>
  </div>
</template>
