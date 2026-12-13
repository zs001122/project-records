import crypto from 'node:crypto';
import { db, now } from './db.js';
import { bootstrapAdminFromCasdoor, withBusinessRoles } from './permissions.js';

const CASDOOR_SERVER = (process.env.CASDOOR_SERVER_URL || 'https://gvsapi.video-star.com.cn:10899').replace(/\/+$/, '');
const CASDOOR_CLIENT_ID = process.env.CASDOOR_CLIENT_ID || '';
const CASDOOR_CLIENT_SECRET = process.env.CASDOOR_CLIENT_SECRET || '';
const CASDOOR_ORGANIZATION = process.env.CASDOOR_ORGANIZATION || 'corp-users';
const CASDOOR_ADMIN_ROLE = process.env.CASDOOR_ADMIN_ROLE || '';
const CASDOOR_CONFIGURED = !!(CASDOOR_CLIENT_ID && CASDOOR_CLIENT_SECRET && CASDOOR_SERVER);
const configuredSessionSecret = String(process.env.SESSION_SECRET || '').trim();
const isProduction = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
// A public, fixed fallback makes every deployment able to forge session cookies.
// Casdoor's client secret is deployment-specific and is safe as a compatibility
// fallback when Casdoor is enabled. Local mock mode gets an ephemeral secret so
// development remains convenient without shipping a shared default.
const SESSION_SECRET = configuredSessionSecret
  || (CASDOOR_CONFIGURED ? CASDOOR_CLIENT_SECRET : '')
  || (!isProduction ? crypto.randomBytes(32).toString('base64url') : '');
if (!SESSION_SECRET || SESSION_SECRET === 'project-records-dev-secret') {
  throw new Error('必须配置安全的 SESSION_SECRET（生产环境必填）');
}
const SESSION_COOKIE = 'project_records_session';
const STATE_COOKIE = 'project_records_oauth_state';
const SESSION_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const STATE_MAX_AGE = 10 * 60 * 1000;
const OAUTH_SCOPE = 'openid profile email';
const CASDOOR_TIMEOUT_MS = 10 * 1000;
const USERS_CACHE_MS = 60 * 1000;
const USERS_PAGE_SIZE = 200;
const LOCAL_USER_AUTO_CREATE = process.env.LOCAL_USER_AUTO_CREATE !== 'false';
const DEPARTMENT_FILTER = String(process.env.LOCAL_USER_SYNC_DEPARTMENT_FILTER || '')
  .split(/[,|]/).map(value => value.trim()).filter(Boolean);

function departmentAllowed(department) {
  if (!DEPARTMENT_FILTER.length) return true;
  const segments = String(department || '').split(/[;；/]/).map(value => value.trim()).filter(Boolean);
  return segments.some(segment => DEPARTMENT_FILTER.includes(segment));
}

function isPlatformAdmin(localId) {
  if (!localId) return false;
  return !!db.prepare('SELECT 1 FROM user_roles WHERE user_id = ? AND role_key = ? LIMIT 1').get(String(localId), 'sys_admin');
}

function isPlatformAdminBySub(sub) {
  if (!sub) return false;
  const local = db.prepare('SELECT id FROM local_users WHERE casdoor_sub = ?').get(String(sub));
  return isPlatformAdmin(local?.id);
}

export function casdoorEnabled() {
  return !!(CASDOOR_CLIENT_ID && CASDOOR_CLIENT_SECRET && CASDOOR_SERVER);
}

