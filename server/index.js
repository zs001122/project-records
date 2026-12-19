import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, getProjects, getProject, createProject, updateProject, ownerBindingState, now, UPLOAD_DIR, SECTIONS, SECTION_KEYS } from './db.js';
import { resolveUser, casdoorEnabled, casdoorConfig, casdoorCallbackPath, clearSession, listLocalUsers, ensureLocalUserMigration, syncLocalUsersFromCasdoor } from './auth.js';
import { projectPermissions, getSystemCapabilities, writeAudit, ALLOWED_CAPABILITIES, PROJECT_CAPABILITIES } from './permissions.js';
import { featureEnabled, globalFeatures, projectFeatures, FEATURE_DEFAULTS, FEATURE_LABELS, listFeatureFlags, RECORD_TYPE_KEYS } from './features.js';
import { generateReport } from './ai.js';
import { getMcpTokenStatus, issueMcpToken } from './mcp-tokens.js';
import { runImport } from './techexcel/index.js';
import { rulesView, saveRules } from './techexcel/rules.js';
import { registerStandardRoutes, normalizeStandardRefs, standardRefDetails } from './standards.js';
import { registerConclusionRoutes } from './conclusions.js';
import { startDimensionSnapshotJob } from './jobs.js';
import { latestSnapshotDate } from './dimensions.js';
import { registerOpenApiRoutes } from './open-api.js';
import { handleMcpRequest } from '../mcp/remote.js';
import { previewBindings, applyBindings } from './project-bindings.js';
import { decodeWecomCallback, normalizeWecomBotMessage, verifyWecomSignature, decryptWecomMessage } from './wecom-bot.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 3001);
const app = express();
app.set('trust proxy', true);

const allowedOrigins = new Set([
  process.env.PUBLIC_BASE_URL,
  'http://localhost:5173',
  'http://127.0.0.1:5173'
].filter(Boolean).map(value => value.replace(/\/+$/, '')));
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin.replace(/\/+$/, ''))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Userid, Idempotency-Key, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
// 内网防火墙可能拦截 PUT/DELETE：允许客户端用 POST /api/...?_method=PUT|DELETE 转发。
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path.startsWith('/api/')) {
    const method = String(req.query._method || '').toUpperCase();
    if (method === 'PUT' || method === 'DELETE') req.method = method;
  }
  next();
});
app.use(express.json({ limit: '25mb' }));
app.all('/mcp', handleMcpRequest);

const fail = (res, status, msg) => res.status(status).json({ error: msg });
const withUser = async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) fail(res, 401, casdoorEnabled() ? '尚未登录 Casdoor' : '缺少有效身份');
  return user;
};
const withProject = (user, code, res) => {
  const project = getProject(code);
  if (!project) { fail(res, 404, '项目不存在'); return null; }
  const perm = projectPermissions(user, project);
  if (!perm.canAccess) { fail(res, 403, '无权访问该项目'); return null; }
  return { project, perm };
};
const featureOrFail = (user, project, key, res) => {
  if (featureEnabled(user, project, key)) return true;
  fail(res, 403, '功能未开放');
  return false;
};
const withAdmin = async (req, res, capability = 'admin:project') => {
  const user = await withUser(req, res);
  if (!user) return null;
  const capabilities = getSystemCapabilities(user);
  if (!capabilities.has(capability)) { fail(res, 403, '无管理权限'); return null; }
  const featureKey = capability === 'admin:feature' ? 'admin.feature.manage' : 'admin.project.manage';
  if (!featureOrFail(user, null, featureKey, res)) return null;
  return user;
};
const rowToRecord = r => ({
  ...r,
  images: JSON.parse(r.images || '[]'),
  tags: JSON.parse(r.tags || '[]'),
  standard_refs: JSON.parse(r.standard_refs || '[]')
});
const publicUser = user => ({ id: user.id, name: user.name, businessRoles: user.businessRoles || [], isAdmin: !!user.isAdmin });

// 应用端消息交接令牌与用户登录令牌分离。令牌只允许服务间调用，不映射为平台用户。
const INGEST_SERVICE_TOKEN = String(process.env.INGEST_SERVICE_TOKEN || '').trim();
const WECOM_BOT_TOKEN = String(process.env.WECOM_BOT_TOKEN || '').trim();
const WECOM_BOT_ENCODING_AES_KEY = String(process.env.WECOM_BOT_ENCODING_AES_KEY || '').trim();
const WECOM_BOT_CORP_ID = String(process.env.WECOM_BOT_CORP_ID || process.env.WECOM_CORP_ID || '').trim();
const WECOM_BOT_PROJECT_MAP = (() => {
  try { return JSON.parse(process.env.WECOM_BOT_PROJECT_MAP || '{}') || {}; } catch { return {}; }
})();
function loadWecomBotProjectMap() {
  const map = { ...WECOM_BOT_PROJECT_MAP };
  for (const row of db.prepare('SELECT key_type, key_value, project_code FROM wecom_bot_project_maps').all()) {
    map[row.key_value] = row.project_code;
  }
  return map;
}
function authenticateIngestService(req, res) {
  if (!INGEST_SERVICE_TOKEN) {
    fail(res, 503, '采集服务未配置');
    return false;
  }
  const header = String(req.headers.authorization || '');
  const bearer = /^Bearer\s+(.+)$/i.exec(header)?.[1] || String(req.headers['x-ingest-token'] || '');
  const actual = String(bearer).trim();
  const expected = Buffer.from(INGEST_SERVICE_TOKEN, 'utf8');
  const candidate = Buffer.from(actual, 'utf8');
  if (!actual || expected.length !== candidate.length || !crypto.timingSafeEqual(expected, candidate)) {
    fail(res, 401, '采集服务令牌无效');
    return false;
  }
  return true;
}
function parseIngestMedia(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error('media 必须是数组');
  if (value.length > 20) throw new Error('单条消息最多携带 20 个媒体项');
  const media = value.map(item => {
    if (typeof item === 'string') return { type: 'image', value: item.slice(0, 2000) };
    if (!item || typeof item !== 'object') throw new Error('media 项格式不正确');
    const type = String(item.type || 'image').trim().slice(0, 30);
    const url = String(item.url || item.path || item.value || '').trim().slice(0, 2000);
    if (!url) throw new Error('media 项缺少 url/path/value');
    return { type, url, name: String(item.name || '').trim().slice(0, 200) };
  });
  return media;
}

// 标签：数组、去重、最多 10 个、单个不超过 20 字（KB-20）
function normalizeTags(tags) {
  if (tags === undefined || tags === null) return [];
  if (!Array.isArray(tags)) throw new Error('标签格式不正确');
  const clean = [...new Set(tags.map(tag => String(tag).trim()).filter(Boolean))];
  if (clean.length > 10) throw new Error('单条记录最多 10 个标签');
  for (const tag of clean) {
    if (tag.length > 20) throw new Error('单个标签不超过 20 字');
  }
  return clean;
}

// 记录关联任务：任务必须属于同一项目，task_id 存 techexcel 任务号
function resolveTask(projectCode, taskId) {
  const key = String(taskId ?? '').trim();
  if (!key) return null;
  const task = db.prepare('SELECT techexcel_bug_id, title FROM tasks WHERE project_code = ? AND techexcel_bug_id = ?')
    .get(projectCode, key);
  if (!task) throw new Error('任务不属于该项目');
  return task;
}

const TASK_TITLE_STMT = db.prepare('SELECT title FROM tasks WHERE project_code = ? AND techexcel_bug_id = ?');
function recordView(row) {
  const record = rowToRecord(row);
  if (record.task_id) record.task_title = TASK_TITLE_STMT.get(row.project_code, String(record.task_id))?.title || '';
  record.standard_ref_details = standardRefDetails(record.standard_refs);
  return record;
}

function deleteImages(images) {
  for (const url of images || []) {
    const filename = path.basename(String(url));
    db.prepare("UPDATE image_assets SET status = 'deleted' WHERE path = ?").run(String(url));
    const refs = db.prepare('SELECT COUNT(*) AS count FROM records WHERE images LIKE ?').get(`%"${url}"%`).count;
    if (refs > 0) continue;
    const file = path.join(UPLOAD_DIR, filename);
    try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) { console.error('[image] 删除失败:', file, e.message); }
  }
}

function cleanupPendingImages() {
  const rows = db.prepare("SELECT path FROM image_assets WHERE status = 'pending' AND expires_at <= ?").all(now());
  for (const row of rows) deleteImages([row.path]);
  if (rows.length) console.log(`[image] 回收过期图片 ${rows.length} 张`);
}
cleanupPendingImages();
setInterval(cleanupPendingImages, 10 * 60 * 1000).unref();

function matchesMagic(ext, buf) {
  if (ext === 'png') return buf.length >= 8 && buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  if (ext === 'jpg') return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === 'gif') return buf.subarray(0, 4).toString() === 'GIF8';
  if (ext === 'bmp') return buf.subarray(0, 2).toString() === 'BM';
  if (ext === 'webp') return buf.length >= 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  return false;
}

function prepareRecordImages(user, images, oldRecord = null) {
  if (!Array.isArray(images)) throw new Error('图片格式不正确');
  if (images.length > 9) throw new Error('单条记录最多 9 张图片');
  const oldImages = oldRecord ? JSON.parse(oldRecord.images || '[]') : [];
  const clean = [...new Set(images.map(String))];
  for (const url of clean) {
    if (!/^\/uploads\/[A-Za-z0-9._-]+$/.test(url)) throw new Error('图片路径不合法');
    if (oldImages.includes(url)) continue;
    const asset = db.prepare('SELECT * FROM image_assets WHERE path = ?').get(url);
    if (!asset || asset.uploader_id !== user.id || asset.status !== 'pending' || asset.expires_at <= now()) {
      throw new Error('图片不存在、已绑定或无权使用');
    }
  }
  return clean;
}

function bindRecordImages(recordId, images) {
  for (const url of images) {
    db.prepare("UPDATE image_assets SET status = 'bound', record_id = ? WHERE path = ? AND status = 'pending'").run(recordId, url);
  }
}

