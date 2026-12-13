// Notes are advisory. A fluent translation can express these meanings implicitly.
const meanings = [
  ['เกือบ / แทบจะ', /\b(?:almost|nearly|почти)\b|почти|差点|差點|险些|もう少しで|뻔했/iu, /เกือบ|แทบ|อีกนิด/],
  ['ยังไม่', /\bnot yet\b|\b(?:haven't|hasn't|hadn't)\b.*\byet\b|ещ[её] не|还没|還沒|まだ.{0,15}(?:ない|ません)|아직.{0,12}(?:안|못|않)/iu, /ยัง|ไม่ได้.*เลย/],
  ['วันหรือเวลา', /\byesterday\b|昨日|昨天|어제|вчера/iu, /เมื่อวาน|วานนี้|วันก่อน/],
  ['วันหรือเวลา', /\btomorrow\b|明日|明天|내일|завтра/iu, /พรุ่งนี้|วันรุ่งขึ้น|วันถัดไป/],
  ['คำปฏิเสธ', /\b(?:not|never|cannot|no longer)\b|n['’]t\b|(?:^|\s)не\s|没有|沒有|不能|하지 않|ないよ/iu, /ไม่|ไม่ได้|ยัง|ห้าม|อย่า|หมด|เลิก|ไร้|เปล่า|มิ|ปราศจาก/]
];

export const roles = { auto: 'ดูตามบริบท', speech: 'บทพูด', thought: 'ความคิด', narration: 'คำบรรยาย', sfx: 'เสียงประกอบ', sign: 'ป้ายหรือข้อความในฉาก' };

export function meaningChecks(source = '', thai = '') {
  if (!source || !thai) return [];
  const notes = meanings.filter(([, from, to]) => from.test(source) && !to.test(thai)).map(([label]) => label);
  const numbers = s => (s.replace(/[๐-๙]/g, d => String('๐๑๒๓๔๕๖๗๘๙'.indexOf(d))).replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1').match(/\d+(?:\.\d+)?/g) || []).sort();
  const a = numbers(source), b = numbers(thai);
  if (a.length && b.length && a.join('|') !== b.join('|')) notes.push('จำนวนหรือตัวเลข');
  if (a.length && !b.length && !/ศูนย์|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน|ครึ่ง|ครั้งเดียว/.test(thai)) notes.push('จำนวนหรือตัวเลข');
  if ((/\bI (?:helped|saved|called|hit) you\b/i.test(source) && /(?:คุณ|เธอ|นาย|แก)(?:ช่วย|โทรหา|ตี)(?:ฉัน|ผม)/.test(thai)) ||
      (/\byou (?:helped|saved|called|hit) me\b/i.test(source) && /(?:ฉัน|ผม)(?:ช่วย|โทรหา|ตี)(?:คุณ|เธอ|นาย|แก)/.test(thai))) notes.push('ผู้กระทำและผู้รับการกระทำ');
  return notes;
}

export function voiceNotes(pairs) {
  return pairs.map(p => `Voice only if identified: ${p.speaker} → ${p.listener}: ${p.register || 'previous dialogue: ' + p.sample}`);
}

export function sceneLine(b) {
  return [b.role && b.role !== 'auto' ? roles[b.role] : b.shape === 'transparent' ? 'ข้อความนอกกรอบ' : '',
    b.speaker ? b.speaker + (b.listener ? ' → ' + b.listener : '') : '', b.original].filter(Boolean).join(' · ');
}

export function nearbyContext(lines, start, end, history, voices) {
  const relevant = lines.slice(Math.max(0, start - 1), end + 3);
  const named = voices.filter(p => relevant.some(b => b.speaker === p.speaker && b.listener === p.listener));
  const mentioned = voices.filter(p => !named.includes(p) && relevant.some(b => b.original?.includes(p.speaker) || b.original?.includes(p.listener)));
  const pairs = [...named, ...mentioned, ...voices.filter(p => !named.includes(p) && !mentioned.includes(p))].slice(0, 3);
  return [...history.slice(-2), ...lines.slice(Math.max(0, start - 1), start).map(b => 'Before: ' + sceneLine(b)),
    ...lines.slice(end + 1, end + 3).map(b => 'After: ' + sceneLine(b)), ...voiceNotes(pairs),
    'Read the whole exchange. Omit unclear pronouns. Preserve who did what, negation, timing and numbers. Render captions and sounds by function.'].slice(-8);
}

export function readingOrder(bubbles, rtl) {
  const pending = [...bubbles].sort((a,b) => a.ymin - b.ymin);
  const ordered = [];
  for (let i = 0; i < pending.length;) {
    const first = pending[i++];
    const row = [first];
    const band = Math.min(30, (first.ymax - first.ymin) / 2);
    while (i < pending.length && pending[i].ymin - first.ymin < band) row.push(pending[i++]);
    row.sort((a,b) => rtl ? b.xmax - a.xmax : a.xmin - b.xmin);
    ordered.push(...row);
  }
  return ordered;
}

export function preservePreviousReadings(next, previous) {
  for (const b of next) {
    if (!b.original) continue;
    const old = previous.find(p => p.original === b.original && p.xmin < b.xmax && p.xmax > b.xmin &&
      p.ymin < b.ymax && p.ymax > b.ymin);
    if (!old) continue;
    if (old.thai && old.thai !== b.thai) b.previousThai = old.thai;
    else if (old.previousThai) b.previousThai = old.previousThai;
  }
}

export function applySavedName(b, source, target) {
  if (!b.original || !b.thai || !b.original.includes(source)) return false;
  let text = b.thai;
  if (b.original.trim() === source) text = target;
  else if (/[a-z]/i.test(source)) {
    const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp('(?<![A-Za-z0-9])' + escaped + '(?![A-Za-z0-9])', 'g'), () => target);
  }
  if (text === b.thai) return false;
  b.previousThai = b.thai;
  b.thai = text;
  return true;
}