function hmac(value) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(value).digest('base64url');
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers?.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function cookieOptions(req, maxAge) {
  const forwarded = String(req.headers?.['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  return { httpOnly: true, sameSite: 'lax', secure: forwarded === 'https', maxAge, path: '/' };
}

export function casdoorCallbackPath() {
  return process.env.CASDOOR_CALLBACK_PATH || '/api/auth/casdoor/callback';
}

function baseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  const forwardedProto = String(req.headers?.['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers?.['x-forwarded-host'] || req.headers?.host || `localhost:${process.env.PORT || 3001}`;
  return `${forwardedProto}://${host}`;
}

function getRedirectUri(req) {
  if (process.env.CASDOOR_REDIRECT_URI) return process.env.CASDOOR_REDIRECT_URI;
  const path = casdoorCallbackPath();
  return `${baseUrl(req)}${path.startsWith('/') ? path : `/${path}`}`;
}

export function casdoorConfig(req, res) {
  const state = crypto.randomBytes(24).toString('base64url');
  res.cookie(STATE_COOKIE, state, cookieOptions(req, STATE_MAX_AGE));
  return {
    enabled: casdoorEnabled(),
    serverUrl: CASDOOR_SERVER,
    clientId: CASDOOR_CLIENT_ID,
    redirectUri: getRedirectUri(req),
    scope: OAUTH_SCOPE,
    state,
    authorizeUrl: `${CASDOOR_SERVER}/login/oauth/authorize`
  };
}

function assertState(req) {
  const expected = parseCookies(req)[STATE_COOKIE];
  const actual = req.query?.state ?? req.body?.state;
  if (typeof expected !== 'string' || !expected || typeof actual !== 'string' || !actual) {
    throw new Error('OAuth state 缺失');
  }
  const expectedBuffer = Buffer.from(expected, 'utf8');
  const actualBuffer = Buffer.from(actual, 'utf8');
  if (expectedBuffer.length !== actualBuffer.length || !crypto.timingSafeEqual(expectedBuffer, actualBuffer)) {
    throw new Error('OAuth state 校验失败');
  }
}

export function createSessionValue(user, maxAge = SESSION_MAX_AGE) {
  const provider = user.provider || (casdoorEnabled() ? 'casdoor' : 'local');
  const payload = Buffer.from(JSON.stringify({ ...user, provider, exp: Date.now() + maxAge })).toString('base64url');
  return `${payload}.${hmac(payload)}`;
}

function setSession(res, user, req) {
  res.cookie(SESSION_COOKIE, createSessionValue(user), cookieOptions(req, SESSION_MAX_AGE));
}

function clearOAuthState(res) {
  res.clearCookie(STATE_COOKIE, { path: '/' });
}

export function clearSession(res) {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  clearOAuthState(res);
}

function readSession(req) {
  const raw = parseCookies(req)[SESSION_COOKIE];
  if (!raw) return null;
  const [payload, signature] = raw.split('.');
  if (!payload || !signature) return null;
  const expected = hmac(payload);
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.id || data.exp < Date.now()) return null;
    if (casdoorEnabled() && data.provider !== 'casdoor') return null;
    if (!db.prepare('SELECT id FROM local_users WHERE id = ? AND status = ?').get(String(data.id), 'active')) return null;
    const roles = Array.isArray(data.roles) ? data.roles.map(String) : [];
    return { id: String(data.id), name: String(data.name || data.id), roles, provider: data.provider, isAdmin: hasAdminRole(roles) };
  } catch {
    return null;
  }
}

async function postToken(url, params, asForm = false) {
  const init = asForm
    ? { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() }
    : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) };
  const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(CASDOOR_TIMEOUT_MS), ...init });
  return r.json().catch(() => ({}));
}

async function exchangeCode(code, redirectUri) {
  const params = {
    grant_type: 'authorization_code',
    client_id: CASDOOR_CLIENT_ID,
    client_secret: CASDOOR_CLIENT_SECRET,
    code,
    redirect_uri: redirectUri
  };
  const url = `${CASDOOR_SERVER}/api/login/oauth/access_token`;
  let data = await postToken(url, params);
  if (!data.access_token) data = await postToken(url, params, true);
  if (!data.access_token) throw new Error(data.error_description || data.error || 'Casdoor 未返回 access_token');
  return data.access_token;
}

