import crypto from 'node:crypto';
import { db, getProjects, getProject, now } from './db.js';
import { projectPermissions } from './permissions.js';
import { DIMENSIONS, latestSnapshotDate } from './dimensions.js';
import { runDailyDimensionSnapshots } from './jobs.js';
import { standardView } from './standards.js';

const buckets = new Map();
const parse = value => { try { return JSON.parse(value || '[]'); } catch { return []; } };
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
const tokenScopes = token => parse(token.project_scopes).filter(scope => scope !== '*');
const allowAll = token => parse(token.project_scopes).includes('*');
const allows = (token, code) => allowAll(token) || tokenScopes(token).includes(code);

function tokenView(row) {
  return {
    id: row.id, name: row.name, tokenHint: row.token_hint,
    projectScopes: parse(row.project_scopes).filter(scope => scope !== '*'), allProjects: parse(row.project_scopes).includes('*'),
    status: row.status, rateLimitPerMin: row.rate_limit_per_min,
    createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at, expiresAt: row.expires_at
  };
}
function fail(res, status, message, code = '') {
  return res.status(status).json({ error: message, ...(code ? { code } : {}) });
}
function authenticate(req, res) {
  const match = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''));
  if (!match) { fail(res, 401, '缺少 Bearer 令牌', 'OPEN_API_UNAUTHORIZED'); return null; }
  const token = db.prepare('SELECT * FROM open_api_tokens WHERE token_hash = ?').get(hash(match[1].trim()));
  if (!token) { fail(res, 401, '令牌无效', 'OPEN_API_UNAUTHORIZED'); return null; }
  if (token.status !== 'active' || (token.expires_at && token.expires_at <= now())) {
    fail(res, 403, '令牌已停用或过期', 'OPEN_API_TOKEN_INACTIVE'); return null;
  }
  const window = Math.floor(Date.now() / 60000);
  const key = `${token.id}:${window}`;
  const count = (buckets.get(key) || 0) + 1;
  buckets.set(key, count);
  if (buckets.size > 10000) for (const [item] of buckets) if (!item.endsWith(`:${window}`)) buckets.delete(item);
  const remaining = Math.max(0, token.rate_limit_per_min - count);
  res.setHeader('X-RateLimit-Limit', token.rate_limit_per_min);
  res.setHeader('X-RateLimit-Remaining', remaining);
  res.setHeader('X-RateLimit-Reset', (window + 1) * 60);
  db.prepare('UPDATE open_api_tokens SET last_used_at = ? WHERE id = ?').run(now(), token.id);
  res.on('finish', () => {
    try {
      req.writeAudit(`open_api:${token.id}`, 'open_api.request', 'open_api_token', token.id, {
        method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode,
        projectCode: req.query.projectCode || '', rateLimited: res.statusCode === 429
      });
    } catch (error) { console.error('[open-api] 审计写入失败:', error.message); }
  });
  if (count > token.rate_limit_per_min) {
    res.setHeader('Retry-After', 60 - Math.floor(Date.now() / 1000) % 60);
    fail(res, 429, '请求超过令牌限流，请稍后重试', 'OPEN_API_RATE_LIMITED'); return null;
  }
  return token;
}
function checkProject(token, code, res) {
  if (!code) return true;
  if (!getProject(code)) { fail(res, 404, '项目不存在', 'PROJECT_NOT_FOUND'); return false; }
  if (!allows(token, code)) { fail(res, 403, '令牌不包含该项目范围', 'PROJECT_SCOPE_DENIED'); return false; }
  return true;
}
function pageParams(req) {
  return {
    page: Math.max(1, Number(req.query.page) || 1),
    pageSize: Math.min(100, Math.max(1, Number(req.query.pageSize) || 50))
  };
}
function paged(rows, req, mapper) {
  const { page, pageSize } = pageParams(req);
  const start = (page - 1) * pageSize;
  return { items: rows.slice(start, start + pageSize).map(mapper), total: rows.length, page, pageSize };
}
function dimensionKind(dimension) {
  if (dimension.taskId) return 'task';
  if (dimension.section) return 'section';
  if (dimension.recordType) return 'type';
  if (dimension.tag) return 'tag';
  if (dimension.date) return 'time';
  if (dimension.assigneeId || dimension.sourceName) return 'assignee';
  return 'project';
}
function publicDimension(dimension) {
  if (!dimension.sourceName) return dimension;
  // 未映射到平台用户的源姓名也按个人信息脱敏，只保留稳定匿名键用于维度对齐。
  const { sourceName, ...rest } = dimension;
  return { ...rest, sourceKey: hash(`techexcel:${sourceName}`).slice(0, 16) };
}

