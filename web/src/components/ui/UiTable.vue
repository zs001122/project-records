<script setup>
import AppIcon from './AppIcon.vue';

const props = defineProps({
  columns: { type: Array, required: true },
  rows: { type: Array, default: () => [] },
  rowKey: { type: String, default: 'id' },
  loading: Boolean,
  skeletonRows: { type: Number, default: 5 },
  emptyText: { type: String, default: '暂无数据' },
  sort: { type: Object, default: null },
  clickable: Boolean
});
const emit = defineEmits(['sort', 'row-click']);

function toggleSort(column) {
  if (!column.sortable) return;
  const current = props.sort || {};
  const dir = current.key === column.key && current.dir === 'desc' ? 'asc' : 'desc';
  emit('sort', { key: column.key, dir });
}
function keyOf(row, index) {
  return row[props.rowKey] ?? index;
}
</script>

<template>
  <div class="ui-table-wrap">
    <table class="ui-table">
      <thead>
        <tr>
          <th
            v-for="column in columns"
            :key="column.key"
            :class="[{ sortable: column.sortable }, column.align ? `align-${column.align}` : '']"
            :style="column.width ? { width: column.width } : {}"
            @click="toggleSort(column)"
          >
            {{ column.title }}
            <AppIcon v-if="column.sortable" name="sort" :size="12" />
            <span v-if="sort?.key === column.key">{{ sort.dir === 'asc' ? '↑' : '↓' }}</span>
          </th>
        </tr>
      </thead>
      <tbody v-if="loading" class="ui-table-skeleton">
        <tr v-for="i in skeletonRows" :key="`skeleton-${i}`">
          <td v-for="column in columns" :key="column.key"><span class="ui-skeleton" style="width: 70%"></span></td>
        </tr>
      </tbody>
      <tbody v-else-if="rows.length">
        <tr
          v-for="(row, index) in rows"
          :key="keyOf(row, index)"
          :class="{ clickable }"
          @click="clickable && emit('row-click', row)"
        >
          <td v-for="column in columns" :key="column.key" :class="column.align ? `align-${column.align}` : ''">
            <slot :name="`cell-${column.key}`" :row="row" :value="row[column.key]" :index="index">
              {{ row[column.key] ?? '—' }}
            </slot>
          </td>
        </tr>
      </tbody>
      <tbody v-else>
        <tr>
          <td :colspan="columns.length">
            <slot name="empty">
              <div class="ui-empty" style="border: 0; background: transparent">{{ emptyText }}</div>
            </slot>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