async function fetchCasdoorProfile(accessToken) {
  const r = await fetch(`${CASDOOR_SERVER}/api/userinfo`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(CASDOOR_TIMEOUT_MS)
  });
  if (r.ok) {
    const data = await r.json().catch(() => ({}));
    if (data.sub || data.id || data.name) return data;
  }
  for (const key of ['accessToken', 'access_token']) {
    const acc = await fetch(`${CASDOOR_SERVER}/api/get-account?${key}=${encodeURIComponent(accessToken)}`, {
      signal: AbortSignal.timeout(CASDOOR_TIMEOUT_MS)
    });
    if (!acc.ok) continue;
    const data = await acc.json().catch(() => ({}));
    if (data.sub || data.id || data.name || data.owner) return data;
  }
  throw new Error('无法获取 Casdoor 用户信息');
}

async function getCasdoorJson(url, headers = {}) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(CASDOOR_TIMEOUT_MS) });
  if (!r.ok) throw new Error(`Casdoor 返回 HTTP ${r.status}`);
  return r.json().catch(() => ({}));
}

async function fetchCasdoorRoles(accessToken) {
  try {
    const data = await getCasdoorJson(`${CASDOOR_SERVER}/api/get-account?access_token=${encodeURIComponent(accessToken)}`);
    const roles = data?.data?.roles;
    if (!Array.isArray(roles)) return [];
    return roles
      .map(role => {
        if (typeof role === 'string') return role;
        if (role?.owner && role?.name) return `${role.owner}/${role.name}`;
        return role?.name ? String(role.name) : '';
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function hasAdminRole(roles) {
  const wanted = String(CASDOOR_ADMIN_ROLE).trim().toLowerCase();
  if (!wanted) return false;
  return (roles || []).some(role => {
    const name = String(role).trim().toLowerCase();
    return name === wanted || name.endsWith(`/${wanted}`);
  });
}

async function findOrCreateLocalUser(profile, roles = []) {
  const claim = process.env.CASDOOR_ID_CLAIM || 'sub';
  const sub = profile[claim];
  if (!sub) throw new Error(`Casdoor 用户信息缺少身份声明 ${claim}`);
  let accountName = String(profile.preferred_username || profile.username || profile.name || '').trim();
  let displayName = String(profile.displayName || profile.name || accountName || sub).trim();
  let title = '';
  let department = '';
  try {
    const matched = (await listCasdoorUsers()).find(user => user.id === String(sub));
    if (matched) {
      accountName = matched.accountName || accountName;
      displayName = matched.displayName || displayName;
      title = matched.title || '';
      department = matched.department || '';
    }
  } catch (e) {
    console.warn('[auth] 同步 Casdoor 用户扩展字段失败:', e.message);
  }
  let row = db.prepare('SELECT * FROM local_users WHERE casdoor_sub = ?').get(String(sub));
  const allowed = departmentAllowed(department) || isPlatformAdminBySub(sub) || (row && row.status === 'active' && isPlatformAdmin(row.id));
  if (!allowed) throw new Error('平台未向该用户开通访问权限');
  if (row && row.status !== 'active') {
    db.prepare("UPDATE local_users SET status = 'active', updated_at = ? WHERE id = ?").run(now(), row.id);
    row = db.prepare('SELECT * FROM local_users WHERE id = ?').get(row.id);
  }
  if (!row) {
    if (!LOCAL_USER_AUTO_CREATE) throw new Error('平台本地用户不存在，且未开启自动创建');
    const id = crypto.randomUUID();
    db.prepare(`INSERT INTO local_users (id, casdoor_sub, account_name, display_name, title, department, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run(id, String(sub), accountName, displayName, title, department, now(), now());
    row = db.prepare('SELECT * FROM local_users WHERE id = ?').get(id);
  } else {
    db.prepare('UPDATE local_users SET account_name = ?, display_name = ?, title = ?, department = ?, updated_at = ? WHERE id = ?')
      .run(accountName, displayName, title, department, now(), row.id);
    row = db.prepare('SELECT * FROM local_users WHERE id = ?').get(row.id);
  }
  return {
    id: row.id,
    name: row.display_name,
    accountName: row.account_name,
    casdoorSub: row.casdoor_sub,
    roles,
    provider: 'casdoor',
    isAdmin: hasAdminRole(roles)
  };
}

export function listLocalUsers() {
  return db.prepare(`SELECT id, casdoor_sub AS casdoorSub, account_name AS accountName,
    display_name AS name, display_name AS displayName, title, department, status
    FROM local_users WHERE status = 'active' ORDER BY display_name`).all();
}

let casdoorUsersCache = { expires: 0, users: [] };

// Casdoor 允许应用凭据读取本组织的用户列表；结果短暂缓存，避免每次打开选择框都请求一次。
export async function listCasdoorUsers() {
  if (Date.now() < casdoorUsersCache.expires) return casdoorUsersCache.users;
  const authorization = `Basic ${Buffer.from(`${CASDOOR_CLIENT_ID}:${CASDOOR_CLIENT_SECRET}`).toString('base64')}`;
  const users = [];
  // Casdoor 对超出范围的页码会重复返回最后一页，所以按响应里的总人数（data2）判断何时结束
  let total = null;
  for (let fetched = 0; total === null || fetched < total; fetched += USERS_PAGE_SIZE) {
    const page = fetched / USERS_PAGE_SIZE + 1;
    if (page > 1000) break;
    const query = new URLSearchParams({ owner: CASDOOR_ORGANIZATION, p: String(page), pageSize: String(USERS_PAGE_SIZE) });
    const data = await getCasdoorJson(`${CASDOOR_SERVER}/api/get-users?${query}`, { Authorization: authorization });
    if (data.status !== 'ok') throw new Error(data.msg || 'Casdoor 读取用户列表失败');
    const list = Array.isArray(data.data) ? data.data : [];
    if (Number.isFinite(data.data2)) total = Number(data.data2);
    for (const u of list) {
      if (!u?.name || u.isForbidden) continue;
      users.push({
        id: String(u.id || `${u.owner || CASDOOR_ORGANIZATION}/${u.name}`),
        name: String(u.displayName || u.name),
        accountName: String(u.name || ''),
        displayName: String(u.displayName || ''),
        title: String(u.title || ''),
        department: String(u.affiliation || '')
      });
    }
    if (total === null && list.length < USERS_PAGE_SIZE) break;
  }
  users.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
  casdoorUsersCache = { expires: Date.now() + USERS_CACHE_MS, users };
  return users;
}

export async function syncLocalUsersFromCasdoor({ force = false } = {}) {
  if (!casdoorEnabled()) return 0;
  if (force) casdoorUsersCache.expires = 0;
  const users = (await listCasdoorUsers()).filter(user => departmentAllowed(user.department));
  const allowedIds = new Set();
  for (const user of users) {
    const displayName = user.displayName || user.name;
    const existing = db.prepare('SELECT id FROM local_users WHERE casdoor_sub = ?').get(user.id);
    let localId = existing?.id;
    if (!localId) {
      localId = crypto.randomUUID();
      db.prepare(`INSERT INTO local_users (id, casdoor_sub, account_name, display_name, title, department, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`)
        .run(localId, user.id, user.accountName, displayName, user.title, user.department, now(), now());
    } else {
      db.prepare(`UPDATE local_users SET account_name = ?, display_name = ?, title = ?, department = ?, status = 'active', updated_at = ? WHERE id = ?`)
        .run(user.accountName, displayName, user.title, user.department, now(), localId);
    }
    allowedIds.add(localId);
  }
  for (const local of db.prepare("SELECT id FROM local_users WHERE status = 'active'").all()) {
    if (!allowedIds.has(local.id) && !isPlatformAdmin(local.id)) {
      db.prepare("UPDATE local_users SET status = 'inactive', updated_at = ? WHERE id = ?").run(now(), local.id);
    }
  }
  for (const admin of db.prepare(`SELECT DISTINCT lu.id FROM local_users lu JOIN user_roles ur ON ur.user_id = lu.id
    WHERE ur.role_key = ? AND lu.status <> 'active'`).all('sys_admin')) {
    db.prepare("UPDATE local_users SET status = 'active', updated_at = ? WHERE id = ?").run(now(), admin.id);
  }
  return users.length;
}

// 一次性把历史身份键（Casdoor sub、账号名、中文姓名）迁移为平台本地用户 ID。
export async function ensureLocalUserMigration() {
  if (db.prepare("SELECT value FROM meta WHERE key = 'local_users_migrated_v1'").get()) return;

  let casdoorUsers = [];
  if (casdoorEnabled()) {
    try {
      casdoorUsers = await listCasdoorUsers();
    } catch (e) {
      console.warn('[migration] 读取 Casdoor 用户列表失败，历史账号将按原 ID 建本地用户:', e.message);
    }
  }
  const byId = new Map();
  const byAccount = new Map();
  const byDisplay = new Map();
  for (const user of casdoorUsers) {
    byId.set(user.id, user);
    if (user.accountName) byAccount.set(user.accountName.toLowerCase(), user);
    if (user.displayName) byDisplay.set(user.displayName.toLowerCase(), user);
  }

  const legacy = new Set();
  const addLegacy = value => {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text) legacy.add(text);
  };
  for (const row of db.prepare('SELECT DISTINCT user_id AS v FROM user_roles').all()) addLegacy(row.v);
  for (const row of db.prepare('SELECT DISTINCT user_id AS v FROM project_grants').all()) addLegacy(row.v);
  for (const row of db.prepare('SELECT DISTINCT author_id AS v FROM records').all()) addLegacy(row.v);
  for (const row of db.prepare('SELECT DISTINCT creator_id AS v FROM reports').all()) addLegacy(row.v);
  for (const row of db.prepare('SELECT DISTINCT actor_id AS v FROM audit_logs').all()) addLegacy(row.v);
  for (const row of db.prepare('SELECT DISTINCT uploader_id AS v FROM image_assets').all()) addLegacy(row.v);
  for (const row of db.prepare('SELECT DISTINCT user_id AS v FROM idempotency_keys').all()) addLegacy(row.v);
  for (const row of db.prepare("SELECT DISTINCT target_key AS v FROM feature_flags WHERE scope = 'user'").all()) addLegacy(row.v);
  for (const row of db.prepare('SELECT owners FROM projects').all()) {
    try {
      for (const owner of Object.values(JSON.parse(row.owners || '{}'))) addLegacy(owner?.id);
    } catch { /* ignore malformed legacy JSON */ }
  }

  const localByKey = new Map();
  const mapping = new Map();
  for (const oldId of legacy) {
    const lower = oldId.toLowerCase();
    const found = byId.get(oldId) || byAccount.get(lower) || byDisplay.get(lower);
    const key = found ? `sub:${found.id}` : `legacy:${oldId}`;
    let local = localByKey.get(key);
    if (!local && found) local = db.prepare('SELECT * FROM local_users WHERE casdoor_sub = ?').get(found.id);
    if (!local) {
      const id = crypto.randomUUID();
      const sub = found ? found.id : null;
      const accountName = found ? (found.accountName || '') : oldId;
      const displayName = found ? (found.displayName || found.name || oldId) : oldId;
      db.prepare(`INSERT INTO local_users (id, casdoor_sub, account_name, display_name, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?)`).run(id, sub, accountName, displayName, now(), now());
      local = db.prepare('SELECT * FROM local_users WHERE id = ?').get(id);
    }
    localByKey.set(key, local);
    mapping.set(oldId, local.id);
  }

  const rewrite = (table, column) => {
    for (const [oldId, newId] of mapping) {
      db.prepare(`UPDATE OR IGNORE ${table} SET ${column} = ? WHERE ${column} = ?`).run(newId, oldId);
      db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(oldId);
    }
  };

  db.exec('BEGIN');
  try {
    for (const [table, column] of [
      ['user_roles', 'user_id'], ['user_roles', 'granted_by'],
      ['project_grants', 'user_id'], ['project_grants', 'granted_by'],
      ['records', 'author_id'], ['reports', 'creator_id'],
      ['audit_logs', 'actor_id'], ['image_assets', 'uploader_id'],
      ['idempotency_keys', 'user_id'], ['feature_flags', 'updated_by'], ['feature_flags', 'target_key']
    ]) rewrite(table, column);
    for (const project of db.prepare('SELECT code, owners FROM projects').all()) {
      const owners = JSON.parse(project.owners || '{}');
      for (const owner of Object.values(owners)) {
        if (owner && mapping.has(owner.id)) {
          owner.id = mapping.get(owner.id);
          const local = db.prepare('SELECT display_name FROM local_users WHERE id = ?').get(owner.id);
          if (local) owner.name = local.display_name;
        }
      }
      db.prepare('UPDATE projects SET owners = ? WHERE code = ?').run(JSON.stringify(owners), project.code);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
    .run('local_users_migrated_v1', JSON.stringify(Object.fromEntries(mapping)));
}

// 企微 H5：优先走 OAuth code 换 userid；未配置企业凭据时按 userid 参数 Mock 登录。
// Casdoor 接入后：code 走 Casdoor 授权码流程，登录态写入 HttpOnly Cookie。
let tokenCache = { token: '', expires: 0 };

async function wecomToken() {
  if (tokenCache.token && Date.now() < tokenCache.expires) return tokenCache.token;
  const url = `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(process.env.WECOM_CORP_ID)}&corpsecret=${encodeURIComponent(process.env.WECOM_CORP_SECRET)}`;
  const r = await fetch(url);
  const data = await r.json();
  if (data.errcode !== 0) throw new Error(`企微获取token失败: ${data.errcode} ${data.errmsg}`);
  tokenCache = { token: data.access_token, expires: Date.now() + (data.expires_in - 120) * 1000 };
  return tokenCache.token;
}

async function wecomUser(code) {
  const token = await wecomToken();
  const url = `https://qyapi.weixin.qq.com/cgi-bin/auth/getuserinfo?access_token=${token}&code=${encodeURIComponent(code)}`;
  const r = await fetch(url);
  const data = await r.json();
  if (data.userid && data.errcode === 0) return { id: String(data.userid), name: String(data.userid) };
  return null;
}

async function resolveMockUser(userid) {
  const raw = String(userid || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const matched = listLocalUsers().find(user => user.id === raw)
    || listLocalUsers().find(user => String(user.accountName || '').toLowerCase() === lower);
  if (matched) return { id: matched.id, name: matched.name, roles: [], provider: 'mock' };
  return null;
}

function finalizeUser(user) {
  if (!user) return null;
  bootstrapAdminFromCasdoor(user, hasAdminRole(user.roles));
  return withBusinessRoles(user);
}

export async function resolveUser(req, res) {
  // OAuth code 只在专用回调路径生效，业务请求体里的 code 不再触发登录逻辑。
  const isCallback = req.path === casdoorCallbackPath();
  const code = isCallback ? req.query?.code : undefined;
  if (code && casdoorEnabled()) {
    try {
      assertState(req);
      const accessToken = await exchangeCode(code, getRedirectUri(req));
      const profile = await fetchCasdoorProfile(accessToken);
      const user = await findOrCreateLocalUser(profile, await fetchCasdoorRoles(accessToken));
      setSession(res, user, req);
      clearOAuthState(res);
      return finalizeUser(user);
    } catch (e) {
      console.error('[auth] Casdoor 登录失败:', e.message);
      clearOAuthState(res);
      return null;
    }
  }

  const allowMock = !casdoorEnabled() && process.env.ALLOW_MOCK_LOGIN !== 'false';
  const mockUserid = req.query?.userid || req.headers['x-userid'];
  if (allowMock && mockUserid) {
    const user = await resolveMockUser(mockUserid);
    if (user) {
      setSession(res, user, req);
      return finalizeUser(user);
    }
  }

  const session = readSession(req);
  if (session) return finalizeUser(session);

  if (code && process.env.WECOM_CORP_ID && process.env.WECOM_CORP_SECRET) {
    try {
      const user = await wecomUser(code);
      if (user) return finalizeUser(user);
    } catch (e) { console.error('[auth] OAuth失败，回退:', e.message); }
  }
  return null;
}
