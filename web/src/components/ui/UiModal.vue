<script setup>
import { onMounted, onBeforeUnmount } from 'vue';
import AppIcon from './AppIcon.vue';

const props = defineProps({
  title: { type: String, default: '' },
  large: Boolean,
  closeOnOverlay: { type: Boolean, default: true }
});
const emit = defineEmits(['close']);

function onKey(event) {
  if (event.key === 'Escape') emit('close');
}
onMounted(() => document.addEventListener('keydown', onKey));
onBeforeUnmount(() => document.removeEventListener('keydown', onKey));
</script>

<template>
  <teleport to="body">
    <div class="ui-modal-overlay" @click.self="closeOnOverlay && emit('close')">
      <div :class="['ui-modal', { 'ui-modal-lg': large }]" role="dialog" aria-modal="true">
        <div class="ui-modal-head">
          <h3>{{ title }}</h3>
          <button class="ui-modal-close" aria-label="关闭" @click="emit('close')"><AppIcon name="close" :size="16" /></button>
        </div>
        <div class="ui-modal-body"><slot /></div>
        <div v-if="$slots.footer" class="ui-modal-foot"><slot name="footer" /></div>
      </div>
    </div>
  </teleport>
</template>
