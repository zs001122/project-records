<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../api.js';
import UserSelect from './UserSelect.vue';

const props = defineProps({ project: Object, sections: Array });
const emit = defineEmits(['saved', 'cancel']);

const code = ref(props.project?.code || '');
const name = ref(props.project?.name || '');
const owners = ref(Object.fromEntries(
  props.sections.map(s => [s.key, props.project?.owners?.[s.key]?.id || ''])
));
const users = ref([]);
const usersReady = ref(false);
const loadingUsers = ref(true);
const saving = ref(false);
const error = ref('');
const dirtySections = ref({});
const hasDirty = computed(() => Object.values(dirtySections.value).some(Boolean));

const payload = computed(() => Object.fromEntries(props.sections.flatMap(s => {
  const user = users.value.find(u => u.id === owners.value[s.key]);
  return user ? [[s.key, { id: user.id, name: user.name }]] : [];
})));

async function loadUsers() {
  loadingUsers.value = true;
  usersReady.value = false;
  error.value = '';
  try {
    users.value = (await api.users()).users;
    usersReady.value = true;
  } catch (e) {
    error.value = `员工名单加载失败：${e.message}。请检查服务连接后重试。`;
  } finally {
    loadingUsers.value = false;
  }
}
onMounted(loadUsers);

async function save() {
  if (!usersReady.value || hasDirty.value) return;
  saving.value = true;
  error.value = '';
  try {
    const body = { name: name.value, owners: payload.value };
    if (props.project) await api.updateProject(props.project.code, body);
    else await api.createProject({ projectCode: code.value, ...body });
    emit('saved');
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="panel form-panel">
    <div class="panel-head">
      <div>
        <h3>{{ project ? `设置负责人 · ${project.code}` : '新建项目' }}</h3>
        <p class="muted">负责人从平台已同步用户中选择；不指定的板块没有人可以填写。</p>
      </div>
      <button class="btn btn-ghost" @click="emit('cancel')">关闭</button>
    </div>

    <div class="form-grid">
      <label class="field-label">项目编号
        <input v-model="code" :disabled="!!project" maxlength="64" placeholder="如 KNX-2026-001" />
      </label>
      <label class="field-label">项目名称
        <input v-model="name" maxlength="100" placeholder="项目名称" />
      </label>
      <label v-for="s in sections" :key="s.key" class="field-label">{{ s.label }}
        <UserSelect v-model="owners[s.key]" :users="users" @dirty="dirtySections[s.key] = $event" />
      </label>
    </div>

    <div v-if="hasDirty" class="inline-error">有负责人只输入了搜索词但尚未确认，请回车选择、从下拉框选择，或清空搜索框。</div>
    <div v-if="error" class="inline-error">
      {{ error }}
      <button v-if="!usersReady" class="btn btn-mini" @click="loadUsers">重试</button>
    </div>
    <div class="form-actions">
      <button class="btn btn-ghost" @click="emit('cancel')">取消</button>
      <button class="btn btn-primary" :disabled="saving || loadingUsers || !usersReady || hasDirty" @click="save">
        {{ saving ? '保存中…' : '保存' }}
      </button>
    </div>
  </section>
</template>
