import XLSX from 'xlsx';
import { db, now } from './db.js';

const CODE_RE = /^[A-Za-z0-9._-]{1,64}$/;
const CLAUSE_RE = /^[^\s@:]{1,40}$/;
const VERSION_RE = /^[^\s@:]{1,32}$/;

const text = (value, max, label, required = true) => {
  const result = String(value ?? '').trim();
  if (required && !result) throw new Error(`${label}不能为空`);
  if (result.length > max) throw new Error(`${label}不能超过 ${max} 字`);
  return result;
};

function normalizeCode(value) {
  const code = text(value, 64, '标准编码').toUpperCase();
  if (!CODE_RE.test(code)) throw new Error('标准编码只能包含字母、数字、点、下划线和短横线');
  return code;
}
function normalizeVersion(value) {
  const version = text(value, 32, '版本号');
  if (!VERSION_RE.test(version)) throw new Error('版本号不能包含空格、@ 或冒号');
  return version;
}
function normalizeClauseNo(value) {
  const clauseNo = text(value, 40, '条款编号');
  if (!CLAUSE_RE.test(clauseNo)) throw new Error('条款编号不能包含空格、@ 或冒号');
  return clauseNo;
}

export function normalizeClauses(clauses) {
  if (!Array.isArray(clauses) || !clauses.length) throw new Error('至少需要一条标准条款');
  if (clauses.length > 2000) throw new Error('单个版本最多 2000 条条款');
  const seen = new Set();
  return clauses.map((item, index) => {
    const clauseNo = normalizeClauseNo(item.clauseNo ?? item.clause_no ?? item['条款编号']);
    if (seen.has(clauseNo)) throw new Error(`条款编号重复：${clauseNo}`);
    seen.add(clauseNo);
    return {
      clauseNo,
      title: text(item.title ?? item['条款标题'], 200, `条款 ${clauseNo} 标题`, false),
      content: text(item.content ?? item['条款内容'], 20000, `条款 ${clauseNo} 内容`),
      sortOrder: Number.isFinite(Number(item.sortOrder ?? item.sort_order ?? item['排序']))
        ? Number(item.sortOrder ?? item.sort_order ?? item['排序']) : (index + 1) * 10
    };
  });
}

export function standardView(row, { withVersions = false, withClauses = false, version = '' } = {}) {
  if (!row) return null;
  const result = {
    code: row.code,
    name: row.name,
    category: row.category,
    description: row.description,
    currentVersion: row.current_version,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    clauseCount: db.prepare('SELECT COUNT(*) AS count FROM standard_clauses WHERE standard_code = ? AND version = ?')
      .get(row.code, row.current_version).count,
    versionCount: db.prepare('SELECT COUNT(*) AS count FROM standard_versions WHERE standard_code = ?').get(row.code).count
  };
  if (withVersions) {
    result.versions = db.prepare(`SELECT v.*,
      (SELECT COUNT(*) FROM standard_clauses c WHERE c.standard_code = v.standard_code AND c.version = v.version) AS clause_count
      FROM standard_versions v WHERE standard_code = ? ORDER BY created_at DESC`).all(row.code)
      .map(item => ({ version: item.version, note: item.note, clauseCount: item.clause_count, createdBy: item.created_by, createdAt: item.created_at }));
  }
  if (withClauses) {
    const selected = version || row.current_version;
    result.selectedVersion = selected;
    result.clauses = db.prepare('SELECT * FROM standard_clauses WHERE standard_code = ? AND version = ? ORDER BY sort_order, clause_no')
      .all(row.code, selected)
      .map(item => ({ clauseNo: item.clause_no, title: item.title, content: item.content, sortOrder: item.sort_order }));
  }
  return result;
}

function getStandard(code) {
  return db.prepare('SELECT * FROM standards WHERE code = ?').get(normalizeCode(code));
}

