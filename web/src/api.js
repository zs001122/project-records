async function request(url, options = {}) {
  const { query, ...init } = options;
  const target = new URL(url, location.origin);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== '') target.searchParams.set(key, String(value));
  }
  const method = String(init.method || 'GET').toUpperCase();
  if (method === 'PUT' || method === 'DELETE') {
    target.searchParams.set('_method', method);
    init.method = 'POST';
  }
  const r = await fetch(target.pathname + target.search + target.hash, {
    credentials: 'include',
    ...init,
    headers: {
      // File/Blob 直接作为请求体上传（techexcel 导出文件），其余按 JSON 提交
      ...(init.body && !(init.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {})
    }
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(data.error || `请求失败 ${r.status}`);
    err.status = r.status;
    throw err;
  }
  return data;
}

const json = (method, body, headers = {}) => ({ method, body: JSON.stringify(body), headers });
const idKey = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;

export const api = {
  authConfig: () => request('/api/auth/config'),
  context: () => {
    const params = new URLSearchParams(location.search);
    const userid = params.get('silentSignin') === '1' ? null : params.get('userid');
    return request('/api/context', { query: { userid } });
  },
  features: () => request('/api/features'),
  dashboard: (query = {}) => request('/api/dashboard', { query }),
  projects: (query = {}) => request('/api/projects', { query }),
  records: (code, query = {}) => {
    const params = typeof query === 'string' ? { type: query } : query;
    return request(`/api/projects/${encodeURIComponent(code)}/records`, { query: params });
  },
  tasks: (code, query = {}) => request(`/api/projects/${encodeURIComponent(code)}/tasks`, { query }),
  spreadLinks: (code) => request(`/api/projects/${encodeURIComponent(code)}/spread-links`),
  createSpreadLink: (code, body) => request(`/api/projects/${encodeURIComponent(code)}/spread-links`, json('POST', body)),
  updateSpreadLink: (id, body) => request(`/api/spread-links/${id}`, json('PUT', body)),
  deleteSpreadLink: (id) => request(`/api/spread-links/${id}`, { method: 'DELETE' }),
  addRecord: (body) => request('/api/records', json('POST', body, { 'Idempotency-Key': idKey() })),
  editRecord: (id, body) => request(`/api/records/${id}`, json('PUT', body)),
  deleteRecord: (id) => request(`/api/records/${id}`, { method: 'DELETE' }),
  uploadImage: (data) => request('/api/images', json('POST', { data })),
  deleteImage: (token) => request(`/api/images/${encodeURIComponent(token)}`, { method: 'DELETE' }),
  reports: (code) => request(`/api/reports?projectCode=${encodeURIComponent(code)}`),
  generateReport: (code) => request('/api/reports/generate', json('POST', { projectCode: code }, { 'Idempotency-Key': idKey() })),

  // 评审标准库：成员检索，管理员维护与批量导入
  standards: (query = {}) => request('/api/standards', { query }),
  standard: (code, version = '') => request(`/api/standards/${encodeURIComponent(code)}`, { query: { version } }),
  createStandard: (body) => request('/api/admin/standards', json('POST', body)),
  updateStandard: (code, body) => request(`/api/admin/standards/${encodeURIComponent(code)}`, json('PUT', body)),
  createStandardVersion: (code, body) => request(`/api/admin/standards/${encodeURIComponent(code)}/versions`, json('POST', body)),
  saveStandardClause: (code, version, clauseNo, body) => request(`/api/admin/standards/${encodeURIComponent(code)}/versions/${encodeURIComponent(version)}/clauses/${encodeURIComponent(clauseNo)}`, json('PUT', body)),
  importStandard: (body) => request('/api/admin/standards/import', json('POST', body)),
  standardsGovernance: () => request('/api/admin/standards/governance'),

  // 结论文档：提交、审核与入库检索
  conclusionDocs: (query = {}) => request('/api/conclusion-docs', { query }),
  conclusionDoc: (id) => request(`/api/conclusion-docs/${id}`),
  createConclusionDoc: (body) => request('/api/conclusion-docs', json('POST', body)),
  conclusionFromReport: (body) => request('/api/conclusion-docs/from-report', json('POST', body)),
  conclusionFromRecord: (body) => request('/api/conclusion-docs/from-record', json('POST', body)),
  updateConclusionDoc: (id, body) => request(`/api/conclusion-docs/${id}`, json('PUT', body)),
  reviewConclusionDoc: (id, body) => request(`/api/conclusion-docs/${id}/review`, json('PUT', body)),
  logout: () => request('/api/logout', { method: 'POST' }),
  mcpConfig: () => request('/api/mcp/config'),
  createMcpToken: () => request('/api/mcp/token', { method: 'POST' }),

  loginWithCasdoor(config) {
    if (!config?.enabled) throw new Error('Casdoor 尚未配置');
    const url = new URL(config.authorizeUrl);
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('redirect_uri', config.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', config.scope || 'openid profile email');
    url.searchParams.set('state', config.state);
    location.assign(url.toString());
  },

  users: () => request('/api/users'),
  syncUsers: () => request('/api/users/sync', { method: 'POST' }),
  createProject: (body) => request('/api/projects', json('POST', body)),
  updateProject: (code, body) => request(`/api/projects/${encodeURIComponent(code)}`, json('PUT', body)),
  grants: (code) => request(`/api/projects/${encodeURIComponent(code)}/grants`),
  updateGrant: (code, body) => request(`/api/projects/${encodeURIComponent(code)}/grants`, json('PUT', body)),

  adminRoles: () => request('/api/admin/roles'),
  updateRolePermissions: (role, capabilities) => request(`/api/admin/roles/${encodeURIComponent(role)}/permissions`, json('PUT', { capabilities })),
  updateUserRoles: (userId, roles) => request(`/api/admin/users/${encodeURIComponent(userId)}/roles`, json('PUT', { roles })),
  adminFeatures: () => request('/api/admin/features'),
  updateFeature: (key, body) => request(`/api/admin/features/${encodeURIComponent(key)}`, json('PUT', body)),
  governanceOverview: () => request('/api/admin/governance/overview'),
  projectBindingSummary: () => request('/api/admin/project-bindings/summary'),
  wecomBotStatus: () => request('/api/admin/wecom-bot/status'),
  wecomBotMappings: () => request('/api/admin/wecom-bot/mappings'),
  updateWecomBotMappings: (mappings) => request('/api/admin/wecom-bot/mappings', json('PUT', { mappings })),
  auditLogs: (query = {}) => request('/api/admin/audit-logs', { query }),
  previewProjectBindings: (body) => request('/api/admin/project-bindings/preview', json('POST', body)),
  applyProjectBindings: (body) => request('/api/admin/project-bindings/apply', json('POST', body)),

  // techexcel 导入与处理规则（管理员）
  importTechExcel: (file, { force = false, dryRun = false } = {}) => request('/api/admin/techexcel/import', {
    method: 'POST',
    query: { fileName: file.name, force: force ? 'true' : '', dryRun: dryRun ? 'true' : '' },
    body: file,
    headers: { 'Content-Type': 'application/octet-stream' }
  }),
  techExcelRuns: () => request('/api/admin/techexcel/runs'),
  techExcelPreprocessRows: (runId, query = {}) => request(`/api/admin/techexcel/runs/${runId}/preprocess`, { query }),
  techExcelRules: () => request('/api/admin/techexcel/rules'),
  updateTechExcelRules: (rules) => request('/api/admin/techexcel/rules', json('PUT', { rules })),
  techExcelAliases: () => request('/api/admin/techexcel/aliases'),
  updateTechExcelAlias: (rawName, userId) => request(`/api/admin/techexcel/aliases/${encodeURIComponent(rawName)}`, json('PUT', { userId })),

  // 维度快照与开放接口令牌
  dimensions: () => request('/api/dimensions'),
  ingestMessages: (query = {}) => request('/api/ingest/messages', { query }),
  confirmIngestMessage: (id, body) => request(`/api/ingest/messages/${id}/confirm`, json('PUT', body)),
  ignoreIngestMessage: (id, body = {}) => request(`/api/ingest/messages/${id}/ignore`, json('PUT', body)),
  openApiTokens: () => request('/api/admin/open-api/tokens'),
  createOpenApiToken: (body) => request('/api/admin/open-api/tokens', json('POST', body)),
  updateOpenApiToken: (id, body) => request(`/api/admin/open-api/tokens/${id}`, json('PUT', body)),
  runDimensionSnapshot: (date = '') => request('/api/admin/dimensions/snapshots/run', json('POST', { date }))
};