function validateRecordContent(content, images) {
  const text = String(content ?? '').trim();
  if (text.length > 20000) throw new Error('文字内容不能超过 20000 字');
  if (!text && !images.length) throw new Error('文字和图片至少填写一项');
  return text;
}

function idempotencyKey(req) {
  return String(req.headers['idempotency-key'] || '').trim();
}
function idempotentResource(req, user, endpoint) {
  const key = idempotencyKey(req);
  if (!key) return null;
  const row = db.prepare('SELECT resource_id FROM idempotency_keys WHERE key = ? AND user_id = ? AND endpoint = ?').get(key, user.id, endpoint);
  return row?.resource_id || null;
}
function saveIdempotency(req, user, endpoint, resourceId) {
  const key = idempotencyKey(req);
  if (!key) return;
  db.prepare('INSERT OR IGNORE INTO idempotency_keys(key, user_id, endpoint, resource_id, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(key, user.id, endpoint, resourceId, now());
}

function projectView(user, project) {
  const perm = projectPermissions(user, project);
  const features = projectFeatures(user, project, perm);
  return {
    code: project.code,
    name: project.name,
    owners: project.owners,
    ownerBinding: ownerBindingState(project.owners),
    techexcelName: project.techexcel_name || '',
    businessUnit: project.business_unit || '',
    sourceSystem: project.source_system || 'manual',
    sourceUpdatedAt: project.source_updated_at || null,
    sourceSyncRunId: project.source_sync_run_id || null,
    writable: perm.writable,
    canViewAll: perm.canViewAll,
    canAppend: perm.canAppend,
    businessRoles: perm.businessRoles,
    features,
    canAccess: perm.canAccess
  };
}

// 图片属于受项目权限保护的业务数据，不能通过静态目录匿名访问。
// pending 图片仅允许上传者查看，已绑定图片需同时通过所属项目权限校验。
app.get('/uploads/:filename', async (req, res) => {
  const filename = String(req.params.filename || '');
  if (!/^[A-Za-z0-9._-]+$/.test(filename)) return fail(res, 404, '图片不存在');
  const asset = db.prepare('SELECT * FROM image_assets WHERE path = ?').get(`/uploads/${filename}`);
  if (!asset || asset.status === 'deleted') return fail(res, 404, '图片不存在');
  const user = await resolveUser(req, res);
  if (!user) return fail(res, 401, casdoorEnabled() ? '尚未登录 Casdoor' : '缺少有效身份');
  if (asset.status === 'pending') {
    if (asset.uploader_id !== user.id || asset.expires_at <= now()) return fail(res, 404, '图片不存在');
  } else if (asset.status === 'bound') {
    const record = db.prepare('SELECT project_code FROM records WHERE id = ?').get(asset.record_id);
    const project = record ? getProject(record.project_code) : null;
    if (!project || !projectPermissions(user, project).canAccess) return fail(res, 403, '无权访问该图片');
  } else {
    return fail(res, 404, '图片不存在');
  }
  const file = path.join(UPLOAD_DIR, filename);
  if (!fs.existsSync(file)) return fail(res, 404, '图片不存在');
  res.sendFile(file, { maxAge: '1d' });
});

// Casdoor 公共配置（不含密钥）、回调与退出登录
app.get('/api/auth/config', (req, res) => res.json(casdoorConfig(req, res)));
app.get(casdoorCallbackPath(), async (req, res) => {
  const user = await resolveUser(req, res);
  if (!user) return res.redirect('/?auth_error=login_failed');
  res.redirect('/');
});
app.post('/api/logout', (req, res) => { clearSession(res); res.json({ ok: true }); });

function mcpPublicUrl(req) {
  if (process.env.MCP_PUBLIC_URL) return process.env.MCP_PUBLIC_URL;
  const base = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
  return `${base.replace(/\/+$/, '')}/mcp`;
}
app.get('/api/mcp/config', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  res.json({
    connectorName: '项目记录平台',
    url: mcpPublicUrl(req),
    authorizationHeader: 'Authorization',
    authorizationScheme: 'Bearer',
    ...getMcpTokenStatus(user.id)
  });
});
app.post('/api/mcp/token', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const token = issueMcpToken(user.id);
  writeAudit(user.id, 'mcp.token.rotate', 'user', user.id, { url: mcpPublicUrl(req) });
  res.json({ token, tokenType: 'Bearer', url: mcpPublicUrl(req), message: '令牌仅本次显示，重置后旧令牌立即失效' });
});

// 身份、业务角色、项目清单与功能开放结果
app.get('/api/context', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const projects = getProjects().map(project => projectView(user, project))
    .filter(project => project.canAccess && Object.values(project.features).some(Boolean))
    .map(({ canAccess, ...project }) => project);
  res.json({
    user: publicUser(user),
    features: globalFeatures(user, getSystemCapabilities(user)),
    projects,
    sections: SECTIONS,
    auth: { casdoor: casdoorEnabled(), provider: casdoorEnabled() ? 'Casdoor' : 'mock' }
  });
});

// 企业微信/应用端消息交接。服务端只接收并留存原始消息，正式记录必须由已登录成员确认后生成。
function persistIngestMessage(body, { source = 'wecom_group', auditActor = 'ingest_service' } = {}) {
  const msgid = String(body.msgid || body.messageId || '').trim();
  if (!msgid || msgid.length > 200) throw new Error('msgid 必填且不超过 200 个字符');
  const projectCode = String(body.projectCode || '').trim() || null;
  if (projectCode && !getProject(projectCode)) throw new Error('项目不存在');
  const senderId = String(body.senderId || body.sender_id || '').trim().slice(0, 200);
  const senderName = String(body.senderName || body.sender_name || '').trim().slice(0, 100);
  const content = String(body.content || '').trim();
  if (content.length > 20000) throw new Error('消息内容不能超过 20000 字');
  const media = parseIngestMedia(body.media);
  if (!content && !media.length) throw new Error('消息内容和媒体至少提供一项');
  const receivedAt = body.receivedAt ? new Date(body.receivedAt) : new Date();
  if (Number.isNaN(receivedAt.getTime())) throw new Error('receivedAt 不是有效时间');
  const existing = db.prepare('SELECT * FROM ingest_messages WHERE msgid = ?').get(msgid);
  if (existing) return { duplicated: true, row: existing };
  const timestamp = now();
  try {
    const info = db.prepare(`INSERT INTO ingest_messages
      (source, project_code, msgid, sender_id, sender_name, content, media, received_at, status, note, created_at, chat_id, chat_type, aibot_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`).run(
      source, projectCode, msgid, senderId, senderName, content, JSON.stringify(media), receivedAt.toISOString(),
      String(body.note || '').slice(0, 500), timestamp,
      String(body.chatId || body.chat_id || '').slice(0, 200), String(body.chatType || body.chat_type || '').slice(0, 50), String(body.aibotId || body.aibot_id || '').slice(0, 200)
    );
    writeAudit(auditActor, 'ingest.message.receive', 'ingest_message', Number(info.lastInsertRowid), {
      source, msgid, projectCode, senderId, mediaCount: media.length,
      chatId: body.chatId || body.chat_id || '', chatType: body.chatType || body.chat_type || '', aibotId: body.aibotId || body.aibot_id || ''
    });
    return { duplicated: false, row: db.prepare('SELECT * FROM ingest_messages WHERE id = ?').get(Number(info.lastInsertRowid)) };
  } catch (e) {
    const row = db.prepare('SELECT * FROM ingest_messages WHERE msgid = ?').get(msgid);
    if (row) return { duplicated: true, row };
    throw e;
  }
}

app.post('/api/ingest/messages', async (req, res) => {
  if (!authenticateIngestService(req, res)) return;
  try {
    const result = persistIngestMessage(req.body || {}, { source: 'wecom_group' });
    res.status(result.duplicated ? 200 : 201).json({ duplicated: result.duplicated, message: ingestMessageView(result.row) });
  } catch (e) { fail(res, 400, e.message); }
});

// 企微机器人回调。GET 用于回调地址验证，POST 兼容明文 JSON、加密 JSON 和 XML。
function botConfigError(res) {
  if (!WECOM_BOT_TOKEN || !WECOM_BOT_ENCODING_AES_KEY) { fail(res, 503, '企微机器人未配置 Token 或 EncodingAESKey'); return true; }
  return false;
}
function callbackQueryValue(req, ...keys) {
  for (const key of keys) if (req.query[key] !== undefined) return String(req.query[key]);
  return '';
}
app.get('/api/wecom/bot/callback', (req, res) => {
  if (botConfigError(res)) return;
  const signature = callbackQueryValue(req, 'msg_signature', 'msgSignature', 'signature');
  const timestamp = callbackQueryValue(req, 'timestamp', 'timeStamp');
  const nonce = callbackQueryValue(req, 'nonce');
  const echostr = callbackQueryValue(req, 'echostr', 'echoStr');
  if (!signature || !timestamp || !nonce || !echostr) return fail(res, 400, '企微回调验证参数不完整');
  // 明文模式回传 echostr，密文模式按 EncodingAESKey 解密后回传明文。
  try {
    if (WECOM_BOT_ENCODING_AES_KEY) {
      if (!verifyWecomSignature(WECOM_BOT_TOKEN, timestamp, nonce, echostr, signature)) return fail(res, 401, '企微回调签名无效');
      return res.type('text/plain').send(decryptWecomMessage(echostr, WECOM_BOT_ENCODING_AES_KEY, WECOM_BOT_CORP_ID));
    }
    if (!verifyWecomSignature(WECOM_BOT_TOKEN, timestamp, nonce, echostr, signature)) return fail(res, 401, '企微回调签名无效');
    return res.type('text/plain').send(echostr);
  } catch (e) { return fail(res, 400, e.message); }
});
app.post('/api/wecom/bot/callback', express.text({ type: ['text/*', 'application/xml', 'text/xml'], limit: '2mb' }), (req, res) => {
  if (botConfigError(res)) return;
  const signature = callbackQueryValue(req, 'msg_signature', 'msgSignature', 'signature');
  const timestamp = callbackQueryValue(req, 'timestamp', 'timeStamp');
  const nonce = callbackQueryValue(req, 'nonce');
  const raw = typeof req.body === 'string' ? req.body : (req.body || {});
  try {
    const decoded = decodeWecomCallback(raw, {
      token: WECOM_BOT_TOKEN, encodingAesKey: WECOM_BOT_ENCODING_AES_KEY, corpId: WECOM_BOT_CORP_ID,
      signature, timestamp, nonce
    });
    if (!decoded.encrypted) throw new Error('企微机器人回调必须使用加密消息');
    const message = normalizeWecomBotMessage(decoded.payload, { raw: typeof raw === 'string' ? raw : JSON.stringify(raw), timestamp: decoded.timestamp, nonce: decoded.nonce });
    const projectMap = loadWecomBotProjectMap();
    const mappedProject = message.projectCode || projectMap[message.chatId] || projectMap[message.aibotId] || null;
    const result = persistIngestMessage({ ...message, projectCode: mappedProject, chatId: message.chatId, chatType: message.chatType, aibotId: message.aibotId }, { source: 'wecom_bot', auditActor: 'wecom_bot' });
    // 机器人回调只需快速确认接收，后续由待归类页面确认生成正式记录。
    res.json({ errcode: 0, errmsg: 'ok', duplicated: result.duplicated, msgid: message.msgid });
  } catch (e) {
    console.error('[wecom] callback rejected:', e.message);
    fail(res, 400, e.message);
  }
});

