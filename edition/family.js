import { verify, languageCode } from '../evidence/contract.js';

const SUFFIX = { zh: '', en: '_EN' };

export function statementId(family, lang) {
  languageCode(lang);
  verify(typeof family === 'string' && /^[A-Z0-9][A-Z0-9_-]{0,44}$/.test(family),
    'family', '声明族编号须为大写编号');
  return family + SUFFIX[lang];
}

export function familyOfId(id) {
  return id.endsWith('_EN') ? id.slice(0, -3) : id;
}

export function languageOfId(id) {
  return id.endsWith('_EN') ? 'en' : 'zh';
}

export function familyMembers(data, family) {
  return Object.values(data.statements)
    .filter(statement => statement.family === family)
    .sort((a, b) => a.lang.localeCompare(b.lang));
}

export function familySummary(data, statement) {
  const members = familyMembers(data, statement.family);
  return {
    family: statement.family,
    lang: statement.lang,
    languages: members.map(member => ({
      id: member.id, lang: member.lang, state: member.state,
      release: member.published.at(-1)?.release ?? null,
    })),
  };
}

// 同一声明族的所有语言版本必须共用同一事实口径（指标、报告月、比较月、网点范围）。
export function ensureSharedSelection(data, family, selection, exceptId = null) {
  for (const member of familyMembers(data, family)) {
    if (member.id === exceptId) continue;
    verify(JSON.stringify(member.selection) === JSON.stringify(selection),
      'family-scope', '同一指标的各语言版本必须使用相同事实口径', 409);
  }
}
