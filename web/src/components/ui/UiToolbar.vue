<script setup>
import { ref, watch, onBeforeUnmount } from 'vue';
import AppIcon from './AppIcon.vue';

const props = defineProps({
  search: { type: String, default: '' },
  placeholder: { type: String, default: '搜索…' },
  debounce: { type: Number, default: 250 }
});
const emit = defineEmits(['update:search']);

const value = ref(props.search);
let timer;
watch(() => props.search, next => { value.value = next; });
watch(value, next => {
  clearTimeout(timer);
  timer = setTimeout(() => emit('update:search', next), props.debounce);
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div class="ui-toolbar">
    <div class="ui-toolbar-search">
      <AppIcon name="search" :size="14" />
      <input v-model="value" :placeholder="placeholder" autocomplete="off" />
    </div>
    <div class="ui-toolbar-filters"><slot name="filters" /></div>
    <div class="ui-toolbar-actions"><slot name="actions" /></div>
  </div>
</template>