function ingestMessageView(row) {
  if (!row) return null;
  return {
    id: row.id,
    source: row.source,
    projectCode: row.project_code,
    msgid: row.msgid,
    senderId: row.sender_id,
    senderName: row.sender_name,
    content: row.content,
    media: JSON.parse(row.media || '[]'),
    receivedAt: row.received_at,
    status: row.status,
    recordId: row.record_id,
    handledBy: row.handled_by,
    handledAt: row.handled_at,
    note: row.note,
    chatId: row.chat_id || '',
    chatType: row.chat_type || '',
    aibotId: row.aibot_id || '',
    createdAt: row.created_at
  };
}

app.get('/api/ingest/messages', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const status = String(req.query.status || 'pending').trim();
  if (!['pending', 'accepted', 'ignored', 'all'].includes(status)) return fail(res, 400, '未知消息状态');
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 50));
  const allRows = db.prepare(`SELECT * FROM ingest_messages
    ${status === 'all' ? '' : 'WHERE status = ?'} ORDER BY received_at DESC`)
    .all(...(status === 'all' ? [] : [status]));
  const visibleRows = allRows.filter(row => {
    if (user.isAdmin) return true;
    if (!row.project_code) return false;
    const project = getProject(row.project_code);
    return project && projectPermissions(user, project).canAccess;
  });
  const rows = visibleRows.slice((page - 1) * pageSize, page * pageSize);
  res.json({ messages: rows.map(ingestMessageView), total: visibleRows.length, page, pageSize });
});

