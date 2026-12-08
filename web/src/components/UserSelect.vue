<script setup>
import { computed, ref, watch } from 'vue';

const props = defineProps({
  modelValue: { type: String, default: '' },
  users: { type: Array, default: () => [] }
});
const emit = defineEmits(['update:modelValue', 'dirty']);

const keyword = ref('');
const MAX_OPTIONS = 60;

const selected = computed(() => props.users.find(u => u.id === props.modelValue) || null);
const userText = user => [user.name, user.accountName, user.id, user.title, user.department].filter(Boolean).join(' ').toLowerCase();
const userLabel = user => `${user.name}（${user.accountName || user.id}）${user.title ? ` · ${user.title}` : ''}${user.department ? ` · ${user.department}` : ''}`;
const matches = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return props.users.slice(0, MAX_OPTIONS);
  return props.users
    .filter(u => userText(u).includes(kw))
    .slice(0, MAX_OPTIONS);
});

watch(keyword, value => {
  emit('dirty', !!value.trim() && value.trim() !== (selected.value?.name || ''));
});

function selectUser(user) {
  emit('update:modelValue', user.id);
  keyword.value = user.name;
  emit('dirty', false);
}

function onSelect(event) {
  const user = props.users.find(u => u.id === event.target.value);
  if (user) selectUser(user);
  else {
    emit('update:modelValue', '');
    keyword.value = '';
    emit('dirty', false);
  }
}

function onEnter() {
  if (matches.value.length) selectUser(matches.value[0]);
  else emit('dirty', true);
}

function onBlur() {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) {
    if (props.modelValue) emit('update:modelValue', '');
    emit('dirty', false);
    return;
  }
  if (selected.value && selected.value.name.toLowerCase() === kw) {
    emit('dirty', false);
    return;
  }
  const exact = props.users.filter(u => [u.name, u.accountName, u.id].some(value => String(value || '').toLowerCase() === kw));
  const candidate = exact.length === 1 ? exact[0] : (matches.value.length === 1 ? matches.value[0] : null);
  if (candidate) selectUser(candidate);
  else emit('dirty', true);
}
</script>

<template>
  <div class="user-select">
    <input
      v-model="keyword"
      class="user-select-search"
      type="search"
      placeholder="输入姓名 / 账号 / 职务 / 部门搜索，回车选择第一个结果"
      autocomplete="off"
      @keydown.enter.prevent="onEnter"
      @blur="onBlur"
    />
    <select :value="modelValue" @change="onSelect">
      <option value="">（暂不指定）</option>
      <option v-if="selected && !matches.some(u => u.id === selected.id)" :value="selected.id">{{ userLabel(selected) }}</option>
      <option v-for="u in matches" :key="u.id" :value="u.id">{{ userLabel(u) }}</option>
    </select>
    <div v-if="keyword && !selected" class="select-hint">
      {{ matches.length ? `匹配 ${matches.length} 人，请回车或从下拉框确认选择` : '没有匹配人员' }}
    </div>
  </div>
</template>

<style scoped>
.user-select { margin-top: 4px; }
.user-select-search,
.user-select select {
  display: block;
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #e2e8f0;
  border-radius: 7px;
  padding: 7px 10px;
  font: inherit;
  background: #fff;
  color: #0f172a;
}
.user-select-search { margin-bottom: 6px; }
.user-select select { cursor: pointer; }
.select-hint { margin-top: 4px; font-size: 11px; color: #b45309; }
</style>
