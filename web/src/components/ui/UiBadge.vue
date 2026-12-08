<script setup>
defineProps({
  tone: { type: String, default: 'gray' },
  dot: Boolean
});
</script>

<template>
  <span :class="['ui-badge', `ui-badge-${tone}`]">
    <span v-if="dot" class="ui-badge-dot"></span>
    <slot />
  </span>
</template>