app.put('/api/ingest/messages/:id/confirm', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const message = db.prepare('SELECT * FROM ingest_messages WHERE id = ?').get(Number(req.params.id));
  if (!message) return fail(res, 404, '待处理消息不存在');
  if (message.status !== 'pending') return fail(res, 409, '该消息已经处理');
  const projectCode = String(req.body?.projectCode || message.project_code || '').trim();
  if (message.project_code && projectCode !== message.project_code && !user.isAdmin) {
    return fail(res, 403, '不能把已绑定项目的消息转移到其他项目');
  }
  const ctx = withProject(user, projectCode, res); if (!ctx) return;
  const section = String(req.body?.section || '').trim();
  const type = String(req.body?.type || 'product_feature').trim();
  if (!SECTION_KEYS.includes(section)) return fail(res, 400, '未知板块');
  if (!RECORD_TYPE_KEYS.includes(type)) return fail(res, 400, '未知记录种类');
  const directWrite = ctx.perm.writable.includes(section);
  const appendWrite = type === 'product_feature' && ctx.perm.canAppend;
  if (!directWrite && !appendWrite) return fail(res, 403, '无权在该板块填写');
  const featureKey = directWrite ? `record.${type}.write` : 'timeline.product_feature.append';
  if (!featureOrFail(user, ctx.project, featureKey, res)) return;
  const content = String(req.body?.content ?? message.content ?? '').trim();
  const media = JSON.parse(message.media || '[]');
  const mediaNote = media.length ? `\n\n[待处理媒体 ${media.length} 项，来源消息 ${message.msgid}]` : '';
  const finalContent = `${content}${mediaNote}`.trim();
  try {
    const task = resolveTask(ctx.project.code, req.body?.taskId ?? null);
    const cleanTags = normalizeTags(req.body?.tags || []);
    const cleanStandardRefs = normalizeStandardRefs(req.body?.standardRefs || []);
    validateRecordContent(finalContent, []);
    const timestamp = now();
    db.exec('BEGIN');
    const info = db.prepare(`INSERT INTO records
      (project_code, section, type, content, images, author_id, author_name, created_at, updated_at, task_id, source, source_ref, tags, standard_refs)
      VALUES (?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      ctx.project.code, section, type, finalContent, user.id, user.name, timestamp, timestamp,
      task ? task.techexcel_bug_id : null, message.source || 'wecom_group', message.msgid, JSON.stringify(cleanTags), JSON.stringify(cleanStandardRefs)
    );
    const recordId = Number(info.lastInsertRowid);
    db.prepare(`UPDATE ingest_messages SET project_code = ?, status = 'accepted', record_id = ?, handled_by = ?, handled_at = ?, note = ? WHERE id = ?`)
      .run(ctx.project.code, recordId, user.id, timestamp, String(req.body?.note || '').slice(0, 500), message.id);
    db.exec('COMMIT');
    writeAudit(user.id, 'ingest.message.confirm', 'ingest_message', message.id, { projectCode: ctx.project.code, recordId, type, section });
    writeAudit(user.id, 'record.create', 'record', recordId, { projectCode: ctx.project.code, section, type, source: message.source, sourceRef: message.msgid });
    res.status(201).json(recordView(db.prepare('SELECT * FROM records WHERE id = ?').get(recordId)));
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    fail(res, 400, e.message);
  }
});

app.put('/api/ingest/messages/:id/ignore', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const message = db.prepare('SELECT * FROM ingest_messages WHERE id = ?').get(Number(req.params.id));
  if (!message) return fail(res, 404, '待处理消息不存在');
  if (message.status !== 'pending') return fail(res, 409, '该消息已经处理');
  if (!user.isAdmin) {
    if (!message.project_code) return fail(res, 403, '未归属项目的消息需要管理员处理');
    const project = getProject(message.project_code);
    if (!project || !projectPermissions(user, project).canAccess) return fail(res, 403, '无权处理该消息');
  }
  const timestamp = now();
  db.prepare(`UPDATE ingest_messages SET status = 'ignored', handled_by = ?, handled_at = ?, note = ? WHERE id = ?`)
    .run(user.id, timestamp, String(req.body?.note || '').slice(0, 500), message.id);
  writeAudit(user.id, 'ingest.message.ignore', 'ingest_message', message.id, { msgid: message.msgid });
  res.json(ingestMessageView(db.prepare('SELECT * FROM ingest_messages WHERE id = ?').get(message.id)));
});

// 项目看板：统计范围与当前用户的项目、记录和报告可见权限一致
app.get('/api/dashboard', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const range = Number(req.query.range) === 30 ? 30 : 7;
  const onlyCode = String(req.query.projectCode || '').trim();
  const allRecords = db.prepare('SELECT * FROM records ORDER BY created_at DESC').all().map(rowToRecord);
  const allReports = db.prepare('SELECT id, project_code, created_at FROM reports').all();
  const projectStats = [];
  const visibleRecords = [];
  let reportCount = 0;
  let spreadLinkTotal = 0;

  for (const project of getProjects()) {
    if (onlyCode && project.code !== onlyCode) continue;
    const perm = projectPermissions(user, project);
    if (!perm.canAccess) continue;
    const allReadableTypes = new Set(RECORD_TYPE_KEYS.filter(type =>
      perm.canViewAll && featureEnabled(user, project, `timeline.${type}.read.all`)));
    const mineReadableTypes = new Set(RECORD_TYPE_KEYS.filter(type =>
      perm.writable.length > 0 && featureEnabled(user, project, `record.${type}.read.mine`)));
    const records = allRecords.filter(record => record.project_code === project.code && (
      allReadableTypes.has(record.type) ||
      (mineReadableTypes.has(record.type) && record.author_id === user.id)
    ));
    const canAll = allReadableTypes.size > 0;
    const canViewReports = perm.canViewReports && featureEnabled(user, project, 'report.view');
    const reports = canViewReports ? allReports.filter(report => report.project_code === project.code) : [];
    visibleRecords.push(...records);
    reportCount += reports.length;
    const ownerCount = SECTIONS.filter(section => project.owners?.[section.key]?.id).length;
    const spreadLinkCount = db.prepare('SELECT COUNT(*) AS count FROM spread_links WHERE project_code = ?').get(project.code).count;
    spreadLinkTotal += spreadLinkCount;
    projectStats.push({
      code: project.code,
      name: project.name,
      ownerCount,
      ownerTotal: SECTIONS.length,
      recordCount: records.length,
      reportCount: reports.length,
      spreadLinkCount,
      lastRecordAt: records[0]?.created_at || null,
      canViewAll: canAll
    });
  }

  const sectionDistribution = SECTIONS.map(section => ({
    key: section.key,
    label: section.label,
    count: visibleRecords.filter(record => record.section === section.key).length
  }));
  const trend = [];
  for (let offset = range - 1; offset >= 0; offset--) {
    const date = new Date(Date.now() - offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    trend.push({ date, count: visibleRecords.filter(record => record.created_at.slice(0, 10) === date).length });
  }
  projectStats.sort((a, b) => String(b.lastRecordAt || '').localeCompare(String(a.lastRecordAt || '')) || a.code.localeCompare(b.code));

  // 任务聚合（techexcel 只读镜像）与记录类型分布，范围与可见项目一致
  const accessibleCodes = new Set(projectStats.map(item => item.code));
  const taskStatusMap = new Map();
  const taskCategoryMap = new Map();
  const taskCountByProject = new Map();
  let taskTotal = 0;
  let openTaskTotal = 0;
  for (const row of db.prepare(`SELECT project_code, status, category, COUNT(*) AS count,
      SUM(CASE WHEN actual_end IS NULL THEN 1 ELSE 0 END) AS open FROM tasks GROUP BY project_code, status, category`).all()) {
    if (!accessibleCodes.has(row.project_code)) continue;
    taskStatusMap.set(row.status, (taskStatusMap.get(row.status) || 0) + row.count);
    taskCategoryMap.set(row.category || '未分类', (taskCategoryMap.get(row.category || '未分类') || 0) + row.count);
    taskCountByProject.set(row.project_code, (taskCountByProject.get(row.project_code) || 0) + row.count);
    taskTotal += row.count;
    openTaskTotal += row.open;
  }
  for (const item of projectStats) item.taskCount = taskCountByProject.get(item.code) || 0;
  const taskStatusDistribution = [...taskStatusMap.entries()]
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count);
  const recordTypeMap = new Map();
  for (const record of visibleRecords) recordTypeMap.set(record.type, (recordTypeMap.get(record.type) || 0) + 1);
  const recordTypeDistribution = [...recordTypeMap.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count);
  const taskCategoryDistribution = [...taskCategoryMap.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count).slice(0, 10);
  const tagMap = new Map();
  for (const record of visibleRecords) {
    for (const tag of record.tags || []) tagMap.set(tag, (tagMap.get(tag) || 0) + 1);
  }
  const tagDistribution = [...tagMap.entries()].map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-Hans-CN')).slice(0, 12);
  const recentRecords = [...visibleRecords]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 6)
    .map(record => {
      const project = projectStats.find(item => item.code === record.project_code);
      return {
        id: record.id,
        projectCode: record.project_code,
        projectName: project?.name || record.project_code,
        section: record.section,
        sectionLabel: SECTIONS.find(section => section.key === record.section)?.label || record.section,
        authorName: record.author_name,
        createdAt: record.created_at,
        excerpt: String(record.content || '').replace(/\s+/g, ' ').slice(0, 100) || '（仅图片）'
      };
    });

  res.json({
    generatedAt: now(),
    range,
    scopeNote: user.isAdmin ? '按全部项目及可见记录统计' : '按你归属的项目和当前可见记录统计',
    totals: {
      projects: projectStats.length,
      activeProjects: projectStats.filter(project => project.recordCount > 0).length,
      records: visibleRecords.length,
      reports: reportCount,
      contributors: new Set(visibleRecords.map(record => record.author_id)).size,
      tasks: taskTotal,
      openTasks: openTaskTotal,
      spreadLinks: spreadLinkTotal
    },
    sectionDistribution,
    recordTypeDistribution,
    taskStatusDistribution,
    taskCategoryDistribution,
    tagDistribution,
    latestSnapshotDate: latestSnapshotDate(),
    trend,
    projects: projectStats,
    recentRecords
  });
});

app.get('/api/features', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  res.json({
    user: publicUser(user),
    features: globalFeatures(user, getSystemCapabilities(user))
  });
});

// 本地业务角色与角色-能力映射
app.get('/api/admin/roles', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const roles = db.prepare('SELECT key, name, scope, description FROM roles ORDER BY scope, key').all();
  const permissions = db.prepare('SELECT role_key, capability, project_code FROM role_permissions ORDER BY role_key, capability').all();
  const userRoles = db.prepare('SELECT user_id, role_key, scope, project_code, granted_by, created_at, expires_at FROM user_roles ORDER BY user_id, role_key').all();
  res.json({ roles, permissions, userRoles, users: listLocalUsers(), allowedCapabilities: ALLOWED_CAPABILITIES });
});

app.put('/api/admin/roles/:key/permissions', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const role = db.prepare('SELECT key FROM roles WHERE key = ?').get(req.params.key);
  if (!role) return fail(res, 404, '角色不存在');
  const capabilities = req.body?.capabilities;
  if (!Array.isArray(capabilities) || capabilities.some(capability => !ALLOWED_CAPABILITIES.includes(capability))) {
    return fail(res, 400, '能力清单不合法');
  }
  db.prepare("DELETE FROM role_permissions WHERE role_key = ? AND project_code = ''").run(role.key);
  for (const capability of [...new Set(capabilities)]) {
    db.prepare("INSERT INTO role_permissions(role_key, capability, project_code) VALUES (?, ?, '')").run(role.key, capability);
  }
  writeAudit(user.id, 'role.permissions.update', 'role', role.key, capabilities);
  res.json({ ok: true, capabilities });
});

app.put('/api/admin/users/:userId/roles', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const targetId = String(req.params.userId);
  if (!db.prepare("SELECT id FROM local_users WHERE id = ? AND status = 'active'").get(targetId)) return fail(res, 404, '平台用户不存在');
  const roles = req.body?.roles;
  const systemRoleKeys = db.prepare("SELECT key FROM roles WHERE scope = 'system'").all().map(row => row.key);
  if (!Array.isArray(roles) || roles.some(role => !systemRoleKeys.includes(role))) return fail(res, 400, '系统角色清单不合法');
  const clean = [...new Set(roles)];
  const current = db.prepare("SELECT role_key FROM user_roles WHERE user_id = ? AND scope = 'system'").all(targetId).map(row => row.role_key);
  if (current.includes('sys_admin') && !clean.includes('sys_admin')) {
    const count = db.prepare("SELECT COUNT(*) AS count FROM user_roles WHERE role_key = 'sys_admin' AND scope = 'system'").get().count;
    if (count <= 1) return fail(res, 400, '至少需要保留一名平台管理员');
  }
  db.prepare("DELETE FROM user_roles WHERE user_id = ? AND scope = 'system'").run(targetId);
  for (const role of clean) {
    db.prepare(`INSERT INTO user_roles(user_id, role_key, scope, project_code, granted_by, created_at, expires_at)
      VALUES (?, ?, 'system', '', ?, ?, NULL)`).run(targetId, role, user.id, now());
  }
  writeAudit(user.id, 'user.roles.update', 'user', targetId, clean);
  res.json({ ok: true, userId: targetId, roles: clean });
});

// 功能开关
app.get('/api/admin/features', async (req, res) => {
  const user = await withAdmin(req, res, 'admin:feature'); if (!user) return;
  res.json({ defaults: FEATURE_DEFAULTS, labels: FEATURE_LABELS, flags: listFeatureFlags(), users: listLocalUsers() });
});

// 治理总览与审计查询。只返回治理状态，不返回任何企微密钥或开放接口原令牌。
function bindingSummary() {
  const statuses = { complete: 0, incomplete: 0, stale: 0 };
  const missingRoles = Object.fromEntries(SECTION_KEYS.map(key => [key, 0]));
  const staleRoles = Object.fromEntries(SECTION_KEYS.map(key => [key, 0]));
  const projects = getProjects().map(project => {
    const state = ownerBindingState(project.owners);
    statuses[state.status] = (statuses[state.status] || 0) + 1;
    for (const role of state.missingRoles) missingRoles[role] = (missingRoles[role] || 0) + 1;
    for (const role of state.staleRoles) staleRoles[role] = (staleRoles[role] || 0) + 1;
    return { code: project.code, name: project.name, status: state.status, missingRoles: state.missingRoles, staleRoles: state.staleRoles };
  });
  return { total: projects.length, statuses, missingRoles, staleRoles, projects };
}

function wecomBotStatus(req) {
  const projectMap = loadWecomBotProjectMap();
  const base = String(process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  return {
    configured: !!(WECOM_BOT_TOKEN && WECOM_BOT_ENCODING_AES_KEY),
    tokenConfigured: !!WECOM_BOT_TOKEN,
    encodingAesKeyConfigured: !!WECOM_BOT_ENCODING_AES_KEY,
    corpIdConfigured: !!WECOM_BOT_CORP_ID,
    projectMapCount: Object.keys(projectMap).length,
    callbackPath: '/api/wecom/bot/callback',
    callbackUrl: `${base}/api/wecom/bot/callback`
  };
}

function wecomBotProjectMappings() {
  const envMap = WECOM_BOT_PROJECT_MAP && typeof WECOM_BOT_PROJECT_MAP === 'object' ? WECOM_BOT_PROJECT_MAP : {};
  const rows = db.prepare('SELECT key_type, key_value, project_code, updated_by, updated_at FROM wecom_bot_project_maps ORDER BY key_type, key_value').all();
  const stored = new Set(rows.map(row => `${row.key_type}:${row.key_value}`));
  const envRows = Object.entries(envMap).filter(([key]) => !stored.has(`chatid:${key}`) && !stored.has(`aibotid:${key}`))
    .map(([key, projectCode]) => ({ keyType: 'env', keyValue: key, projectCode: String(projectCode), source: 'env', updatedBy: '', updatedAt: '' }));
  return [...rows.map(row => ({ keyType: row.key_type, keyValue: row.key_value, projectCode: row.project_code, source: 'database', updatedBy: row.updated_by, updatedAt: row.updated_at })), ...envRows];
}

app.get('/api/admin/governance/overview', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const ingest = db.prepare('SELECT status, COUNT(*) AS count FROM ingest_messages GROUP BY status').all();
  const ingestCounts = Object.fromEntries(ingest.map(row => [row.status, row.count]));
  const users = db.prepare('SELECT status, COUNT(*) AS count FROM local_users GROUP BY status').all();
  const recentAudit = db.prepare(`SELECT a.id, a.actor_id, COALESCE(u.display_name, a.actor_id) AS actor_name,
      a.action, a.target_type, a.target_id, a.created_at
    FROM audit_logs a LEFT JOIN local_users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 8`).all();
  res.json({
    binding: bindingSummary(),
    bot: wecomBotStatus(req),
    ingest: ingestCounts,
    users: Object.fromEntries(users.map(row => [row.status, row.count])),
    featureOverrides: listFeatureFlags().length,
    recentAudit
  });
});

app.get('/api/admin/project-bindings/summary', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  res.json(bindingSummary());
});

app.get('/api/admin/wecom-bot/status', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  res.json(wecomBotStatus(req));
});

app.get('/api/admin/wecom-bot/mappings', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  res.json({ mappings: wecomBotProjectMappings(), projects: getProjects().map(project => ({ code: project.code, name: project.name, archived: !!project.archived })) });
});

app.put('/api/admin/wecom-bot/mappings', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const mappings = req.body?.mappings;
  if (!Array.isArray(mappings)) return fail(res, 400, 'mappings 必须是数组');
  const clean = [];
  for (const item of mappings) {
    const keyType = String(item?.keyType || '').trim().toLowerCase();
    const keyValue = String(item?.keyValue || '').trim();
    const projectCode = String(item?.projectCode || '').trim();
    if (!['chatid', 'aibotid'].includes(keyType)) return fail(res, 400, 'keyType 只能是 chatid 或 aibotid');
    if (!keyValue || keyValue.length > 200) return fail(res, 400, 'keyValue 必填且不超过 200 个字符');
    if (!projectCode || !getProject(projectCode)) return fail(res, 400, `项目不存在：${projectCode}`);
    clean.push({ keyType, keyValue, projectCode });
  }
  const unique = new Set(clean.map(item => `${item.keyType}:${item.keyValue}`));
  if (unique.size !== clean.length) return fail(res, 400, '存在重复的机器人会话映射');
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM wecom_bot_project_maps');
    const insert = db.prepare(`INSERT INTO wecom_bot_project_maps(key_type, key_value, project_code, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)`);
    for (const item of clean) insert.run(item.keyType, item.keyValue, item.projectCode, user.id, now());
    db.exec('COMMIT');
    writeAudit(user.id, 'wecom.bot.mapping.update', 'wecom_bot_project_maps', '*', { count: clean.length });
    res.json({ ok: true, mappings: wecomBotProjectMappings() });
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } fail(res, 400, e.message); }
});

app.get('/api/admin/audit-logs', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 30));
  const action = String(req.query.action || '').trim();
  const actorId = String(req.query.actorId || '').trim();
  const targetType = String(req.query.targetType || '').trim();
  const conditions = [];
  const params = [];
  if (action) { conditions.push('a.action = ?'); params.push(action); }
  if (actorId) { conditions.push('a.actor_id = ?'); params.push(actorId); }
  if (targetType) { conditions.push('a.target_type = ?'); params.push(targetType); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS count FROM audit_logs a ${where}`).get(...params).count;
  const rows = db.prepare(`SELECT a.id, a.actor_id, COALESCE(u.display_name, a.actor_id) AS actor_name,
      a.action, a.target_type, a.target_id, a.detail, a.created_at
    FROM audit_logs a LEFT JOIN local_users u ON u.id = a.actor_id ${where}
    ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize)
    .map(row => {
      let detail = row.detail;
      try { detail = JSON.parse(row.detail); } catch { /* keep legacy text */ }
      return { id: row.id, actorId: row.actor_id, actorName: row.actor_name, action: row.action,
        targetType: row.target_type, targetId: row.target_id, detail, createdAt: row.created_at };
    });
  res.json({ rows, total, page, pageSize });
});

app.put('/api/admin/features/:key', async (req, res) => {
  const user = await withAdmin(req, res, 'admin:feature'); if (!user) return;
  const key = req.params.key;
  if (!(key in FEATURE_DEFAULTS)) return fail(res, 404, '未知功能');
  const { scope = 'global', targetKey = '', enabled } = req.body || {};
  if (!['global', 'project', 'user'].includes(scope)) return fail(res, 400, '开关范围不合法');
  if (typeof enabled !== 'boolean') return fail(res, 400, 'enabled 必须是布尔值');
  if (scope === 'global' && targetKey) return fail(res, 400, '全局开关不需要 targetKey');
  if (scope !== 'global' && !String(targetKey).trim()) return fail(res, 400, '项目或用户开关需要 targetKey');
  if (scope === 'project' && !getProject(targetKey)) return fail(res, 404, '项目不存在');
  const target = scope === 'global' ? '' : String(targetKey).trim();
  db.prepare(`INSERT INTO feature_flags(key, scope, target_key, enabled, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(key, scope, target_key) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(key, scope, target, enabled ? 1 : 0, user.id, now());
  writeAudit(user.id, 'feature.update', 'feature', key, { scope, targetKey: target, enabled });
  res.json({ ok: true, key, scope, targetKey: target, enabled });
});

// 项目管理与项目显式授权
app.get('/api/users', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  res.json({ users: listLocalUsers() });
});

app.post('/api/users/sync', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  try {
    const count = await syncLocalUsersFromCasdoor({ force: true });
    writeAudit(user.id, 'users.sync', 'system', 'local_users', { count });
    res.json({ ok: true, count, users: listLocalUsers() });
  } catch (e) { fail(res, 502, `从 Casdoor 同步用户失败：${e.message}`); }
});