export function registerOpenApiRoutes(app, { withUser, withAdmin, withProject, fail: appFail, writeAudit }) {
  app.use('/api/open/v1', (req, res, next) => { req.writeAudit = writeAudit; next(); });
  // 开放接口令牌可突破单项目角色读取数据，因此管理权限严格限定 sys_admin。
  const withOpenApiAdmin = async (req, res) => {
    const user = await withAdmin(req, res);
    if (user && !user.isAdmin) { appFail(res, 403, '仅系统管理员可管理开放接口'); return null; }
    return user;
  };

  app.get('/api/dimensions', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    res.json({ dimensions: DIMENSIONS, latestSnapshotDate: latestSnapshotDate() });
  });
  // 登录用户读取维度快照：全局聚合仅 sys_admin 可见，普通成员只读其项目级数据（供 MCP 使用）。
  app.get('/api/dimensions/snapshots', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    const projectCode = String(req.query.projectCode || '').trim();
    if (projectCode) { const ctx = withProject(user, projectCode, res); if (!ctx) return; }
    const allowedCodes = user.isAdmin ? null : new Set(getProjects().filter(project => projectPermissions(user, project).canAccess).map(project => project.code));
    const date = String(req.query.date || latestSnapshotDate() || '');
    const kind = String(req.query.dimension || '');
    let rows = db.prepare('SELECT * FROM dimension_snapshots WHERE snapshot_date = ? ORDER BY dimension, metric').all(date)
      .map(row => ({ ...row, parsed: parse(row.dimension) }));
    rows = rows.filter(row => {
      if (projectCode) return row.parsed.projectCode === projectCode;
      return user.isAdmin || (row.parsed.projectCode && allowedCodes.has(row.parsed.projectCode));
    });
    if (kind) rows = rows.filter(row => dimensionKind(row.parsed) === kind);
    res.json({ date, items: rows.map(row => ({ dimension: publicDimension(row.parsed), dimensionType: dimensionKind(row.parsed), metric: row.metric, value: row.value })), total: rows.length });
  });

  app.get('/api/admin/open-api/tokens', async (req, res) => {
    const user = await withOpenApiAdmin(req, res); if (!user) return;
    const tokens = db.prepare('SELECT * FROM open_api_tokens ORDER BY created_at DESC').all().map(tokenView);
    res.json({ tokens, projects: getProjects().map(project => ({ code: project.code, name: project.name })), latestSnapshotDate: latestSnapshotDate() });
  });
  app.post('/api/admin/open-api/tokens', async (req, res) => {
    const user = await withOpenApiAdmin(req, res); if (!user) return;
    try {
      const name = String(req.body?.name || '').trim();
      if (!name || name.length > 100) throw new Error('令牌名称不能为空，且不超过 100 字');
      const scopes = req.body?.projectScopes === undefined ? [] : req.body.projectScopes;
      if (!Array.isArray(scopes)) throw new Error('项目范围格式不正确');
      const cleanScopes = [...new Set(scopes.map(value => String(value).trim()).filter(Boolean))];
      const allProjects = req.body?.allProjects === true;
      if (!allProjects && !cleanScopes.length) throw new Error('请选择至少一个项目，或明确勾选全部项目');
      for (const code of cleanScopes) if (!getProject(code)) throw new Error(`项目不存在：${code}`);
      const storedScopes = allProjects ? ['*'] : cleanScopes;
      const rate = Number(req.body?.rateLimitPerMin || 60);
      if (!Number.isInteger(rate) || rate < 1 || rate > 1000) throw new Error('限流为 1～1000 次/分钟');
      const expiresAt = String(req.body?.expiresAt || '').trim() || null;
      if (expiresAt && Number.isNaN(Date.parse(expiresAt))) throw new Error('过期时间格式不正确');
      const raw = `gvs_open_${crypto.randomBytes(24).toString('base64url')}`;
      const t = now();
      const info = db.prepare(`INSERT INTO open_api_tokens(name, token_hash, token_hint, project_scopes, status,
        rate_limit_per_min, created_by, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`)
        .run(name, hash(raw), `${raw.slice(0, 15)}…${raw.slice(-4)}`, JSON.stringify(storedScopes), rate, user.id, t, t, expiresAt);
      writeAudit(user.id, 'open_api.token.create', 'open_api_token', info.lastInsertRowid, { name, allProjects, projectScopes: cleanScopes, rate });
      res.status(201).json({ token: raw, ...tokenView(db.prepare('SELECT * FROM open_api_tokens WHERE id = ?').get(info.lastInsertRowid)) });
    } catch (e) { appFail(res, 400, e.message); }
  });
  app.put('/api/admin/open-api/tokens/:id', async (req, res) => {
    const user = await withOpenApiAdmin(req, res); if (!user) return;
    const old = db.prepare('SELECT * FROM open_api_tokens WHERE id = ?').get(Number(req.params.id));
    if (!old) return appFail(res, 404, '令牌不存在');
    const status = String(req.body?.status || '');
    if (!['active', 'disabled'].includes(status)) return appFail(res, 400, '状态只能为 active 或 disabled');
    db.prepare('UPDATE open_api_tokens SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), old.id);
    writeAudit(user.id, 'open_api.token.update', 'open_api_token', old.id, { status });
    res.json(tokenView(db.prepare('SELECT * FROM open_api_tokens WHERE id = ?').get(old.id)));
  });
  app.post('/api/admin/dimensions/snapshots/run', async (req, res) => {
    const user = await withOpenApiAdmin(req, res); if (!user) return;
    try {
      const result = await runDailyDimensionSnapshots({ force: true, date: String(req.body?.date || '').trim() || undefined });
      writeAudit(user.id, 'dimension.snapshot.run', 'dimension_snapshot', result.date, { count: result.count });
      res.json(result);
    } catch (e) { appFail(res, 400, e.message); }
  });

  app.get('/api/open/v1/meta', (req, res) => {
    const token = authenticate(req, res); if (!token) return;
    res.json({ name: token.name, projectScopes: tokenScopes(token), allProjects: allowAll(token), rateLimitPerMin: token.rate_limit_per_min, latestSnapshotDate: latestSnapshotDate() });
  });
  app.get('/api/open/v1/projects', (req, res) => {
    const token = authenticate(req, res); if (!token) return;
    const q = String(req.query.q || '').trim().toLowerCase();
    let rows = getProjects().filter(project => allows(token, project.code));
    if (q) rows = rows.filter(project => `${project.code} ${project.name} ${project.techexcel_name || ''}`.toLowerCase().includes(q));
    res.json(paged(rows, req, project => ({ code: project.code, name: project.name, techexcelName: project.techexcel_name || '', businessUnit: project.business_unit || '', archived: !!project.archived })));
  });
  app.get('/api/open/v1/records', (req, res) => {
    const token = authenticate(req, res); if (!token) return;
    const projectCode = String(req.query.projectCode || '').trim();
    if (!checkProject(token, projectCode, res)) return;
    let rows = db.prepare('SELECT * FROM records ORDER BY created_at DESC').all().filter(row => allows(token, row.project_code));
    if (projectCode) rows = rows.filter(row => row.project_code === projectCode);
    const type = String(req.query.type || ''), section = String(req.query.section || ''), tag = String(req.query.tag || '');
    const taskId = String(req.query.taskId || ''), from = String(req.query.from || ''), to = String(req.query.to || '');
    const q = String(req.query.q || '').toLowerCase();
    if (type && type !== 'all') rows = rows.filter(row => row.type === type);
    if (section) rows = rows.filter(row => row.section === section);
    if (tag) rows = rows.filter(row => parse(row.tags).includes(tag));
    if (taskId) rows = rows.filter(row => String(row.task_id || '') === taskId);
    if (from) rows = rows.filter(row => row.created_at.slice(0, 10) >= from);
    if (to) rows = rows.filter(row => row.created_at.slice(0, 10) <= to);
    if (q) rows = rows.filter(row => row.content.toLowerCase().includes(q));
    res.json(paged(rows, req, row => ({
      id: row.id, projectCode: row.project_code, section: row.section, type: row.type,
      content: row.content, images: parse(row.images), tags: parse(row.tags), standardRefs: parse(row.standard_refs),
      taskId: row.task_id ? String(row.task_id) : null, source: row.source, createdAt: row.created_at, updatedAt: row.updated_at
      // 默认脱敏：不返回 author_id / author_name。
    })));
  });
  app.get('/api/open/v1/tasks', (req, res) => {
    const token = authenticate(req, res); if (!token) return;
    const projectCode = String(req.query.projectCode || '').trim();
    if (!checkProject(token, projectCode, res)) return;
    let rows = db.prepare('SELECT * FROM tasks ORDER BY project_code, techexcel_bug_id').all().filter(row => allows(token, row.project_code));
    if (projectCode) rows = rows.filter(row => row.project_code === projectCode);
    const status = String(req.query.status || ''), assignee = String(req.query.assignee || ''), q = String(req.query.q || '').toLowerCase();
    if (status) rows = rows.filter(row => row.status === status);
    if (assignee) rows = rows.filter(row => parse(row.assignee_ids).includes(assignee));
    if (q) rows = rows.filter(row => `${row.title} ${row.techexcel_bug_id}`.toLowerCase().includes(q));
    res.json(paged(rows, req, row => ({
      projectCode: row.project_code, taskId: row.techexcel_bug_id, title: row.title, category: row.category,
      status: row.status, priority: row.priority, milestone: row.milestone, businessUnit: row.business_unit,
      assigneeIds: parse(row.assignee_ids), planStart: row.plan_start, planEnd: row.plan_end, actualEnd: row.actual_end,
      estHours: row.est_hours, spentHours: row.spent_hours, sourceUpdatedAt: row.source_updated_at, syncedAt: row.synced_at
      // 源负责人姓名默认不返回，平台用户 ID 可用于维度对齐。
    })));
  });
  app.get('/api/open/v1/dimensions', (req, res) => {
    const token = authenticate(req, res); if (!token) return;
    const projectCode = String(req.query.projectCode || '').trim();
    if (!checkProject(token, projectCode, res)) return;
    const date = String(req.query.date || latestSnapshotDate() || '');
    const kind = String(req.query.dimension || '');
    let rows = db.prepare('SELECT * FROM dimension_snapshots WHERE snapshot_date = ? ORDER BY dimension, metric').all(date);
    rows = rows.map(row => ({ ...row, parsed: parse(row.dimension) })).filter(row => {
      if (projectCode) return row.parsed.projectCode === projectCode;
      return allowAll(token) || (row.parsed.projectCode && allows(token, row.parsed.projectCode));
    });
    if (kind) rows = rows.filter(row => dimensionKind(row.parsed) === kind);
    res.json({ date, items: rows.map(row => ({ dimension: publicDimension(row.parsed), dimensionType: dimensionKind(row.parsed), metric: row.metric, value: row.value })), total: rows.length });
  });
  app.get('/api/open/v1/standards', (req, res) => {
    const token = authenticate(req, res); if (!token) return;
    const code = String(req.query.code || '').trim().toUpperCase();
    const version = String(req.query.version || '');
    const includeClauses = String(req.query.includeClauses || '') === '1' || !!code;
    let rows = db.prepare("SELECT * FROM standards WHERE status = 'active' ORDER BY code").all();
    if (code) rows = rows.filter(row => row.code === code);
    res.json({ items: rows.map(row => standardView(row, { withClauses: includeClauses, withVersions: includeClauses, version })), total: rows.length });
  });
  app.get('/api/open/v1/conclusion-docs', (req, res) => {
    const token = authenticate(req, res); if (!token) return;
    const projectCode = String(req.query.projectCode || '').trim();
    if (!checkProject(token, projectCode, res)) return;
    let rows = db.prepare("SELECT * FROM conclusion_docs WHERE status = 'archived' ORDER BY reviewed_at DESC").all()
      .filter(row => allows(token, row.project_code));
    if (projectCode) rows = rows.filter(row => row.project_code === projectCode);
    const docType = String(req.query.docType || ''), tag = String(req.query.tag || ''), q = String(req.query.q || '').toLowerCase();
    if (docType) rows = rows.filter(row => row.doc_type === docType);
    if (tag) rows = rows.filter(row => parse(row.tags).includes(tag));
    if (q) rows = rows.filter(row => `${row.title} ${row.content}`.toLowerCase().includes(q));
    res.json(paged(rows, req, row => ({
      id: row.id, docType: row.doc_type, title: row.title, content: row.content,
      sourceType: row.source_type, sourceId: row.source_id, projectCode: row.project_code,
      section: row.section, tags: parse(row.tags), standardRefs: parse(row.standard_refs),
      reviewedAt: row.reviewed_at, createdAt: row.created_at
      // 提交人、审核人姓名与 ID 默认不返回。
    })));
  });
}