function insertVersion(standardCode, version, note, clauses, actorId) {
  const t = now();
  db.prepare('INSERT INTO standard_versions(standard_code, version, note, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(standardCode, version, note, actorId, t);
  const insert = db.prepare(`INSERT INTO standard_clauses(standard_code, version, clause_no, title, content, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const clause of clauses) insert.run(standardCode, version, clause.clauseNo, clause.title, clause.content, clause.sortOrder, t, t);
}

export function parseMarkdownClauses(content) {
  const clauses = [];
  let current = null;
  const flush = () => {
    if (!current) return;
    clauses.push({ clauseNo: current.clauseNo, title: current.title, content: current.lines.join('\n').trim() });
  };
  for (const line of String(content || '').replace(/\r\n?/g, '\n').split('\n')) {
    const heading = /^#{1,6}\s+([^\s]+)\s*(.*)$/.exec(line.trim());
    if (heading) {
      flush();
      current = { clauseNo: heading[1], title: heading[2].trim(), lines: [] };
    } else if (current) current.lines.push(line);
  }
  flush();
  if (!clauses.length) throw new Error('Markdown 中未找到条款，请用「## 2.1 条款标题」作为条款标题');
  return clauses;
}

export function parseCsvClauses(content) {
  // 支持 Excel 另存的 UTF-8 CSV；解析引号、字段内逗号与换行。
  const input = String(content || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (char !== '\r') field += char;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const nonEmpty = rows.filter(item => item.some(value => String(value).trim()));
  if (nonEmpty.length < 2) throw new Error('CSV 需要表头和至少一条条款');
  const header = nonEmpty[0].map(value => String(value).trim());
  const required = ['条款编号', '条款内容'];
  for (const key of required) if (!header.includes(key)) throw new Error(`CSV 缺少列：${key}`);
  return nonEmpty.slice(1).map(values => Object.fromEntries(header.map((key, index) => [key, values[index] ?? ''])));
}

export function parseExcelClauses(base64) {
  let workbook;
  try { workbook = XLSX.read(Buffer.from(String(base64 || ''), 'base64'), { type: 'buffer' }); }
  catch { throw new Error('Excel 文件无法解析，请上传有效的 .xlsx 文件'); }
  if (!workbook.SheetNames.length) throw new Error('Excel 中没有工作表');
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  if (!rows.length) throw new Error('Excel 需要表头和至少一条条款');
  for (const key of ['条款编号', '条款内容']) if (!(key in rows[0])) throw new Error(`Excel 缺少列：${key}`);
  return rows;
}

// 引用格式固定为「标准编码@版本:条款号」，历史版本仍可被引用和回查。
export function normalizeStandardRefs(refs, { allowRefs = [] } = {}) {
  if (refs === undefined || refs === null) return [];
  if (!Array.isArray(refs)) throw new Error('标准条款引用格式不正确');
  const clean = [...new Set(refs.map(value => String(value).trim()).filter(Boolean))];
  if (clean.length > 20) throw new Error('单条记录最多引用 20 个标准条款');
  return clean.map(ref => {
    const at = ref.lastIndexOf('@');
    const colon = ref.indexOf(':', at + 1);
    if (at <= 0 || colon <= at + 1 || colon === ref.length - 1) throw new Error(`条款引用格式不正确：${ref}`);
    const code = normalizeCode(ref.slice(0, at));
    const version = normalizeVersion(ref.slice(at + 1, colon));
    const clauseNo = normalizeClauseNo(ref.slice(colon + 1));
    const canonical = `${code}@${version}:${clauseNo}`;
    // 编辑已有记录时，未变化的历史引用不因标准后续停用而失效；新增引用仍必须校验。
    if (allowRefs.includes(canonical)) return canonical;
    const standard = getStandard(code);
    if (!standard || standard.status !== 'active') throw new Error(`标准不存在或已停用：${code}`);
    const clause = db.prepare('SELECT clause_no FROM standard_clauses WHERE standard_code = ? AND version = ? AND clause_no = ?')
      .get(code, version, clauseNo);
    if (!clause) throw new Error(`标准条款不存在：${code}@${version}:${clauseNo}`);
    return canonical;
  });
}

export function standardRefDetails(refs) {
  return (refs || []).map(ref => {
    const at = ref.lastIndexOf('@');
    const colon = ref.indexOf(':', at + 1);
    const code = ref.slice(0, at), version = ref.slice(at + 1, colon), clauseNo = ref.slice(colon + 1);
    const row = db.prepare(`SELECT c.title, c.content, s.name AS standard_name
      FROM standard_clauses c JOIN standards s ON s.code = c.standard_code
      WHERE c.standard_code = ? AND c.version = ? AND c.clause_no = ?`).get(code, version, clauseNo);
    return { ref, standardCode: code, version, clauseNo, standardName: row?.standard_name || code, title: row?.title || '', content: row?.content || '' };
  });
}

export function registerStandardRoutes(app, { withUser, withAdmin, fail, writeAudit }) {
  // 管理员标准库治理统计。引用统计按记录/结论文档中的标准引用数组计算，保留历史版本引用。
  app.get('/api/admin/standards/governance', async (req, res) => {
    const user = await withAdmin(req, res); if (!user) return;
    const standards = db.prepare('SELECT * FROM standards ORDER BY category, code').all();
    const versions = db.prepare('SELECT standard_code, COUNT(*) AS count FROM standard_versions GROUP BY standard_code').all();
    const clauses = db.prepare('SELECT standard_code, COUNT(*) AS count FROM standard_clauses GROUP BY standard_code').all();
    const versionCount = new Map(versions.map(row => [row.standard_code, Number(row.count)]));
    const clauseCount = new Map(clauses.map(row => [row.standard_code, Number(row.count)]));
    const recordRefs = new Map();
    const conclusionRefs = new Map();
    let recordReferenceTotal = 0;
    let conclusionReferenceTotal = 0;
    for (const row of db.prepare('SELECT standard_refs FROM records').all()) {
      let refs = [];
      try { refs = JSON.parse(row.standard_refs || '[]'); } catch { /* ignore legacy malformed rows */ }
      for (const ref of refs) {
        const code = String(ref).split('@', 1)[0].toUpperCase();
        if (!code) continue;
        recordRefs.set(code, (recordRefs.get(code) || 0) + 1);
        recordReferenceTotal += 1;
      }
    }
    for (const row of db.prepare('SELECT standard_refs FROM conclusion_docs').all()) {
      let refs = [];
      try { refs = JSON.parse(row.standard_refs || '[]'); } catch { /* ignore legacy malformed rows */ }
      for (const ref of refs) {
        const code = String(ref).split('@', 1)[0].toUpperCase();
        if (!code) continue;
        conclusionRefs.set(code, (conclusionRefs.get(code) || 0) + 1);
        conclusionReferenceTotal += 1;
      }
    }
    const items = standards.map(row => ({
      code: row.code,
      name: row.name,
      category: row.category,
      status: row.status,
      currentVersion: row.current_version,
      versionCount: versionCount.get(row.code) || 0,
      clauseCount: clauseCount.get(row.code) || 0,
      recordReferenceCount: recordRefs.get(row.code) || 0,
      conclusionReferenceCount: conclusionRefs.get(row.code) || 0,
      updatedAt: row.updated_at
    }));
    const categoryCounts = {};
    for (const row of items) {
      const category = row.category || '未分类';
      categoryCounts[category] = (categoryCounts[category] || 0) + 1;
    }
    res.json({
      totals: {
        standards: items.length,
        active: items.filter(row => row.status === 'active').length,
        disabled: items.filter(row => row.status === 'disabled').length,
        versions: items.reduce((sum, row) => sum + row.versionCount, 0),
        clauses: items.reduce((sum, row) => sum + row.clauseCount, 0),
        recordReferences: recordReferenceTotal,
        conclusionReferences: conclusionReferenceTotal
      },
      categories: Object.entries(categoryCounts).map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, 'zh-Hans-CN')),
      standards: items
    });
  });

  app.get('/api/standards', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    const q = String(req.query.q || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();
    const status = String(req.query.status || 'active').trim();
    let rows = db.prepare('SELECT * FROM standards ORDER BY category, code').all();
    if (status && status !== 'all') rows = rows.filter(row => row.status === status);
    if (category) rows = rows.filter(row => row.category === category);
    if (q) {
      const matchedCodes = new Set(db.prepare(`SELECT DISTINCT standard_code FROM standard_clauses
        WHERE lower(clause_no || ' ' || title || ' ' || content) LIKE ?`).all(`%${q}%`).map(row => row.standard_code));
      rows = rows.filter(row => `${row.code} ${row.name} ${row.description}`.toLowerCase().includes(q) || matchedCodes.has(row.code));
    }
    const categories = db.prepare("SELECT DISTINCT category FROM standards WHERE category <> '' ORDER BY category").all().map(row => row.category);
    res.json({ standards: rows.map(row => standardView(row)), categories, total: rows.length });
  });

  app.get('/api/standards/:code', async (req, res) => {
    const user = await withUser(req, res); if (!user) return;
    try {
      const row = getStandard(req.params.code);
      if (!row) return fail(res, 404, '标准不存在');
      res.json(standardView(row, { withVersions: true, withClauses: true, version: String(req.query.version || '') }));
    } catch (e) { fail(res, 400, e.message); }
  });

  app.post('/api/admin/standards', async (req, res) => {
    const user = await withAdmin(req, res); if (!user) return;
    try {
      const code = normalizeCode(req.body?.code);
      if (getStandard(code)) return fail(res, 409, '标准编码已存在');
      const name = text(req.body?.name, 200, '标准名称');
      const version = normalizeVersion(req.body?.version || 'V1.0');
      const clauses = normalizeClauses(req.body?.clauses);
      const t = now();
      db.exec('BEGIN');
      try {
        db.prepare(`INSERT INTO standards(code, name, category, description, current_version, status, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`)
          .run(code, name, text(req.body?.category, 100, '分类', false), text(req.body?.description, 1000, '说明', false), version, user.id, t, t);
        insertVersion(code, version, text(req.body?.note, 500, '版本说明', false), clauses, user.id);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      writeAudit(user.id, 'standard.create', 'standard', code, { name, version, clauseCount: clauses.length });
      res.status(201).json(standardView(getStandard(code), { withVersions: true, withClauses: true }));
    } catch (e) { fail(res, 400, e.message); }
  });

  app.put('/api/admin/standards/:code', async (req, res) => {
    const user = await withAdmin(req, res); if (!user) return;
    try {
      const old = getStandard(req.params.code);
      if (!old) return fail(res, 404, '标准不存在');
      const currentVersion = req.body?.currentVersion === undefined ? old.current_version : normalizeVersion(req.body.currentVersion);
      if (!db.prepare('SELECT version FROM standard_versions WHERE standard_code = ? AND version = ?').get(old.code, currentVersion)) {
        return fail(res, 400, '要切换的版本不存在');
      }
      const status = req.body?.status === undefined ? old.status : String(req.body.status);
      if (!['active', 'disabled'].includes(status)) return fail(res, 400, '未知标准状态');
      db.prepare(`UPDATE standards SET name = ?, category = ?, description = ?, current_version = ?, status = ?, updated_at = ? WHERE code = ?`)
        .run(
          req.body?.name === undefined ? old.name : text(req.body.name, 200, '标准名称'),
          req.body?.category === undefined ? old.category : text(req.body.category, 100, '分类', false),
          req.body?.description === undefined ? old.description : text(req.body.description, 1000, '说明', false),
          currentVersion, status, now(), old.code
        );
      writeAudit(user.id, 'standard.update', 'standard', old.code, { currentVersion, status });
      res.json(standardView(getStandard(old.code), { withVersions: true, withClauses: true }));
    } catch (e) { fail(res, 400, e.message); }
  });

  app.post('/api/admin/standards/:code/versions', async (req, res) => {
    const user = await withAdmin(req, res); if (!user) return;
    try {
      const standard = getStandard(req.params.code);
      if (!standard) return fail(res, 404, '标准不存在');
      const version = normalizeVersion(req.body?.version);
      if (db.prepare('SELECT version FROM standard_versions WHERE standard_code = ? AND version = ?').get(standard.code, version)) {
        return fail(res, 409, '该版本已存在，请使用新的版本号');
      }
      const clauses = normalizeClauses(req.body?.clauses);
      db.exec('BEGIN');
      try {
        insertVersion(standard.code, version, text(req.body?.note, 500, '版本说明', false), clauses, user.id);
        if (req.body?.makeCurrent !== false) db.prepare('UPDATE standards SET current_version = ?, updated_at = ? WHERE code = ?').run(version, now(), standard.code);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      writeAudit(user.id, 'standard.version.create', 'standard', standard.code, { version, clauseCount: clauses.length, makeCurrent: req.body?.makeCurrent !== false });
      res.status(201).json(standardView(getStandard(standard.code), { withVersions: true, withClauses: true }));
    } catch (e) { fail(res, 400, e.message); }
  });

  app.put('/api/admin/standards/:code/versions/:version/clauses/:clauseNo', async (req, res) => {
    const user = await withAdmin(req, res); if (!user) return;
    try {
      const standard = getStandard(req.params.code);
      if (!standard) return fail(res, 404, '标准不存在');
      const version = normalizeVersion(req.params.version);
      if (!db.prepare('SELECT version FROM standard_versions WHERE standard_code = ? AND version = ?').get(standard.code, version)) return fail(res, 404, '标准版本不存在');
      const clauseNo = normalizeClauseNo(req.params.clauseNo);
      const old = db.prepare('SELECT * FROM standard_clauses WHERE standard_code = ? AND version = ? AND clause_no = ?').get(standard.code, version, clauseNo);
      const title = req.body?.title === undefined ? (old?.title || '') : text(req.body.title, 200, '条款标题', false);
      const content = req.body?.content === undefined ? old?.content : text(req.body.content, 20000, '条款内容');
      if (!content) return fail(res, 400, '条款内容不能为空');
      const sortOrder = Number(req.body?.sortOrder ?? old?.sort_order ?? 0) || 0;
      const t = now();
      db.prepare(`INSERT INTO standard_clauses(standard_code, version, clause_no, title, content, sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(standard_code, version, clause_no) DO UPDATE SET title = excluded.title, content = excluded.content,
          sort_order = excluded.sort_order, updated_at = excluded.updated_at`)
        .run(standard.code, version, clauseNo, title, content, sortOrder, old?.created_at || t, t);
      writeAudit(user.id, old ? 'standard.clause.update' : 'standard.clause.create', 'standard', standard.code, { version, clauseNo });
      res.json({ clauseNo, title, content, sortOrder });
    } catch (e) { fail(res, 400, e.message); }
  });

  // 批量导入：Markdown、Excel 另存的 UTF-8 CSV 或直接上传 .xlsx。标准不存在时创建，存在时新增版本，不覆盖旧版本。
  app.post('/api/admin/standards/import', async (req, res) => {
    const user = await withAdmin(req, res); if (!user) return;
    try {
      const format = String(req.body?.format || '').toLowerCase();
      if (!['markdown', 'csv', 'xlsx'].includes(format)) return fail(res, 400, '批量导入支持 markdown、csv 或 xlsx');
      const rawClauses = format === 'markdown'
        ? parseMarkdownClauses(req.body?.content)
        : format === 'csv' ? parseCsvClauses(req.body?.content) : parseExcelClauses(req.body?.content);
      const clauses = normalizeClauses(rawClauses);
      const code = normalizeCode(req.body?.code);
      const version = normalizeVersion(req.body?.version);
      const existing = getStandard(code);
      if (existing && db.prepare('SELECT version FROM standard_versions WHERE standard_code = ? AND version = ?').get(code, version)) {
        return fail(res, 409, '该标准版本已存在，导入不会覆盖旧版本');
      }
      const t = now();
      db.exec('BEGIN');
      try {
        if (!existing) {
          db.prepare(`INSERT INTO standards(code, name, category, description, current_version, status, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`)
            .run(code, text(req.body?.name, 200, '标准名称'), text(req.body?.category, 100, '分类', false), text(req.body?.description, 1000, '说明', false), version, user.id, t, t);
        }
        insertVersion(code, version, text(req.body?.note, 500, '版本说明', false), clauses, user.id);
        if (req.body?.makeCurrent !== false) db.prepare('UPDATE standards SET current_version = ?, updated_at = ? WHERE code = ?').run(version, t, code);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      writeAudit(user.id, 'standard.import', 'standard', code, { format, version, clauseCount: clauses.length, created: !existing });
      res.status(201).json(standardView(getStandard(code), { withVersions: true, withClauses: true }));
    } catch (e) { fail(res, 400, e.message); }
  });
}
