<script setup>
defineProps({
  items: { type: Array, required: true },
  modelValue: { type: String, default: '' }
});
const emit = defineEmits(['update:modelValue']);
</script>

<template>
  <div class="ui-tabs">
    <button
      v-for="item in items"
      :key="item.key"
      :class="{ active: item.key === modelValue }"
      @click="emit('update:modelValue', item.key)"
    >
      {{ item.label }}
      <span v-if="item.count !== undefined && item.count !== null" class="ui-tabs-count">{{ item.count }}</span>
    </button>
  </div>
</template>
