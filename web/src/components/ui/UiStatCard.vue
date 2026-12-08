<script setup>
import AppIcon from './AppIcon.vue';

defineProps({
  label: { type: String, required: true },
  value: { type: [String, Number], default: '—' },
  note: { type: String, default: '' },
  icon: { type: String, default: 'dashboard' },
  tone: { type: String, default: '' }
});
</script>

<template>
  <div :class="['ui-stat', tone ? `ui-stat-${tone}` : '']">
    <div class="ui-stat-top">
      <span>{{ label }}</span>
      <span class="ui-stat-icon"><AppIcon :name="icon" :size="16" /></span>
    </div>
    <div class="ui-stat-value">{{ value }}</div>
    <div v-if="note" class="ui-stat-note">{{ note }}</div>
  </div>
</template>