app.post('/api/projects', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const { projectCode, name, owners } = req.body || {};
  try {
    const project = createProject({ code: projectCode, name, owners });
    writeAudit(user.id, 'project.create', 'project', project.code, { name: project.name });
    res.status(201).json({ project });
  } catch (e) { fail(res, 400, e.message); }
});

app.put('/api/projects/:code', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const { name, owners } = req.body || {};
  try {
    const project = updateProject(req.params.code, { name, owners });
    writeAudit(user.id, 'project.update', 'project', project.code, { name: project.name, owners: project.owners });
    res.json({ project });
  } catch (e) { fail(res, 400, e.message); }
});

app.get('/api/projects/:code/grants', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  if (!getProject(req.params.code)) return fail(res, 404, '项目不存在');
  const grants = db.prepare('SELECT project_code, user_id, capabilities, granted_by, created_at, expires_at FROM project_grants WHERE project_code = ?').all(req.params.code)
    .map(grant => ({ ...grant, capabilities: JSON.parse(grant.capabilities || '[]') }));
  res.json({ grants });
});

app.put('/api/projects/:code/grants', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const project = getProject(req.params.code);
  if (!project) return fail(res, 404, '项目不存在');
  const { userId, capabilities = [], expiresAt = null } = req.body || {};
  if (!String(userId || '').trim()) return fail(res, 400, 'userId 不能为空');
  if (!Array.isArray(capabilities) || capabilities.some(capability => !PROJECT_CAPABILITIES.includes(capability))) {
    return fail(res, 400, '授权能力清单不合法');
  }
  if (expiresAt && Number.isNaN(Date.parse(expiresAt))) return fail(res, 400, 'expiresAt 不是有效时间');
  const targetId = String(userId).trim();
  if (!db.prepare("SELECT id FROM local_users WHERE id = ? AND status = 'active'").get(targetId)) return fail(res, 404, '平台用户不存在');
  const clean = [...new Set(capabilities)];
  if (!clean.length) {
    db.prepare('DELETE FROM project_grants WHERE project_code = ? AND user_id = ?').run(project.code, targetId);
  } else {
    db.prepare(`INSERT INTO project_grants(project_code, user_id, capabilities, granted_by, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_code, user_id) DO UPDATE SET capabilities = excluded.capabilities, granted_by = excluded.granted_by, expires_at = excluded.expires_at`)
      .run(project.code, targetId, JSON.stringify(clean), user.id, now(), expiresAt);
  }
  writeAudit(user.id, 'project.grant.update', 'project', project.code, { userId: targetId, capabilities: clean, expiresAt });
  res.json({ ok: true, projectCode: project.code, userId: targetId, capabilities: clean, expiresAt });
});

// 项目负责人绑定预览与落地。源字段尚未固定，由调用方传入 rows + mapping，默认不创建新项目、不覆盖已有角色。
app.post('/api/admin/project-bindings/preview', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  try {
    const result = previewBindings(req.body?.rows || [], req.body?.mapping || {});
    res.json(result);
  } catch (e) { fail(res, 400, e.message); }
});

app.post('/api/admin/project-bindings/apply', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  try {
    const result = applyBindings(req.body?.rows || [], req.body?.mapping || {}, {
      actorId: user.id,
      createMissingProjects: req.body?.createMissingProjects === true
    });
    writeAudit(user.id, 'project.binding.apply', 'project', '*', {
      applied: result.applied.length,
      skipped: result.skipped.length,
      summary: result.summary
    });
    res.json(result);
  } catch (e) { fail(res, 400, e.message); }
});

// techexcel 导入（KB-10～16）：先完成管理员鉴权，再读取原始文件，避免匿名请求占用大块内存。
app.post('/api/admin/techexcel/import', async (req, res, next) => {
  const user = await withAdmin(req, res); if (!user) return;
  req.techexcelAdmin = user;
  express.raw({ type: () => true, limit: '100mb' })(req, res, next);
}, async (req, res) => {
  const user = req.techexcelAdmin;
  if (!Buffer.isBuffer(req.body) || !req.body.length) return fail(res, 400, '请上传 techexcel 导出的 CSV 文件');
  const fileName = String(req.query.fileName || '').trim() || 'techexcel-export.csv';
  const force = String(req.query.force || '') === 'true';
  const dryRun = String(req.query.dryRun || '') === 'true';
  try {
    const result = await runImport({ buffer: req.body, fileName, force, dryRun, actorId: user.id });
    if (!result.duplicated && !dryRun) {
      writeAudit(user.id, 'techexcel.import', 'sync_run', String(result.runId), {
        file: result.file,
        sha256: result.sha256,
        rulesVersion: result.rulesVersion,
        inserted: result.inserted,
        updated: result.updated,
        skipped: result.skippedCount
      });
    }
    res.json(result);
  } catch (e) { fail(res, 400, e.message); }
});

