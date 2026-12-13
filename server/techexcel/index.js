// 对外入口：编排 拉取 → 清洗 → 重构 → 落地。
// 源数据结构固定在 schema.js，业务规则在 rules.js，这里只做流程与留痕。
import { db } from '../db.js';
import { pull } from './pull.js';
import { cleanRows } from './clean.js';
import { preprocessRows, PREPROCESS_VERSION } from './preprocess.js';
import { reshapeRows } from './reshape.js';
import { loadRules, rulesVersion } from './rules.js';
import { fileSha256, findDuplicateRun, startRun, finishRun, loadImport, saveUnmatchedNames, savePreprocessRows } from './load.js';

function loadMappingSources() {
  const users = db.prepare('SELECT id, display_name, status FROM local_users').all();
  const aliases = db.prepare("SELECT raw_name, user_id FROM name_aliases WHERE source = 'techexcel'").all();
  return { users, aliases };
}

export async function runImport({ file, buffer, fileName, force = false, dryRun = false, actorId = '' } = {}) {
  const rules = loadRules();
  const version = rulesVersion();
  const pulled = pull({ file, buffer, fileName });
  const sha256 = fileSha256(pulled.buffer);

  // 同一文件（哈希相同）默认不重复导入；规则调整后可用 force 重放核对。
  if (!dryRun && !force) {
    const duplicate = findDuplicateRun(sha256);
    if (duplicate) {
      return {
        duplicated: true,
        runId: duplicate.id,
        file: pulled.name,
        sha256,
        rulesVersion: version,
        finishedAt: duplicate.finished_at,
        projectInserted: duplicate.project_inserted || 0,
        projectUpdated: duplicate.project_updated || 0,
        preprocessVersion: duplicate.preprocess_version || PREPROCESS_VERSION,
        message: '该文件已导入过（SHA-256 相同），未重复写入；如需用调整后的规则重放，请选择强制导入'
      };
    }
  }

  const runId = dryRun ? null : startRun({
    fileName: pulled.name,
    sha256,
    rulesVersion: version,
    preprocessVersion: PREPROCESS_VERSION,
    actorId
  });
  try {
    const preprocessed = preprocessRows(pulled.rawRows || pulled.rows, rules);
    const cleaned = cleanRows(preprocessed.rows, rules);
    const mapping = loadMappingSources();
    const reshaped = reshapeRows(cleaned.rows, { rules, ...mapping });
    const preprocessSkipped = preprocessed.auditRows
      .filter(row => row.status === 'rejected')
      .map(row => ({ rowNumber: row.rowNumber, reason: 'preprocess_error', errors: row.errors }));
    const skipped = [...preprocessSkipped, ...reshaped.skipped];
    const summary = {
      duplicated: false,
      dryRun,
      file: pulled.name,
      sha256,
      rulesVersion: version,
      preprocessVersion: PREPROCESS_VERSION,
      sourceColumns: pulled.header,
      extraColumns: pulled.extraColumns,
      preprocessStats: preprocessed.stats,
      cleanStats: cleaned.stats,
      projects: reshaped.projects.length,
      tasks: reshaped.tasks.length,
      skipped,
      unmatchedAssignees: reshaped.unmatchedAssignees
    };
    if (dryRun) return summary;
    savePreprocessRows(runId, preprocessed.auditRows);
    const result = loadImport({ projects: reshaped.projects, tasks: reshaped.tasks, runId });
    const aliasesAdded = saveUnmatchedNames(reshaped.unmatchedAssignees);
    finishRun(runId, {
      inserted: result.inserted,
      updated: result.updated,
      projectInserted: result.projectInserted,
      projectUpdated: result.projectUpdated,
      skipped: skipped.length,
      unmatched: reshaped.unmatchedAssignees
    });
    return {
      ...summary,
      runId,
      inserted: result.inserted,
      updated: result.updated,
      projectInserted: result.projectInserted,
      projectUpdated: result.projectUpdated,
      skippedCount: skipped.length,
      aliasesAdded
    };
  } catch (e) {
    finishRun(runId, { errors: [{ message: e.message }], status: 'failed' });
    throw e;
  }
}
