<script setup>
import { toasts, dismiss } from '../../domain/toast.js';
import AppIcon from './AppIcon.vue';
</script>

<template>
  <teleport to="body">
    <div class="ui-toasts">
      <div v-for="item in toasts" :key="item.id" :class="['ui-toast', `ui-toast-${item.type}`]">
        <AppIcon :name="item.type === 'error' ? 'alert' : 'check'" :size="15" />
        <span>{{ item.message }}</span>
        <button class="ui-modal-close" @click="dismiss(item.id)"><AppIcon name="close" :size="13" /></button>
      </div>
    </div>
  </teleport>
</template>
