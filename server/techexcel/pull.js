// 拉取层：只把源数据读进来，不做业务判断。
// 当前读取 IT 侧导出的 CSV；将来若改为 API 或数据库直读，只在这里新增读取器。
import fs from 'node:fs';
import { SOURCE_COLUMN_KEYS, inspectHeader } from './schema.js';

const UTF8 = new TextDecoder('utf-8', { fatal: true });

export function decodeSource(buffer) {
  try {
    return UTF8.decode(buffer).replace(/^\uFEFF/, '');
  } catch {
    throw new Error('源文件不是有效的 UTF-8 编码，请用 UTF-8（带不带 BOM 均可）另存后重试');
  }
}

// 支持双引号包裹、字段内逗号/换行、"" 转义和 CRLF 换行。
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
    else if (ch === '\r') { /* CRLF 的 CR 丢弃 */ }
    else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(cells => cells.some(cell => String(cell).trim() !== ''));
}

export function readSource({ file, buffer, fileName }) {
  if (Buffer.isBuffer(buffer) && buffer.length) {
    return { buffer, name: fileName || 'upload.csv' };
  }
  if (!file) throw new Error('请提供 techexcel 导出文件');
  const bufferFromFile = fs.readFileSync(file);
  if (!bufferFromFile.length) throw new Error('源文件为空');
  return { buffer: bufferFromFile, name: fileName || file };
}

export function pull({ file, buffer, fileName } = {}) {
  const source = readSource({ file, buffer, fileName });
  const text = decodeSource(source.buffer);
  const table = parseCsv(text);
  if (!table.length) throw new Error('源文件没有内容');

  const header = table[0].map(cell => String(cell).trim());
  const { missing, extra } = inspectHeader(header);
  if (missing.length) throw new Error(`源文件缺少必需列：${missing.join('、')}`);

  const positions = new Map(header.map((key, index) => [key, index]));
  const rows = [];
  const rawRows = [];
  for (let i = 1; i < table.length; i++) {
    const cells = table[i];
    const raw = {};
    for (let column = 0; column < header.length; column++) {
      const key = header[column];
      if (key) raw[key] = String(cells[column] ?? '');
    }
    rawRows.push({ rowNumber: i + 1, raw });
    const row = {};
    for (const key of SOURCE_COLUMN_KEYS) {
      const index = positions.get(key);
      row[key] = index === undefined ? '' : String(cells[index] ?? '');
    }
    rows.push(row);
  }
  return { name: source.name, buffer: source.buffer, header, extraColumns: extra, rows, rawRows };
}