app.get('/api/admin/techexcel/runs', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
  const runs = db.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT ?').all(limit).map(run => ({
    ...run,
    unmatched_assignees: JSON.parse(run.unmatched_assignees || '[]'),
    errors: JSON.parse(run.errors || '[]')
  }));
  res.json({ runs });
});

// 预处理逐行留痕只供管理员核对，默认分页返回，避免一次性加载整批原始数据。
app.get('/api/admin/techexcel/runs/:id/preprocess', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const runId = Number(req.params.id);
  if (!Number.isInteger(runId) || runId < 1) return fail(res, 400, '导入批次编号无效');
  const run = db.prepare('SELECT id, input_file, rules_version, preprocess_version, status FROM sync_runs WHERE id = ?').get(runId);
  if (!run) return fail(res, 404, '导入批次不存在');
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 50));
  const status = String(req.query.status || '').trim();
  const where = status ? 'WHERE sync_run_id = ? AND status = ?' : 'WHERE sync_run_id = ?';
  const params = status ? [runId, status] : [runId];
  const total = db.prepare(`SELECT COUNT(*) AS count FROM techexcel_preprocess_rows ${where}`).get(...params).count;
  const rows = db.prepare(`SELECT row_number, source_json, normalized_json, status, errors_json, warnings_json, created_at
    FROM techexcel_preprocess_rows ${where} ORDER BY row_number LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize)
    .map(row => ({
      rowNumber: row.row_number,
      source: JSON.parse(row.source_json || '{}'),
      normalized: JSON.parse(row.normalized_json || '{}'),
      status: row.status,
      errors: JSON.parse(row.errors_json || '[]'),
      warnings: JSON.parse(row.warnings_json || '[]'),
      createdAt: row.created_at
    }));
  res.json({ run, rows, total, page, pageSize });
});

app.get('/api/admin/techexcel/rules', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  res.json(rulesView());
});

app.put('/api/admin/techexcel/rules', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  try {
    const saved = saveRules(req.body?.rules, user.id);
    writeAudit(user.id, 'techexcel.rules.update', 'system', 'techexcel_rules', { version: saved.version, changed: saved.changed });
    res.json(saved);
  } catch (e) { fail(res, 400, e.message); }
});

app.get('/api/admin/techexcel/aliases', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const counts = new Map();
  for (const row of db.prepare('SELECT assignee_names FROM tasks').all()) {
    for (const name of JSON.parse(row.assignee_names || '[]')) counts.set(name, (counts.get(name) || 0) + 1);
  }
  const aliases = db.prepare(`SELECT raw_name, user_id, note, updated_by, updated_at FROM name_aliases
    WHERE source = 'techexcel' ORDER BY raw_name`).all()
    .map(alias => ({ ...alias, taskCount: counts.get(alias.raw_name) || 0 }));
  res.json({ aliases, users: listLocalUsers() });
});

// 姓名别名：指定平台用户后回填已有任务的 assignee_ids；置空表示确认不映射
app.put('/api/admin/techexcel/aliases/:rawName', async (req, res) => {
  const user = await withAdmin(req, res); if (!user) return;
  const rawName = String(req.params.rawName || '').trim();
  if (!rawName) return fail(res, 400, '姓名不能为空');
  const userId = String(req.body?.userId || '').trim() || null;
  if (userId && !db.prepare("SELECT id FROM local_users WHERE id = ? AND status = 'active'").get(userId)) {
    return fail(res, 404, '平台用户不存在');
  }
  const note = userId ? '管理员指定映射' : '管理员确认不映射';
  const t = now();
  const existing = db.prepare("SELECT raw_name FROM name_aliases WHERE source = 'techexcel' AND raw_name = ?").get(rawName);
  if (existing) {
    db.prepare("UPDATE name_aliases SET user_id = ?, note = ?, updated_by = ?, updated_at = ? WHERE source = 'techexcel' AND raw_name = ?")
      .run(userId, note, user.id, t, rawName);
  } else {
    db.prepare(`INSERT INTO name_aliases(source, raw_name, user_id, note, updated_by, updated_at)
      VALUES ('techexcel', ?, ?, ?, ?, ?)`).run(rawName, userId, note, user.id, t);
  }
  const updatedTasks = userId ? backfillAlias(rawName, userId) : 0;
  writeAudit(user.id, 'techexcel.alias.update', 'name_alias', rawName, { userId, updatedTasks });
  res.json({ ok: true, rawName, userId, updatedTasks });
});

function backfillAlias(rawName, userId) {
  let changed = 0;
  const rows = db.prepare('SELECT project_code, techexcel_bug_id, assignee_ids, assignee_names FROM tasks WHERE assignee_names LIKE ?')
    .all(`%${rawName}%`);
  for (const row of rows) {
    const names = JSON.parse(row.assignee_names || '[]');
    if (!names.includes(rawName)) continue;
    const ids = JSON.parse(row.assignee_ids || '[]');
    if (ids.includes(userId)) continue;
    ids.push(userId);
    db.prepare('UPDATE tasks SET assignee_ids = ? WHERE project_code = ? AND techexcel_bug_id = ?')
      .run(JSON.stringify(ids), row.project_code, row.techexcel_bug_id);
    changed++;
  }
  return changed;
}

// 项目任务（techexcel 只读镜像）：按状态、负责人、关键词筛选，按项目权限裁剪
app.get('/api/projects/:code/tasks', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const ctx = withProject(user, req.params.code, res); if (!ctx) return;
  if (!featureOrFail(user, ctx.project, 'task.read', res)) return;
  const status = String(req.query.status || '').trim();
  const assignee = String(req.query.assignee || '').trim();
  const keyword = String(req.query.q || '').trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));

  const rows = db.prepare(`SELECT * FROM tasks WHERE project_code = ?
    ORDER BY CASE WHEN actual_end IS NULL THEN 0 ELSE 1 END, COALESCE(plan_end, '') DESC, techexcel_bug_id + 0 DESC`)
    .all(ctx.project.code)
    .map(row => ({
      ...row,
      assignee_ids: JSON.parse(row.assignee_ids || '[]'),
      assignee_names: JSON.parse(row.assignee_names || '[]')
    }));
  const filtered = rows.filter(task => {
    if (status && task.status !== status) return false;
    if (assignee && !task.assignee_ids.includes(assignee)) return false;
    if (keyword && !`${task.title} ${task.techexcel_bug_id}`.toLowerCase().includes(keyword)) return false;
    return true;
  });
  const statuses = [];
  for (const task of rows) {
    const found = statuses.find(item => item.status === task.status);
    if (found) found.count++;
    else statuses.push({ status: task.status, count: 1 });
  }
  statuses.sort((a, b) => b.count - a.count);

  // 负责人筛选项：用平台用户显示名，未匹配的保留 techexcel 姓名
  const userNames = new Map(db.prepare('SELECT id, display_name FROM local_users').all().map(row => [row.id, row.display_name]));
  const facetMap = new Map();
  for (const task of rows) {
    for (const id of task.assignee_ids) {
      if (!facetMap.has(id)) facetMap.set(id, { id, name: userNames.get(id) || task.assignee_names[0] || id, count: 0 });
      facetMap.get(id).count++;
    }
  }
  const assignees = [...facetMap.values()].sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));

  // 排序：默认未完成优先，其次计划完成时间与任务号；可选按标题/状态/工时排序
  const sortKey = String(req.query.sort || '').trim();
  const sortDir = String(req.query.dir || 'desc') === 'asc' ? 'asc' : 'desc';
  const sorters = {
    title: (a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'),
    status: (a, b) => a.status.localeCompare(b.status, 'zh-Hans-CN'),
    plan_end: (a, b) => String(a.plan_end || '').localeCompare(String(b.plan_end || '')),
    actual_end: (a, b) => String(a.actual_end || '').localeCompare(String(b.actual_end || '')),
    spent_hours: (a, b) => (a.spent_hours ?? -1) - (b.spent_hours ?? -1),
    est_hours: (a, b) => (a.est_hours ?? -1) - (b.est_hours ?? -1),
    techexcel_bug_id: (a, b) => Number(a.techexcel_bug_id) - Number(b.techexcel_bug_id)
  };
  if (sorters[sortKey]) {
    const sorter = sorters[sortKey];
    filtered.sort((a, b) => (sortDir === 'asc' ? 1 : -1) * sorter(a, b));
  }

  const start = (page - 1) * pageSize;
  res.json({
    tasks: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
    statuses,
    assignees,
    syncedAt: rows.reduce((latest, task) => (task.synced_at > latest ? task.synced_at : latest), '') || null
  });
});

// 项目列表：搜索、负责人/事业部筛选、排序与分页，权限范围与 /api/context 一致
app.get('/api/projects', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const q = String(req.query.q || '').trim().toLowerCase();
  const owner = String(req.query.owner || '').trim();
  const businessUnit = String(req.query.businessUnit || '').trim();
  const sort = String(req.query.sort || 'code');
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 24));

  const taskStats = new Map();
  for (const row of db.prepare(`SELECT project_code, COUNT(*) AS total,
      SUM(CASE WHEN actual_end IS NULL THEN 1 ELSE 0 END) AS open FROM tasks GROUP BY project_code`).all()) {
    taskStats.set(row.project_code, { total: row.total, open: row.open });
  }
  const lastRecords = new Map();
  for (const row of db.prepare('SELECT project_code, MAX(created_at) AS last FROM records GROUP BY project_code').all()) {
    lastRecords.set(row.project_code, row.last);
  }

  const businessUnits = new Set();
  const items = [];
  for (const project of getProjects()) {
    const view = projectView(user, project);
    if (!view.canAccess || !Object.values(view.features).some(Boolean)) continue;
    if (project.business_unit) businessUnits.add(project.business_unit);
    const stats = taskStats.get(project.code) || { total: 0, open: 0 };
    items.push({
      ...view,
      taskCount: stats.total,
      openTaskCount: stats.open,
      lastRecordAt: lastRecords.get(project.code) || null
    });
  }
  const filtered = items.filter(item => {
    if (q && !`${item.code} ${item.name} ${item.techexcelName}`.toLowerCase().includes(q)) return false;
    if (owner && !Object.values(item.owners || {}).some(o => o?.id === owner)) return false;
    if (businessUnit && item.businessUnit !== businessUnit) return false;
    return true;
  });
  const sorters = {
    code: (a, b) => a.code.localeCompare(b.code),
    name: (a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'),
    tasks: (a, b) => b.taskCount - a.taskCount || a.code.localeCompare(b.code),
    recent: (a, b) => String(b.lastRecordAt || '').localeCompare(String(a.lastRecordAt || '')) || a.code.localeCompare(b.code)
  };
  filtered.sort(sorters[sort] || sorters.code);
  const start = (page - 1) * pageSize;
  res.json({
    projects: filtered.slice(start, start + pageSize).map(({ canAccess, ...item }) => item),
    total: filtered.length,
    page,
    pageSize,
    facets: { businessUnits: [...businessUnits].sort() }
  });
});

// 记录列表：有全部时间轴资格看全部，否则只看自己；支持板块/任务/关键词/时间筛选与分页
app.get('/api/projects/:code/records', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const ctx = withProject(user, req.params.code, res); if (!ctx) return;
  const type = String(req.query.type || 'product_feature');
  if (type !== 'all' && !RECORD_TYPE_KEYS.includes(type)) return fail(res, 400, '未知记录种类');
  const allFeature = `timeline.${type}.read.all`;
  const mineFeature = `record.${type}.read.mine`;
  // type=all 时按各类型开关取并集；指定类型时沿用该类型的读写开关
  const canAll = ctx.perm.canViewAll && (type === 'all'
    ? RECORD_TYPE_KEYS.some(key => featureEnabled(user, ctx.project, `timeline.${key}.read.all`))
    : featureEnabled(user, ctx.project, allFeature));
  const canMine = ctx.perm.writable.length > 0 && (type === 'all'
    ? RECORD_TYPE_KEYS.some(key => featureEnabled(user, ctx.project, `record.${key}.read.mine`))
    : featureEnabled(user, ctx.project, mineFeature));
  if (!canAll && !canMine) return fail(res, 403, '功能未开放或无权查看记录');
  const base = canAll
    ? (type === 'all'
      ? db.prepare('SELECT * FROM records WHERE project_code = ?').all(ctx.project.code)
      : db.prepare('SELECT * FROM records WHERE project_code = ? AND type = ?').all(ctx.project.code, type))
    : (type === 'all'
      ? db.prepare('SELECT * FROM records WHERE project_code = ? AND author_id = ?').all(ctx.project.code, user.id)
      : db.prepare('SELECT * FROM records WHERE project_code = ? AND type = ? AND author_id = ?').all(ctx.project.code, type, user.id));
  const readableAllTypes = new Set(RECORD_TYPE_KEYS.filter(key =>
    ctx.perm.canViewAll && featureEnabled(user, ctx.project, `timeline.${key}.read.all`)));
  const readableMineTypes = new Set(RECORD_TYPE_KEYS.filter(key =>
    ctx.perm.writable.length > 0 && featureEnabled(user, ctx.project, `record.${key}.read.mine`)));
  const scopedBase = base.filter(record =>
    readableAllTypes.has(record.type) || (readableMineTypes.has(record.type) && record.author_id === user.id));

  const section = String(req.query.section || '').trim();
  const taskId = String(req.query.taskId || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();
  const from = String(req.query.from || '').trim();
  const to = String(req.query.to || '').trim();
  const mine = String(req.query.mine || '') === '1';
  const tag = String(req.query.tag || '').trim();
  const order = String(req.query.order || 'asc') === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 50));

  let rows = scopedBase;
  if (mine) rows = rows.filter(record => record.author_id === user.id);
  if (section) rows = rows.filter(record => record.section === section);
  if (taskId) rows = rows.filter(record => String(record.task_id || '') === taskId);
  if (from) rows = rows.filter(record => record.created_at.slice(0, 10) >= from);
  if (to) rows = rows.filter(record => record.created_at.slice(0, 10) <= to);
  if (q) rows = rows.filter(record => `${record.content} ${record.author_name}`.toLowerCase().includes(q));
  if (tag) rows = rows.filter(record => JSON.parse(record.tags || '[]').includes(tag));
  rows = [...rows].sort((a, b) => order === 'desc'
    ? b.created_at.localeCompare(a.created_at)
    : a.created_at.localeCompare(b.created_at));

  const total = rows.length;
  const start = (page - 1) * pageSize;
  res.json({
    records: rows.slice(start, start + pageSize).map(recordView),
    total,
    page,
    pageSize,
    canViewAll: canAll,
    writable: ctx.perm.writable
  });
});

// 新增记录（每次提交一条），可选关联本项目的一个 techexcel 任务
app.post('/api/records', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const { projectCode, section, content = '', images = [], type = 'product_feature', taskId = null, tags = [], standardRefs = [] } = req.body || {};
  const ctx = withProject(user, projectCode, res); if (!ctx) return;
  if (!SECTION_KEYS.includes(section)) return fail(res, 400, '未知板块');
  if (!RECORD_TYPE_KEYS.includes(type)) return fail(res, 400, '未知记录种类');
  const directWrite = ctx.perm.writable.includes(section);
  const appendWrite = type === 'product_feature' && ctx.perm.canAppend;
  if (!directWrite && !appendWrite) return fail(res, 403, '无权在该板块填写');
  const featureKey = directWrite ? `record.${type}.write` : 'timeline.product_feature.append';
  if (!featureOrFail(user, ctx.project, featureKey, res)) return;

  const existingId = idempotentResource(req, user, 'records.create');
  if (existingId) {
    const existing = db.prepare('SELECT * FROM records WHERE id = ?').get(existingId);
    if (existing) return res.json(recordView(existing));
  }

  try {
    const task = resolveTask(ctx.project.code, taskId);
    const cleanTags = normalizeTags(tags);
    const cleanStandardRefs = normalizeStandardRefs(standardRefs);
    const cleanImages = prepareRecordImages(user, images);
    const text = validateRecordContent(content, cleanImages);
    const t = now();
    const info = db.prepare(`INSERT INTO records
      (project_code, section, type, content, images, author_id, author_name, created_at, updated_at, task_id, source, tags, standard_refs)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'web', ?, ?)`)
      .run(ctx.project.code, section, type, text, JSON.stringify(cleanImages), user.id, user.name, t, t, task ? task.techexcel_bug_id : null, JSON.stringify(cleanTags), JSON.stringify(cleanStandardRefs));
    const recordId = Number(info.lastInsertRowid);
    bindRecordImages(recordId, cleanImages);
    saveIdempotency(req, user, 'records.create', recordId);
    writeAudit(user.id, 'record.create', 'record', recordId, { projectCode: ctx.project.code, section, type, taskId: task?.techexcel_bug_id || null, tags: cleanTags, standardRefs: cleanStandardRefs });
    res.status(201).json(recordView(db.prepare('SELECT * FROM records WHERE id = ?').get(recordId)));
  } catch (e) { fail(res, 400, e.message); }
});

// 编辑自己的记录（保持同一条）
app.put('/api/records/:id', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const id = Number(req.params.id);
  const old = db.prepare('SELECT * FROM records WHERE id = ?').get(id);
  if (!old) return fail(res, 404, '记录不存在');
  if (old.author_id !== user.id) return fail(res, 403, '只能编辑自己提交的记录');
  const ctx = withProject(user, old.project_code, res); if (!ctx) return;
  const directWrite = ctx.perm.writable.includes(old.section);
  const appendWrite = old.type === 'product_feature' && ctx.perm.canAppend;
  if (!directWrite && !appendWrite) return fail(res, 403, '当前已无该板块写入权限');
  const featureKey = directWrite ? `record.${old.type}.write` : 'timeline.product_feature.append';
  if (!featureOrFail(user, ctx.project, featureKey, res)) return;
  const { content = '', images = [], taskId, tags, standardRefs } = req.body || {};
  try {
    const task = taskId === undefined ? { keep: true } : resolveTask(old.project_code, taskId);
    const cleanTags = tags === undefined ? JSON.parse(old.tags || '[]') : normalizeTags(tags);
    const cleanStandardRefs = standardRefs === undefined
      ? JSON.parse(old.standard_refs || '[]')
      : normalizeStandardRefs(standardRefs, { allowRefs: JSON.parse(old.standard_refs || '[]') });
    const cleanImages = prepareRecordImages(user, images, old);
    const text = validateRecordContent(content, cleanImages);
    const nextTaskId = task === null ? null : (task.keep ? old.task_id : task.techexcel_bug_id);
    db.prepare('UPDATE records SET content = ?, images = ?, updated_at = ?, task_id = ?, tags = ?, standard_refs = ? WHERE id = ?')
      .run(text, JSON.stringify(cleanImages), now(), nextTaskId, JSON.stringify(cleanTags), JSON.stringify(cleanStandardRefs), id);
    bindRecordImages(id, cleanImages);
    const oldImages = JSON.parse(old.images || '[]');
    deleteImages(oldImages.filter(url => !cleanImages.includes(url)));
    writeAudit(user.id, 'record.update', 'record', id, { projectCode: old.project_code, section: old.section, taskId: nextTaskId });
    res.json(recordView(db.prepare('SELECT * FROM records WHERE id = ?').get(id)));
  } catch (e) { fail(res, 400, e.message); }
});

// 删除记录并同步删除图片
app.delete('/api/records/:id', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const id = Number(req.params.id);
  const old = db.prepare('SELECT * FROM records WHERE id = ?').get(id);
  if (!old) return fail(res, 404, '记录不存在');
  if (old.author_id !== user.id) return fail(res, 403, '只能删除自己提交的记录');
  const ctx = withProject(user, old.project_code, res); if (!ctx) return;
  const directWrite = ctx.perm.writable.includes(old.section);
  const appendWrite = old.type === 'product_feature' && ctx.perm.canAppend;
  if (!directWrite && !appendWrite) return fail(res, 403, '当前已无该板块写入权限');
  const featureKey = directWrite ? `record.${old.type}.write` : 'timeline.product_feature.append';
  if (!featureOrFail(user, ctx.project, featureKey, res)) return;
  db.prepare('DELETE FROM records WHERE id = ?').run(id);
  deleteImages(JSON.parse(old.images || '[]'));
  writeAudit(user.id, 'record.delete', 'record', id, { projectCode: old.project_code, section: old.section });
  res.json({ ok: true });
});

// 表格链接登记（KB-21）：滚动跟进信息留在表格，平台只登记链接与负责人
const canEditSpreadLinks = (user, perm) => user.isAdmin || perm.writable.length > 0 || perm.canAppend;

app.get('/api/projects/:code/spread-links', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const ctx = withProject(user, req.params.code, res); if (!ctx) return;
  const links = db.prepare('SELECT * FROM spread_links WHERE project_code = ? ORDER BY created_at DESC').all(ctx.project.code)
    .map(link => ({
      ...link,
      owner_name: link.owner_id
        ? db.prepare('SELECT display_name FROM local_users WHERE id = ?').get(link.owner_id)?.display_name || ''
        : ''
    }));
  res.json({ links, editable: canEditSpreadLinks(user, ctx.perm) });
});

function validateSpreadLink(body) {
  const name = String(body?.name || '').trim();
  const url = String(body?.url || '').trim();
  if (!name || name.length > 100) throw new Error('表格名称不能为空，且不超过 100 字');
  if (!/^https?:\/\//i.test(url) || url.length > 500) throw new Error('请填写有效的 http/https 链接');
  const ownerId = String(body?.ownerId || '').trim() || null;
  if (ownerId && !db.prepare("SELECT id FROM local_users WHERE id = ? AND status = 'active'").get(ownerId)) {
    throw new Error('负责人不是平台用户');
  }
  const note = String(body?.note || '').trim();
  if (note.length > 200) throw new Error('备注不超过 200 字');
  return { name, url, ownerId, note };
}

app.post('/api/projects/:code/spread-links', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const ctx = withProject(user, req.params.code, res); if (!ctx) return;
  if (!canEditSpreadLinks(user, ctx.perm)) return fail(res, 403, '无权登记表格链接');
  try {
    const valid = validateSpreadLink(req.body);
    const t = now();
    const info = db.prepare(`INSERT INTO spread_links(project_code, name, url, owner_id, note, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ctx.project.code, valid.name, valid.url, valid.ownerId, valid.note, user.id, t, t);
    const id = Number(info.lastInsertRowid);
    writeAudit(user.id, 'spread_link.create', 'spread_link', id, { projectCode: ctx.project.code, name: valid.name, url: valid.url });
    res.status(201).json(db.prepare('SELECT * FROM spread_links WHERE id = ?').get(id));
  } catch (e) { fail(res, 400, e.message); }
});

