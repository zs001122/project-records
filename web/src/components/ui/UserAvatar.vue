<script setup>
import { computed } from 'vue';

const props = defineProps({
  name: { type: String, default: '' },
  size: { type: Number, default: 26 }
});

const PALETTE = ['#2f5bd0', '#0f9d63', '#7c3aed', '#b45309', '#0e7490', '#be3455', '#4d7c0f', '#5b5fc7'];
const style = computed(() => {
  const text = props.name || '?';
  let hash = 0;
  for (const ch of text) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return {
    width: `${props.size}px`,
    height: `${props.size}px`,
    fontSize: `${Math.max(11, props.size * 0.42)}px`,
    background: PALETTE[hash % PALETTE.length]
  };
});
const initial = computed(() => (props.name || '?').trim().slice(0, 1) || '?');
</script>

<template>
  <span class="ui-avatar" :style="style" :title="name">{{ initial }}</span>
</template>
