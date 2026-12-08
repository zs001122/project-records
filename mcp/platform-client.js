import crypto from 'node:crypto';

export class PlatformError extends Error {
  constructor(message, status = 0, details = null) {
    super(message);
    this.name = 'PlatformError';
    this.status = status;
    this.details = details;
  }
}

export class PlatformClient {
  constructor(env = process.env) {
    this.baseUrl = String(env.PROJECT_RECORDS_URL || 'http://127.0.0.1:3021').replace(/\/+$/, '');
    const parsed = new URL(this.baseUrl);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new PlatformError('PROJECT_RECORDS_URL 只能是不带凭据的 HTTP(S) 地址');
    }
    this.session = String(env.PROJECT_RECORDS_SESSION || '').trim().replace(/^project_records_session=/, '');
    this.userId = String(env.PROJECT_RECORDS_USER_ID || '').trim();
    this.timeout = Math.min(120000, Math.max(5000, Number(env.PROJECT_RECORDS_TIMEOUT_MS || 45000)));
    if (this.session && /[;\s]/.test(this.session)) {
      throw new PlatformError('PROJECT_RECORDS_SESSION 只填写 project_records_session Cookie 的值，不要包含 Cookie 名称、分号或空格');
    }
  }

  async request(pathname, { method = 'GET', query = {}, body, idempotency = false } = {}) {
    if (!this.session && !this.userId) {
      throw new PlatformError('尚未配置平台身份：请在用户级 MCP 配置中设置 PROJECT_RECORDS_SESSION；隔离测试可使用 PROJECT_RECORDS_USER_ID');
    }
    const url = new URL(pathname, `${this.baseUrl}/`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
    let actualMethod = method;
    if (['PUT', 'DELETE'].includes(method)) {
      url.searchParams.set('_method', method);
      actualMethod = 'POST';
    }
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.session) headers.Cookie = `project_records_session=${this.session}`;
    else headers['X-Userid'] = this.userId;
    if (idempotency) headers['Idempotency-Key'] = crypto.randomUUID();

    let response;
    try {
      response = await fetch(url, {
        method: actualMethod,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.timeout)
      });
    } catch (error) {
      throw new PlatformError(`无法连接项目记录平台：${error.message}`);
    }
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text.slice(0, 300) }; }
    if (!response.ok) {
      const message = response.status === 401
        ? '平台登录会话无效或已过期，请更新当前用户自己的 PROJECT_RECORDS_SESSION'
        : response.status === 403
          ? `当前身份没有执行此操作的权限：${data.error || '权限不足'}`
          : data.error || `平台请求失败（HTTP ${response.status}）`;
      throw new PlatformError(message, response.status, data);
    }
    return data;
  }

  context() { return this.request('/api/context'); }
  dashboard() { return this.request('/api/dashboard'); }
  records(projectCode, query = {}) {
    const params = typeof query === 'string' ? { type: query } : query;
    return this.request(`/api/projects/${encodeURIComponent(projectCode)}/records`, { query: params });
  }
  createRecord(args) {
    return this.createTypedRecord({ ...args, type: 'product_feature' });
  }
  createTypedRecord({ projectCode, section, content, type, tags = [], standardRefs = [], taskId = null }) {
    return this.request('/api/records', {
      method: 'POST', idempotency: true,
      body: { projectCode, section, content, images: [], type, tags, standardRefs, taskId }
    });
  }
  tasks(projectCode, query = {}) { return this.request(`/api/projects/${encodeURIComponent(projectCode)}/tasks`, { query }); }
  spreadLinks(projectCode) { return this.request(`/api/projects/${encodeURIComponent(projectCode)}/spread-links`); }
  standards(query = {}) { return this.request('/api/standards', { query }); }
  standard(code, version = '') { return this.request(`/api/standards/${encodeURIComponent(code)}`, { query: { version } }); }
  conclusionDocs(query = {}) { return this.request('/api/conclusion-docs', { query }); }
  conclusionDoc(id) { return this.request(`/api/conclusion-docs/${encodeURIComponent(id)}`); }
  createConclusionDoc(body) { return this.request('/api/conclusion-docs', { method: 'POST', body }); }
  conclusionFromReport(reportId) { return this.request('/api/conclusion-docs/from-report', { method: 'POST', body: { reportId } }); }
  conclusionFromRecord(recordId) { return this.request('/api/conclusion-docs/from-record', { method: 'POST', body: { recordId } }); }
  reviewConclusion(id, decision, note = '') {
    return this.request(`/api/conclusion-docs/${encodeURIComponent(id)}/review`, { method: 'PUT', body: { decision, note } });
  }
  dimensions() { return this.request('/api/dimensions'); }
  dimensionSnapshots(query = {}) { return this.request('/api/dimensions/snapshots', { query }); }
  reports(projectCode) { return this.request('/api/reports', { query: { projectCode } }); }
  report(id) { return this.request(`/api/reports/${encodeURIComponent(id)}`); }
  generateReport(projectCode) {
    return this.request('/api/reports/generate', { method: 'POST', idempotency: true, body: { projectCode } });
  }
  users() { return this.request('/api/users'); }
  syncUsers() { return this.request('/api/users/sync', { method: 'POST' }); }
  createProject({ projectCode, name, owners }) {
    return this.request('/api/projects', { method: 'POST', body: { projectCode, name, owners } });
  }
  updateProject(projectCode, { name, owners }) {
    return this.request(`/api/projects/${encodeURIComponent(projectCode)}`, { method: 'PUT', body: { name, owners } });
  }
  grants(projectCode) { return this.request(`/api/projects/${encodeURIComponent(projectCode)}/grants`); }
  updateGrant(projectCode, { userId, capabilities, expiresAt = null }) {
    return this.request(`/api/projects/${encodeURIComponent(projectCode)}/grants`, {
      method: 'PUT', body: { userId, capabilities, expiresAt }
    });
  }
  roles() { return this.request('/api/admin/roles'); }
  updateUserRoles(userId, roles) {
    return this.request(`/api/admin/users/${encodeURIComponent(userId)}/roles`, { method: 'PUT', body: { roles } });
  }
  updateRolePermissions(role, capabilities) {
    return this.request(`/api/admin/roles/${encodeURIComponent(role)}/permissions`, { method: 'PUT', body: { capabilities } });
  }
  features() { return this.request('/api/admin/features'); }
  updateFeature(key, { scope, targetKey = '', enabled }) {
    return this.request(`/api/admin/features/${encodeURIComponent(key)}`, {
      method: 'PUT', body: { scope, targetKey, enabled }
    });
  }
}