app.put('/api/spread-links/:id', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const old = db.prepare('SELECT * FROM spread_links WHERE id = ?').get(Number(req.params.id));
  if (!old) return fail(res, 404, '表格链接不存在');
  const ctx = withProject(user, old.project_code, res); if (!ctx) return;
  if (!canEditSpreadLinks(user, ctx.perm)) return fail(res, 403, '无权编辑表格链接');
  try {
    const valid = validateSpreadLink(req.body);
    db.prepare('UPDATE spread_links SET name = ?, url = ?, owner_id = ?, note = ?, updated_at = ? WHERE id = ?')
      .run(valid.name, valid.url, valid.ownerId, valid.note, now(), old.id);
    writeAudit(user.id, 'spread_link.update', 'spread_link', old.id, { projectCode: old.project_code });
    res.json(db.prepare('SELECT * FROM spread_links WHERE id = ?').get(old.id));
  } catch (e) { fail(res, 400, e.message); }
});

app.delete('/api/spread-links/:id', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const old = db.prepare('SELECT * FROM spread_links WHERE id = ?').get(Number(req.params.id));
  if (!old) return fail(res, 404, '表格链接不存在');
  const ctx = withProject(user, old.project_code, res); if (!ctx) return;
  if (!canEditSpreadLinks(user, ctx.perm)) return fail(res, 403, '无权删除表格链接');
  db.prepare('DELETE FROM spread_links WHERE id = ?').run(old.id);
  writeAudit(user.id, 'spread_link.delete', 'spread_link', old.id, { projectCode: old.project_code });
  res.json({ ok: true });
});

