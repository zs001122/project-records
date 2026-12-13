import { db, getProject, now, SECTION_KEYS } from './db.js';
import { projectPermissions } from './permissions.js';

const DOC_TYPES = ['risk_report', 'review_summary', 'project_retro', 'custom'];
const STATUSES = ['pending_review', 'archived', 'rejected'];

function parseJson(value) { try { return JSON.parse(value || '[]'); } catch { return []; } }
function canReview(user, projectCode) {
  const project = getProject(projectCode);
  if (!project) return false;
  if (user.isAdmin) return true;
  const permissions = projectPermissions(user, project);
  // 审核是项目治理动作，不能因为被授予时间轴追加能力就自动获得。
  // 只有当前项目的项目经理/产品经理角色可以审核结论文档。
  return permissions.canAccess && permissions.businessRoles.some(role => ['manager', 'product'].includes(role));
}
function canAccessProject(user, projectCode) {
  const project = getProject(projectCode);
  return !!project && projectPermissions(user, project).canAccess;
}
function normalizeTags(tags) {
  if (!Array.isArray(tags)) throw new Error('标签格式不正确');
  const clean = [...new Set(tags.map(value => String(value).trim()).filter(Boolean))];
  if (clean.length > 10 || clean.some(value => value.length > 20)) throw new Error('最多 10 个标签，单个不超过 20 字');
  return clean;
}
function validatePayload(body) {
  const docType = String(body?.docType || 'custom');
  if (!DOC_TYPES.includes(docType)) throw new Error('未知结论文档类型');
  const title = String(body?.title || '').trim();
  const content = String(body?.content || '').trim();
  if (!title || title.length > 200) throw new Error('标题不能为空，且不超过 200 字');
  if (!content || content.length > 50000) throw new Error('内容不能为空，且不超过 50000 字');
  const section = String(body?.section || '').trim();
  if (section && !SECTION_KEYS.includes(section)) throw new Error('未知板块');
  return { docType, title, content, section, tags: normalizeTags(body?.tags || []) };
}
function docView(row, user) {
  const project = getProject(row.project_code);
  return {
    ...row,
    tags: parseJson(row.tags),
    standard_refs: parseJson(row.standard_refs),
    project_name: project?.name || row.project_code,
    canReview: row.status === 'pending_review' && canReview(user, row.project_code),
    canEdit: ['pending_review', 'rejected'].includes(row.status) && row.author_id === user.id
  };
}
function visible(row, user) {
  // 已入库文档也必须遵守项目访问边界，避免跨项目泄露结论内容。
  if (!canAccessProject(user, row.project_code)) return false;
  return row.status === 'archived'
    || (row.author_id === user.id && canAccessProject(user, row.project_code))
    || canReview(user, row.project_code);
}
function insertDoc(user, valid, source, standardRefs = []) {
  if (source.type !== 'manual' && source.id) {
    const existing = db.prepare('SELECT id FROM conclusion_docs WHERE source_type = ? AND source_id = ? AND author_id = ?')
      .get(source.type, String(source.id), user.id);
    if (existing) return existing.id;
  }
  const t = now();
  const info = db.prepare(`INSERT INTO conclusion_docs
    (doc_type, title, content, source_type, source_id, project_code, section, tags, standard_refs,
      author_id, author_name, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?, ?)`)
    .run(valid.docType, valid.title, valid.content, source.type, String(source.id || ''), source.projectCode,
      valid.section, JSON.stringify(valid.tags), JSON.stringify(standardRefs), user.id, user.name, t, t);
  return Number(info.lastInsertRowid);
}

