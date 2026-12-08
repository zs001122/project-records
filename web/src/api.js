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
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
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
  dashboard: () => request('/api/dashboard'),
  records: (code, type = 'product_feature') => request(`/api/projects/${encodeURIComponent(code)}/records`, { query: { type } }),
  addRecord: (body) => request('/api/records', json('POST', body, { 'Idempotency-Key': idKey() })),
  editRecord: (id, body) => request(`/api/records/${id}`, json('PUT', body)),
  deleteRecord: (id) => request(`/api/records/${id}`, { method: 'DELETE' }),
  uploadImage: (data) => request('/api/images', json('POST', { data })),
  deleteImage: (token) => request(`/api/images/${encodeURIComponent(token)}`, { method: 'DELETE' }),
  reports: (code) => request(`/api/reports?projectCode=${encodeURIComponent(code)}`),
  generateReport: (code) => request('/api/reports/generate', json('POST', { projectCode: code }, { 'Idempotency-Key': idKey() })),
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
  updateFeature: (key, body) => request(`/api/admin/features/${encodeURIComponent(key)}`, json('PUT', body))
};
