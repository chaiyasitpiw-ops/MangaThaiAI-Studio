// Shared by the PWA and the translation Worker. Keep this module DOM-free.
// Glossary matching that tolerates Korean particles, Japanese honorifics,
// Traditional/Simplified Chinese variants, letter case and listed aliases.

const TRAD = '師門俠內輕點輩當靈築嬰煉練寶藥長監宮殺偵證場飛獵機戰劍氣龍鳳國華雲風陳張劉楊趙黃吳葉蕭東這個們說會來時對學經驗級術統總員醫護斷戲獸陣體傳歲萬與廢兒難後聖魔殿顏劃車軍隊將帥島鄉鬥擊衛營尋蘭韓羅齊雙寧謝鄭馮聶燕歐陽馬賈鍾錢孫';
const SIMP = '师门侠内轻点辈当灵筑婴炼练宝药长监宫杀侦证场飞猎机战剑气龙凤国华云风陈张刘杨赵黄吴叶萧东这个们说会来时对学经验级术统总员医护断戏兽阵体传岁万与废儿难后圣魔殿颜划车军队将帅岛乡斗击卫营寻兰韩罗齐双宁谢郑冯聂燕欧阳马贾钟钱孙';
const T2S = new Map([...TRAD].map((c, i) => [c, SIMP[i]]));

const KR_PARTICLE = /(?:이는|이가|이도|이랑|한테|에게|께서|님|은|는|이|가|을|를|야|아|의|도|랑)$/u;
const JP_HONORIFIC = /(?:さん|くん|君|ちゃん|様|さま|先輩|せんぱい|殿|どの|氏)$/u;

export function simplifyHan(text = '') {
  let out = '';
  for (const c of String(text)) out += T2S.get(c) || c;
  return out;
}

export function normalizeForMatch(text = '') {
  return simplifyHan(String(text).normalize('NFC')).toLowerCase().replace(/\s+/g, ' ').trim();
}

// Exact spellings the reader typed, split on | so one entry can carry aliases.
export function termSources(term) {
  return String(term?.source || '').split(/\s*[|｜]\s*/u).map(s => s.trim()).filter(Boolean);
}

// Looser forms used only to decide relevance, never to rewrite source text.
export function termStems(term) {
  const stems = new Set();
  for (const source of termSources(term)) {
    const s = normalizeForMatch(source);
    stems.add(s);
    if (/[가-힣]/u.test(s)) {
      const stem = s.replace(KR_PARTICLE, '');
      if (stem.length >= 2) stems.add(stem);
    }
    if (/[ぁ-ゖァ-ヺ一-龯]/u.test(s)) {
      const stem = s.replace(JP_HONORIFIC, '');
      if (stem.length >= 1 && stem !== s) stems.add(stem);
    }
  }
  return [...stems].filter(Boolean);
}

function latinBoundary(stem) {
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![a-z0-9\\u00c0-\\u024f])' + escaped + '(?![a-z0-9\\u00c0-\\u024f])', 'iu');
}

export function termInText(term, text) {
  const hay = normalizeForMatch(text);
  if (!hay) return false;
  return termStems(term).some(stem => /^[a-z0-9\u00c0-\u024f\s'’.-]+$/iu.test(stem)
    ? latinBoundary(stem).test(hay) : hay.includes(stem));
}

export function targetInThai(term, thai) {
  const out = String(thai || '');
  return String(term?.target || term?.thai || '').split('/').map(t => t.trim()).filter(Boolean).some(t => out.includes(t));
}

export function relevantTerms(glossary, text) {
  return (Array.isArray(glossary) ? glossary : []).filter(term =>
    typeof term?.source === 'string' && typeof term?.target === 'string' && term.source && term.target &&
    (!text || termInText(term, text) || String(text).includes(term.target)));
}

// A whole bubble that is exactly one glossary spelling (case and script variants allowed).
export function exactTerm(glossary, text) {
  const value = normalizeForMatch(text).replace(/[!！?？.。…~〜]+$/u, '');
  if (!value) return null;
  return (Array.isArray(glossary) ? glossary : []).find(term => term?.target &&
    termSources(term).some(source => normalizeForMatch(source) === value)) || null;
}