// 截图粘贴上传：先登记 pending 资产，保存记录时再绑定
app.post('/api/images', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const data = req.body?.data || '';
  const m = /^data:image\/(png|jpeg|jpg|gif|webp|bmp);base64,(.+)$/s.exec(data);
  if (!m) return fail(res, 400, '仅支持图片 dataURL');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > 20 * 1024 * 1024) return fail(res, 400, '图片为空或超过 20MB');
  if (!matchesMagic(ext, buf)) return fail(res, 400, '图片内容与格式不一致');
  const token = crypto.randomUUID();
  const filename = `${crypto.randomUUID()}.${ext}`;
  const url = `/uploads/${filename}`;
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  try {
    fs.writeFileSync(path.join(UPLOAD_DIR, filename), buf);
    db.prepare(`INSERT INTO image_assets(token, path, uploader_id, status, record_id, created_at, expires_at)
      VALUES (?, ?, ?, 'pending', NULL, ?, ?)`).run(token, url, user.id, now(), expiresAt);
    res.status(201).json({ path: url, token, expiresAt });
  } catch (e) {
    try { fs.unlinkSync(path.join(UPLOAD_DIR, filename)); } catch { /* ignore */ }
    fail(res, 500, `图片保存失败：${e.message}`);
  }
});

app.delete('/api/images/:token', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const asset = db.prepare('SELECT * FROM image_assets WHERE token = ?').get(req.params.token);
  if (!asset) return fail(res, 404, '图片不存在');
  if (asset.uploader_id !== user.id) return fail(res, 403, '只能移除自己上传的图片');
  if (asset.status !== 'pending') return fail(res, 409, '图片已绑定记录，请通过编辑记录移除');
  deleteImages([asset.path]);
  res.json({ ok: true });
});

// 报告：查看与生成分别校验资格和功能开关
app.get('/api/reports', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const ctx = withProject(user, req.query.projectCode, res); if (!ctx) return;
  if (!ctx.perm.canViewReports) return fail(res, 403, '无报告查看权限');
  if (!featureOrFail(user, ctx.project, 'report.view', res)) return;
  const rows = db.prepare('SELECT * FROM reports WHERE project_code = ? ORDER BY created_at DESC').all(ctx.project.code);
  res.json({ reports: rows });
});

app.get('/api/reports/:id', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(Number(req.params.id));
  if (!report) return fail(res, 404, '报告不存在');
  const ctx = withProject(user, report.project_code, res); if (!ctx) return;
  if (!ctx.perm.canViewReports) return fail(res, 403, '无报告查看权限');
  if (!featureOrFail(user, ctx.project, 'report.view', res)) return;
  res.json(report);
});

app.post('/api/reports/generate', async (req, res) => {
  const user = await withUser(req, res); if (!user) return;
  const code = req.body?.projectCode;
  const ctx = withProject(user, code, res); if (!ctx) return;
  if (!ctx.perm.canGenerateReports) return fail(res, 403, '无报告生成权限');
  if (!featureOrFail(user, ctx.project, 'report.generate', res)) return;
  const existingId = idempotentResource(req, user, 'reports.generate');
  if (existingId) {
    const existing = db.prepare('SELECT * FROM reports WHERE id = ?').get(existingId);
    if (existing) return res.json(existing);
  }
  const visibleProjectCodes = new Set();
  for (const project of getProjects()) {
    if (project.code === ctx.project.code) {
      visibleProjectCodes.add(project.code);
      continue;
    }
    const perm = projectPermissions(user, project);
    if (user.isAdmin || (perm.canViewAll && featureEnabled(user, project, 'timeline.product_feature.read.all'))) {
      visibleProjectCodes.add(project.code);
    }
  }
  const all = db.prepare("SELECT * FROM records WHERE type = 'product_feature' ORDER BY created_at ASC")
    .all().filter(record => visibleProjectCodes.has(record.project_code)).map(rowToRecord);
  const current = all.filter(record => record.project_code === ctx.project.code);
  if (!current.length) return fail(res, 409, '本项目还没有产品特征记录，请先提交');
  const result = await generateReport(ctx.project, current, all);
  const inputProjectCount = new Set(all.map(record => record.project_code)).size;
  const info = db.prepare(`INSERT INTO reports
    (project_code, content, creator_id, creator_name, created_at, model, prompt_version, input_record_count, input_project_count, status, error_message)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(ctx.project.code, result.content, user.id, user.name, now(), result.model, result.promptVersion, all.length, inputProjectCount, result.status, result.errorMessage || '');
  const reportId = Number(info.lastInsertRowid);
  saveIdempotency(req, user, 'reports.generate', reportId);
  writeAudit(user.id, 'report.generate', 'report', reportId, { projectCode: ctx.project.code, status: result.status });
  res.status(201).json(db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId));
});

// 生产模式：由后端托管前端构建产物
registerStandardRoutes(app, { withUser, withAdmin, fail, writeAudit });
registerConclusionRoutes(app, { withUser, withProject, fail, writeAudit, featureEnabled });
registerOpenApiRoutes(app, { withUser, withAdmin, withProject, fail, writeAudit });

const DIST = path.join(ROOT, 'web', 'dist');
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get(/^(?!\/api\/|\/uploads\/).*/, (req, res) => res.sendFile(path.join(DIST, 'index.html')));
}

app.use((err, req, res, next) => {
  console.error('[server]', err);
  fail(res, 500, err.message || '服务器错误');
});

startDimensionSnapshotJob();

ensureLocalUserMigration()
  .then(() => syncLocalUsersFromCasdoor().catch(e => console.warn('[users] 启动时同步 Casdoor 用户失败:', e.message)))
  .then(() => app.listen(PORT, () => console.log(`API 已启动: http://localhost:${PORT}`)))
  .catch(err => {
    console.error('[migration] 本地用户迁移失败，服务未启动:', err);
    process.exit(1);
  });
