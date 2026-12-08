import crypto from 'node:crypto';
import { db, now } from './db.js';

const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');

export function getMcpTokenStatus(userId) {
  const row = db.prepare('SELECT token_hint, updated_at, last_used_at FROM mcp_tokens WHERE user_id = ?').get(String(userId));
  return { hasToken: !!row, tokenHint: row?.token_hint || '', updatedAt: row?.updated_at || null, lastUsedAt: row?.last_used_at || null };
}

export function issueMcpToken(userId) {
  const id = String(userId);
  const token = `prmcp_${crypto.randomBytes(32).toString('base64url')}`;
  const timestamp = now();
  db.prepare(`INSERT INTO mcp_tokens(user_id, token_hash, token_hint, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash, token_hint = excluded.token_hint,
      updated_at = excluded.updated_at, last_used_at = NULL`)
    .run(id, hashToken(token), token.slice(-6), timestamp, timestamp);
  return token;
}

export function resolveMcpBearer(req) {
  const matched = String(req.headers.authorization || '').match(/^Bearer\s+(prmcp_[A-Za-z0-9_-]+)$/i);
  if (!matched) return null;
  const row = db.prepare(`SELECT u.id, u.display_name AS name
    FROM mcp_tokens t JOIN local_users u ON u.id = t.user_id
    WHERE t.token_hash = ? AND u.status = 'active'`).get(hashToken(matched[1]));
  if (!row) return null;
  db.prepare('UPDATE mcp_tokens SET last_used_at = ? WHERE user_id = ?').run(now(), row.id);
  return { id: String(row.id), name: String(row.name), roles: [] };
}
