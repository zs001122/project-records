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

  async requestBinary(pathname, { query = {}, data, fileName = 'techexcel-export.csv' } = {}) {
    if (!this.session && !this.userId) {
      throw new PlatformError('尚未配置平台身份：请在用户级 MCP 配置中设置 PROJECT_RECORDS_SESSION；隔离测试可使用 PROJECT_RECORDS_USER_ID');
    }
    const url = new URL(pathname, `${this.baseUrl}/`);
    for (const [key, value] of Object.entries({ ...query, fileName })) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
    const headers = { Accept: 'application/json', 'Content-Type': 'application/octet-stream' };
    if (this.session) headers.Cookie = `project_records_session=${this.session}`;
    else headers['X-Userid'] = this.userId;
    let response;
    try {
      response = await fetch(url, {
        method: 'POST', headers, body: Buffer.isBuffer(data) ? data : Buffer.from(data),
        signal: AbortSignal.timeout(this.timeout)
      });
    } catch (error) {
      throw new PlatformError(`无法连接项目记录平台：${error.message}`);
    }
    const text = await response.text();
    let result = {};
    try { result = text ? JSON.parse(text) : {}; } catch { result = { error: text.slice(0, 300) }; }
    if (!response.ok) {
      const message = response.status === 401
        ? '平台登录会话无效或已过期，请更新当前用户自己的 PROJECT_RECORDS_SESSION'
        : response.status === 403
          ? `当前身份没有执行此操作的权限：${result.error || '权限不足'}`
          : result.error || `平台请求失败（HTTP ${response.status}）`;
      throw new PlatformError(message, response.status, result);
    }
    return result;
  }

  context() { return this.request('/api/context'); }
  dashboard() { return this.request('/api/dashboard'); }
  records(projectCode, query = {}) {
    const params = typeof query === 'string' ? { type: query } : query;
    return this.request(`/api/projects/${encodeURIComponent(projectCode)}/records`, { query: params });
  }
  ingestMessages(query = {}) { return this.request('/api/ingest/messages', { query }); }
  confirmIngestMessage(id, body = {}) {
    return this.request(`/api/ingest/messages/${encodeURIComponent(id)}/confirm`, { method: 'PUT', body });
  }
  ignoreIngestMessage(id, note = '') {
    return this.request(`/api/ingest/messages/${encodeURIComponent(id)}/ignore`, { method: 'PUT', body: { note } });
  }
  createRecord(args) {
    return this.createTypedRecord({ ...args, type: 'product_feature' });
  }
  createTypedRecord({ projectCode, section, content, type, images = [], tags = [], standardRefs = [], taskId = null }) {
    return this.request('/api/records', {
      method: 'POST', idempotency: true,
      body: { projectCode, section, content, images, type, tags, standardRefs, taskId }
    });
  }
  updateRecord(recordId, { content, images, taskId, tags, standardRefs }) {
    const body = { content, images };
    if (taskId !== undefined) body.taskId = taskId;
    if (tags !== undefined) body.tags = tags;
    if (standardRefs !== undefined) body.standardRefs = standardRefs;
    return this.request(`/api/records/${encodeURIComponent(recordId)}`, { method: 'PUT', body });
  }
  deleteRecord(recordId) {
    return this.request(`/api/records/${encodeURIComponent(recordId)}`, { method: 'DELETE' });
  }
  tasks(projectCode, query = {}) { return this.request(`/api/projects/${encodeURIComponent(projectCode)}/tasks`, { query }); }
  spreadLinks(projectCode) { return this.request(`/api/projects/${encodeURIComponent(projectCode)}/spread-links`); }
  createSpreadLink(projectCode, { name, url, ownerId, note }) {
    return this.request(`/api/projects/${encodeURIComponent(projectCode)}/spread-links`, {
      method: 'POST', body: { name, url, ownerId, note }
    });
  }
  updateSpreadLink(linkId, { name, url, ownerId, note }) {
    return this.request(`/api/spread-links/${encodeURIComponent(linkId)}`, {
      method: 'PUT', body: { name, url, ownerId, note }
    });
  }
  deleteSpreadLink(linkId) {
    return this.request(`/api/spread-links/${encodeURIComponent(linkId)}`, { method: 'DELETE' });
  }
  uploadImage(data) {
    return this.request('/api/images', { method: 'POST', body: { data } });
  }
  deleteImage(token) {
    return this.request(`/api/images/${encodeURIComponent(token)}`, { method: 'DELETE' });
  }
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
  governanceOverview() { return this.request('/api/admin/governance/overview'); }
  auditLogs(query = {}) { return this.request('/api/admin/audit-logs', { query }); }
  wecomBotMappings() { return this.request('/api/admin/wecom-bot/mappings'); }
  updateWecomBotMappings(mappings) {
    return this.request('/api/admin/wecom-bot/mappings', { method: 'PUT', body: { mappings } });
  }
  standardsGovernance() { return this.request('/api/admin/standards/governance'); }
  createStandard(body) { return this.request('/api/admin/standards', { method: 'POST', body }); }
  updateStandard(code, body) {
    return this.request(`/api/admin/standards/${encodeURIComponent(code)}`, { method: 'PUT', body });
  }
  createStandardVersion(code, body) {
    return this.request(`/api/admin/standards/${encodeURIComponent(code)}/versions`, { method: 'POST', body });
  }
  updateStandardClause(code, version, clauseNo, body) {
    return this.request(`/api/admin/standards/${encodeURIComponent(code)}/versions/${encodeURIComponent(version)}/clauses/${encodeURIComponent(clauseNo)}`, {
      method: 'PUT', body
    });
  }
  importStandard(body) { return this.request('/api/admin/standards/import', { method: 'POST', body }); }
  techexcelImport({ content, encoding = 'utf8', fileName = 'techexcel-export.csv', force = false, dryRun = false }) {
    let data;
    try { data = encoding === 'base64' ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf8'); }
    catch { throw new PlatformError('TechExcel 文件内容编码无效'); }
    if (!data.length) throw new PlatformError('TechExcel 文件内容不能为空');
    return this.requestBinary('/api/admin/techexcel/import', { data, fileName, query: { force, dryRun } });
  }
  techexcelRuns(query = {}) { return this.request('/api/admin/techexcel/runs', { query }); }
  techexcelPreprocess(runId, query = {}) { return this.request(`/api/admin/techexcel/runs/${encodeURIComponent(runId)}/preprocess`, { query }); }
  techexcelRules() { return this.request('/api/admin/techexcel/rules'); }
  updateTechexcelRules(rules) { return this.request('/api/admin/techexcel/rules', { method: 'PUT', body: { rules } }); }
  techexcelAliases() { return this.request('/api/admin/techexcel/aliases'); }
  updateTechexcelAlias(rawName, userId = '') {
    return this.request(`/api/admin/techexcel/aliases/${encodeURIComponent(rawName)}`, { method: 'PUT', body: { userId } });
  }
  projectBindingSummary() { return this.request('/api/admin/project-bindings/summary'); }
  previewProjectBindings(rows, mapping = {}) {
    return this.request('/api/admin/project-bindings/preview', { method: 'POST', body: { rows, mapping } });
  }
  applyProjectBindings(rows, mapping = {}, createMissingProjects = false) {
    return this.request('/api/admin/project-bindings/apply', { method: 'POST', body: { rows, mapping, createMissingProjects } });
  }
}