export function registerConclusionRoutes(app, { withUser, withProject, fail, writeAudit, featureEnabled }) {
  app.get('/api/conclusion-docs', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    const scope = String(req.query.scope || 'archived');
    if (!['archived', 'mine', 'review'].includes(scope)) return fail(res, 400, '未知文档范围');
    const q = String(req.query.q || '').trim().toLowerCase();
    const docType = String(req.query.docType || '').trim();
    const projectCode = String(req.query.projectCode || '').trim();
    const tag = String(req.query.tag || '').trim();
    const status = String(req.query.status || '').trim();
    if (status && !STATUSES.includes(status)) return fail(res, 400, '未知文档状态');
    let rows = db.prepare('SELECT * FROM conclusion_docs ORDER BY created_at DESC').all();
    if (scope === 'archived') rows = rows.filter(row => row.status === 'archived' && canAccessProject(user, row.project_code));
    else if (scope === 'mine') rows = rows.filter(row => row.author_id === user.id && visible(row, user));
    else rows = rows.filter(row => row.status === 'pending_review' && canReview(user, row.project_code));
    if (status) rows = rows.filter(row => row.status === status);
    if (docType) rows = rows.filter(row => row.doc_type === docType);
    if (projectCode) rows = rows.filter(row => row.project_code === projectCode);
    if (tag) rows = rows.filter(row => parseJson(row.tags).includes(tag));
    if (q) rows = rows.filter(row => `${row.title} ${row.content} ${row.author_name} ${row.project_code}`.toLowerCase().includes(q));
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const start = (page - 1) * pageSize;
    res.json({
      docs: rows.slice(start, start + pageSize).map(row => docView(row, user)),
      total: rows.length, page, pageSize,
      reviewCount: db.prepare("SELECT project_code FROM conclusion_docs WHERE status = 'pending_review'").all()
        .filter(row => canReview(user, row.project_code)).length
    });
  });

  app.get('/api/conclusion-docs/:id', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    const row = db.prepare('SELECT * FROM conclusion_docs WHERE id = ?').get(Number(req.params.id));
    if (!row) return fail(res, 404, '结论文档不存在');
    if (!visible(row, user)) return fail(res, 403, '无权查看该结论文档');
    res.json(docView(row, user));
  });

  app.post('/api/conclusion-docs', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    const projectCode = String(req.body?.projectCode || '').trim();
    const ctx = withProject(user, projectCode, res); if (!ctx) return;
    try {
      const valid = validatePayload(req.body);
      const id = insertDoc(user, valid, { type: 'manual', id: '', projectCode });
      writeAudit(user.id, 'conclusion.create', 'conclusion_doc', id, { projectCode, docType: valid.docType, sourceType: 'manual' });
      res.status(201).json(docView(db.prepare('SELECT * FROM conclusion_docs WHERE id = ?').get(id), user));
    } catch (e) { fail(res, 400, e.message); }
  });

  app.post('/api/conclusion-docs/from-report', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(Number(req.body?.reportId));
    if (!report) return fail(res, 404, '来源报告不存在');
    const ctx = withProject(user, report.project_code, res); if (!ctx) return;
    if (!ctx.perm.canViewReports || !featureEnabled(user, ctx.project, 'report.view')) return fail(res, 403, '无报告查看权限');
    try {
      const valid = validatePayload({
        docType: 'risk_report',
        title: req.body?.title || `${ctx.project.name} · 风险分析结论`,
        content: req.body?.content || report.content,
        section: req.body?.section || 'manager', tags: req.body?.tags || ['风险分析']
      });
      const id = insertDoc(user, valid, { type: 'report', id: report.id, projectCode: report.project_code });
      writeAudit(user.id, 'conclusion.create', 'conclusion_doc', id, { projectCode: report.project_code, sourceType: 'report', sourceId: report.id });
      res.status(201).json(docView(db.prepare('SELECT * FROM conclusion_docs WHERE id = ?').get(id), user));
    } catch (e) { fail(res, 400, e.message); }
  });

  app.post('/api/conclusion-docs/from-record', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    const record = db.prepare('SELECT * FROM records WHERE id = ?').get(Number(req.body?.recordId));
    if (!record) return fail(res, 404, '来源记录不存在');
    if (record.type !== 'review_note') return fail(res, 400, '只有评审结论记录可生成评审结论文档');
    const ctx = withProject(user, record.project_code, res); if (!ctx) return;
    const canAll = ctx.perm.canViewAll && featureEnabled(user, ctx.project, 'timeline.review_note.read.all');
    const canMine = record.author_id === user.id && ctx.perm.writable.length > 0 && featureEnabled(user, ctx.project, 'record.review_note.read.mine');
    if (!canAll && !canMine) return fail(res, 403, '无权读取该评审结论');
    try {
      const valid = validatePayload({
        docType: 'review_summary', title: req.body?.title || `${ctx.project.name} · 评审结论`,
        content: req.body?.content || record.content, section: record.section,
        tags: req.body?.tags || parseJson(record.tags)
      });
      const id = insertDoc(user, valid, { type: 'record', id: record.id, projectCode: record.project_code }, parseJson(record.standard_refs));
      writeAudit(user.id, 'conclusion.create', 'conclusion_doc', id, { projectCode: record.project_code, sourceType: 'record', sourceId: record.id });
      res.status(201).json(docView(db.prepare('SELECT * FROM conclusion_docs WHERE id = ?').get(id), user));
    } catch (e) { fail(res, 400, e.message); }
  });

  app.put('/api/conclusion-docs/:id', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    const old = db.prepare('SELECT * FROM conclusion_docs WHERE id = ?').get(Number(req.params.id));
    if (!old) return fail(res, 404, '结论文档不存在');
    if (old.author_id !== user.id) return fail(res, 403, '只能编辑自己提交的结论文档');
    const ctx = withProject(user, old.project_code, res); if (!ctx) return;
    if (!['pending_review', 'rejected'].includes(old.status)) return fail(res, 409, '已入库文档不能再编辑');
    try {
      const valid = validatePayload({ ...old, ...req.body, docType: req.body?.docType || old.doc_type, tags: req.body?.tags || parseJson(old.tags) });
      const t = now();
      db.prepare(`UPDATE conclusion_docs SET doc_type = ?, title = ?, content = ?, section = ?, tags = ?,
        status = 'pending_review', reviewer_id = NULL, reviewer_name = '', review_note = '', reviewed_at = NULL, updated_at = ? WHERE id = ?`)
        .run(valid.docType, valid.title, valid.content, valid.section, JSON.stringify(valid.tags), t, old.id);
      writeAudit(user.id, 'conclusion.update', 'conclusion_doc', old.id, { projectCode: old.project_code });
      res.json(docView(db.prepare('SELECT * FROM conclusion_docs WHERE id = ?').get(old.id), user));
    } catch (e) { fail(res, 400, e.message); }
  });

  app.put('/api/conclusion-docs/:id/review', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    const old = db.prepare('SELECT * FROM conclusion_docs WHERE id = ?').get(Number(req.params.id));
    if (!old) return fail(res, 404, '结论文档不存在');
    if (!canReview(user, old.project_code)) return fail(res, 403, '无结论文档审核权限');
    if (old.status !== 'pending_review') return fail(res, 409, '该文档已审核，不能重复审核');
    const decision = String(req.body?.decision || '');
    if (!['approve', 'reject'].includes(decision)) return fail(res, 400, '审核决定必须为 approve 或 reject');
    const note = String(req.body?.note || '').trim();
    if (decision === 'reject' && !note) return fail(res, 400, '驳回时必须填写审核意见');
    if (note.length > 1000) return fail(res, 400, '审核意见不超过 1000 字');
    const status = decision === 'approve' ? 'archived' : 'rejected';
    const t = now();
    db.prepare('UPDATE conclusion_docs SET status = ?, reviewer_id = ?, reviewer_name = ?, review_note = ?, reviewed_at = ?, updated_at = ? WHERE id = ?')
      .run(status, user.id, user.name, note, t, t, old.id);
    writeAudit(user.id, decision === 'approve' ? 'conclusion.approve' : 'conclusion.reject', 'conclusion_doc', old.id,
      { projectCode: old.project_code, note, previousStatus: old.status });
    res.json(docView(db.prepare('SELECT * FROM conclusion_docs WHERE id = ?').get(old.id), user));
  });
}
