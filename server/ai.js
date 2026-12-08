import { SECTIONS } from './db.js';

const sectionLabel = (key) => SECTIONS.find(s => s.key === key)?.label || key;
const RISK_WORDS = ['风险', '问题', '难点', '待定', '不确定', '延期', '阻塞', '成本', '依赖', '缺口', '异常', '兼容', '安全', '缺料', '无法', '尚未', '不足', '超期', '变更'];
export const PROMPT_VERSION = 'risk-v2';

function sentences(text) {
  return String(text || '').split(/[\n。；;！!？?]/).map(s => s.trim()).filter(Boolean);
}

function mockReport(project, records, allRecords) {
  const bySection = {};
  for (const r of records) (bySection[r.section] ||= []).push(r);
  const otherProjects = new Set(allRecords.filter(r => r.project_code !== project.code).map(r => r.project_code));

  const lines = [];
  lines.push(`# ${project.name}（${project.code}）产品风险分析报告`);
  lines.push('');
  lines.push('> **生成方式：规则生成（AI 接口不可用）**');
  lines.push(`> 生成时间：${new Date().toLocaleString('zh-CN')} ｜ 数据源：产品特征（本项目 ${records.length} 条，全库 ${allRecords.length} 条 / ${otherProjects.size + 1} 个项目）`);
  lines.push('');
  lines.push('## 一、提交概况');
  lines.push('');
  lines.push('| 板块 | 记录数 | 最近提交 |');
  lines.push('| --- | ---: | --- |');
  for (const s of SECTIONS) {
    const list = bySection[s.key] || [];
    lines.push(`| ${s.label} | ${list.length} | ${list.length ? new Date(list[list.length - 1].created_at).toLocaleString('zh-CN') : '—'} |`);
  }
  lines.push('');

  const missing = SECTIONS.filter(s => !(bySection[s.key]?.length));
  lines.push('## 二、信息完整性风险');
  lines.push('');
  if (missing.length) {
    lines.push(`- **高**：${missing.map(s => s.label).join('、')}板块暂无产品特征记录，无法支撑该维度的风险判断。`);
  } else {
    lines.push('- 各板块均已有产品特征记录，信息覆盖完整。');
  }
  lines.push('');

  lines.push('## 三、已提交内容中的风险线索');
  lines.push('');
  let hit = 0;
  for (const s of SECTIONS) {
    for (const r of bySection[s.key] || []) {
      for (const sentence of sentences(r.content)) {
        if (RISK_WORDS.some(w => sentence.includes(w))) {
          hit++;
          lines.push(`- **${s.label}** · ${r.author_name} · ${new Date(r.created_at).toLocaleDateString('zh-CN')} · 记录 #${r.id}：${sentence}`);
        }
      }
    }
  }
  if (!hit) lines.push('- 当前提交内容中未识别到明确风险描述；建议各板块补充边界条件、依赖与不确定项。');
  lines.push('');

  lines.push('## 四、跨项目共性提示');
  lines.push('');
  const cross = new Map();
  for (const r of allRecords) {
    if (r.project_code === project.code) continue;
    for (const sentence of sentences(r.content)) {
      if (RISK_WORDS.some(w => sentence.includes(w))) {
        const k = sentence.slice(0, 40);
        cross.set(k, (cross.get(k) || 0) + 1);
      }
    }
  }
  const top = [...cross.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (top.length) for (const [text, count] of top) lines.push(`- 其他项目出现 ${count} 次相似表述：${text}…`);
  else lines.push('- 暂无可比的跨项目风险表述。');
  lines.push('');

  lines.push('## 五、建议动作');
  lines.push('');
  if (missing.length) lines.push(`1. 补充 ${missing.map(s => s.label).join('、')}板块的产品特征，重点记录接口、边界与约束。`);
  if (hit) lines.push('2. 对第三节风险线索逐条确认责任人、影响范围与关闭时间。');
  lines.push(`${hit ? '3' : '2'}. 结合跨项目共性问题，在评审中统一检查同类设计的处理方式。`);
  lines.push('');
  lines.push('---');
  lines.push('*本报告基于已提交的产品特征自动进行规则分析，仅作风险识别参考，不替代人工评审。*');
  return lines.join('\n');
}

function brief(records, includeAuthor) {
  return records.map(record => {
    const author = includeAuthor ? ` | ${record.author_name}` : '';
    return `- [记录 #${record.id} | 项目 ${record.project_code} | ${sectionLabel(record.section)}${author} | ${record.created_at}] ${record.content}`;
  }).join('\n');
}

function buildPrompt(project, records, allRecords) {
  const otherRecords = allRecords
    .filter(record => record.project_code !== project.code)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return `你是产品风险分析专家。请基于以下"产品特征"记录，为项目 ${project.name}（${project.code}）生成一份中文风险分析报告。\n\n` +
    `要求：1) 按信息完整性、已识别风险、跨项目共性、建议动作四部分输出；2) 每条结论必须引用具体记录 ID，格式为[记录 #ID]；3) 不得使用未提供的知识经验记录；4) 不得编造没有记录证据的结论；5) Markdown 格式。\n\n` +
    `【本项目产品特征】\n${brief(records, true) || '（无）'}\n\n【全库其他项目产品特征】\n${brief(otherRecords, false).slice(0, 12000) || '（无）'}`;
}

export async function generateReport(project, records, allRecords) {
  if (process.env.AI_API_URL) {
    try {
      const r = await fetch(process.env.AI_API_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(Number(process.env.AI_TIMEOUT_MS || 30000)),
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.AI_API_KEY ? { Authorization: `Bearer ${process.env.AI_API_KEY}` } : {})
        },
        body: JSON.stringify({
          model: process.env.AI_MODEL || 'deepseek-chat',
          messages: [
            { role: 'system', content: '你是产品风险分析专家，输出简洁、可追溯的中文Markdown报告。' },
            { role: 'user', content: buildPrompt(project, records, allRecords) }
          ],
          temperature: 0.3
        })
      });
      const data = await r.json();
      const text = data.choices?.[0]?.message?.content;
      if (text) {
        return {
          content: text,
          model: process.env.AI_MODEL || 'deepseek-chat',
          promptVersion: PROMPT_VERSION,
          status: 'success',
          errorMessage: ''
        };
      }
      console.error('[ai] 接口未返回内容:', JSON.stringify(data).slice(0, 500));
    } catch (e) { console.error('[ai] 调用失败，回退内置分析:', e.message); }
  }
  return {
    content: mockReport(project, records, allRecords),
    model: 'builtin-rules',
    promptVersion: PROMPT_VERSION,
    status: 'fallback',
    errorMessage: process.env.AI_API_URL ? 'AI 接口不可用，已回退规则分析' : '未配置 AI 接口，使用规则分析'
  };
}
