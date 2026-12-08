<script setup>
import { onMounted, ref } from 'vue';
import { api } from '../api.js';

const emit = defineEmits(['close']);
const loading = ref(true);
const generating = ref(false);
const error = ref('');
const config = ref(null);
const token = ref('');
const copied = ref('');

async function load() {
  loading.value = true; error.value = '';
  try { config.value = await api.mcpConfig(); }
  catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
async function generate() {
  if (config.value?.hasToken && !window.confirm('生成新令牌后，原令牌会立即失效，已配置的连接器需要同步更新。是否继续？')) return;
  generating.value = true; error.value = '';
  try {
    const data = await api.createMcpToken();
    token.value = data.token;
    config.value = { ...config.value, url: data.url, hasToken: true };
  } catch (e) { error.value = e.message; }
  finally { generating.value = false; }
}
async function copy(value, field) {
  try {
    await navigator.clipboard.writeText(value);
    copied.value = field;
    setTimeout(() => { if (copied.value === field) copied.value = ''; }, 1800);
  } catch { error.value = '复制失败，请手动选择并复制。'; }
}
onMounted(load);
</script>

<template>
  <div class="mcp-backdrop" @click.self="emit('close')">
    <section class="mcp-dialog" role="dialog" aria-modal="true" aria-labelledby="mcp-dialog-title">
      <header class="mcp-dialog-head">
        <div>
          <div class="eyebrow">MCP CONNECTOR</div>
          <h2 id="mcp-dialog-title">配置平台使用助手</h2>
          <p>将以下信息填写到智能助理的「添加连接器」页面。</p>
        </div>
        <button class="mcp-close" aria-label="关闭" @click="emit('close')">×</button>
      </header>

      <div v-if="loading" class="state-box">正在读取接入信息…</div>
      <template v-else-if="config">
        <div class="mcp-field">
          <div class="mcp-field-label"><span>1. 连接器名称</span><button class="btn btn-mini" @click="copy(config.connectorName, 'name')">{{ copied === 'name' ? '已复制' : '复制' }}</button></div>
          <div class="mcp-value">{{ config.connectorName }}</div>
        </div>
        <div class="mcp-field">
          <div class="mcp-field-label"><span>2. URL</span><button class="btn btn-mini" @click="copy(config.url, 'url')">{{ copied === 'url' ? '已复制' : '复制' }}</button></div>
          <div class="mcp-value code-value">{{ config.url }}</div>
        </div>
        <div class="mcp-field">
          <div class="mcp-field-label"><span>3. 静态凭证</span></div>
          <p class="mcp-help">使用 Bearer 令牌认证。令牌只代表当前登录用户，操作权限与平台内保持一致。</p>
          <button class="btn btn-primary generate-btn" :disabled="generating" @click="generate">
            {{ generating ? '正在生成…' : (config.hasToken ? '重置并生成新令牌' : '生成我的令牌') }}
          </button>
          <div v-if="config.hasToken && !token" class="mcp-existing">当前已生成过令牌{{ config.tokenHint ? `（尾号 ${config.tokenHint}）` : '' }}。如未保存，可重置生成新令牌。</div>
        </div>

        <div v-if="token" class="mcp-token-panel">
          <div class="token-warning">令牌仅本次显示，请立即复制并保存到连接器，不要分享给他人。</div>
          <label>Bearer 令牌</label>
          <div class="token-copy-row"><code>{{ token }}</code><button class="btn btn-mini" @click="copy(token, 'token')">{{ copied === 'token' ? '已复制' : '复制' }}</button></div>
          <label>如果连接器要求填写请求头</label>
          <div class="header-example"><span>名称：<strong>Authorization</strong></span><span>值：<strong>Bearer 上方令牌</strong></span></div>
          <button class="btn btn-secondary" @click="copy(`Bearer ${token}`, 'header')">{{ copied === 'header' ? '已复制完整请求头值' : '复制完整 Authorization 值' }}</button>
        </div>
      </template>
      <div v-if="error" class="inline-error">{{ error }}</div>
      <footer class="mcp-dialog-foot">每位成员使用自己的令牌；重置后旧令牌立即失效。</footer>
    </section>
  </div>
</template>

<style scoped>
.mcp-backdrop { position: fixed; inset: 0; z-index: 100; display: grid; place-items: center; padding: 24px; background: rgba(15,25,45,.48); backdrop-filter: blur(4px); }
.mcp-dialog { width: min(650px, 100%); max-height: calc(100vh - 48px); overflow-y: auto; padding: 24px; border: 1px solid rgba(255,255,255,.7); border-radius: 18px; background: #fff; box-shadow: 0 24px 70px rgba(15,30,60,.22); }
.mcp-dialog-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
.mcp-dialog-head h2 { margin: 0; font-size: 21px; }
.mcp-dialog-head p { margin: 5px 0 0; color: var(--muted); font-size: 12px; }
.mcp-close { width: 32px; height: 32px; flex: 0 0 32px; border: 0; border-radius: 9px; background: #f0f3f8; color: #65748c; cursor: pointer; font-size: 22px; line-height: 1; }
.mcp-field { padding: 15px 0; border-top: 1px solid #edf1f6; }
.mcp-field-label { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 7px; color: #52617a; font-size: 12px; font-weight: 650; }
.mcp-value { padding: 10px 12px; border: 1px solid #e1e7f0; border-radius: 9px; background: #f8fafc; color: #34445e; }
.code-value { overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }
.mcp-help { margin: 0 0 12px; color: var(--muted); font-size: 12px; }
.generate-btn { width: 100%; }
.mcp-existing { margin-top: 9px; color: var(--muted); font-size: 11px; text-align: center; }
.mcp-token-panel { margin-top: 4px; padding: 15px; border: 1px solid #c8d7f8; border-radius: 12px; background: #f5f8ff; }
.token-warning { margin-bottom: 12px; color: #91631c; font-size: 12px; }
.mcp-token-panel label { display: block; margin: 10px 0 5px; color: #596b88; font-size: 11px; }
.token-copy-row { display: flex; align-items: flex-start; gap: 8px; }
.token-copy-row code { min-width: 0; flex: 1; padding: 9px; border-radius: 8px; background: #fff; color: #334b75; overflow-wrap: anywhere; font-size: 11px; }
.header-example { display: flex; flex-direction: column; gap: 3px; margin-bottom: 10px; color: #52617a; font-size: 12px; }
.mcp-dialog-foot { margin-top: 18px; padding-top: 13px; border-top: 1px solid #edf1f6; color: var(--muted); font-size: 11px; text-align: center; }
@media (max-width: 640px) { .mcp-backdrop { padding: 10px; } .mcp-dialog { max-height: calc(100vh - 20px); padding: 18px; border-radius: 14px; } .token-copy-row { flex-direction: column; } }
</style>
