<script setup>
import AppIcon from './AppIcon.vue';

defineProps({
  icon: { type: String, default: 'inbox' },
  title: { type: String, default: '暂无数据' },
  description: { type: String, default: '' }
});
</script>

<template>
  <div class="ui-empty">
    <div class="ui-empty-icon"><AppIcon :name="icon" :size="22" /></div>
    <div class="ui-empty-title">{{ title }}</div>
    <div v-if="description" class="ui-empty-desc">{{ description }}</div>
    <slot />
  </div>
</template>
