import { languageWarnings } from './language-review.js';
// Notes are advisory. A fluent translation can express these meanings implicitly.
const meanings = [
  ['เกือบ / แทบจะ', /\b(?:almost|nearly|почти)\b|почти|差点|差點|险些|もう少しで|뻔했/iu, /เกือบ|แทบ|อีกนิด/],
  ['ยังไม่', /\bnot yet\b|\b(?:haven't|hasn't|hadn't)\b.*\byet\b|ещ[её] не|还没|還沒|まだ.{0,15}(?:ない|ません)|아직.{0,12}(?:안|못|않)/iu, /ยัง|ไม่ได้.*เลย/],
  ['วันหรือเวลา', /\byesterday\b|昨日|昨天|어제|вчера|\bayer\b|ontem|kemarin|hôm qua|\bhier\b|gestern/iu, /เมื่อวาน|วานนี้|วันก่อน/],
  ['วันหรือเวลา', /\btomorrow\b|明日|明天|내일|завтра|mañana|amanhã|besok|ngày mai|demain|morgen/iu, /พรุ่งนี้|วันรุ่งขึ้น|วันถัดไป/],
  ['เงื่อนไข', /\b(?:if|unless|wenn|jika)\b|もし|如果|만약|если|nếu/iu, /ถ้า|หาก|เว้นแต่|ยกเว้น|สมมติ|เมื่อ|ก็ต่อเมื่อ/],
  ['ความเป็นไปได้', /\b(?:maybe|perhaps|might|possibly|vielleicht|talvez|peut-être|mungkin)\b|quizás|かもしれ|可能|어쩌면|может быть|có thể/iu, /อาจ|บางที|คง|น่าจะ|เป็นไปได้|มั้ง/],
  ['ปฏิเสธซ้อน', /not (?:impossible|uncommon)|cannot not|ないわけではない|不是不|не могу не|no es imposible/iu, /ไม่ใช่|ใช่ว่า|ไม่ได้แปลว่า|พอเป็นไปได้|เป็นไปได้อยู่|อด.+ไม่ได้|ต้อง/],
  ['คำปฏิเสธ', /\b(?:not|never|cannot|no longer)\b|n['’]t\b|(?:^|\s)не\s|没有|沒有|不能|하지 않|ないよ|ません|(?:^|\s)(?:no|não|tidak|không|nicht|pas)\s/iu, /ไม่|ไม่ได้|ยัง|ห้าม|อย่า|หมด|เลิก|ไร้|เปล่า|มิ|ปราศจาก/]
];

export const roles = { auto: 'ดูตามบริบท', speech: 'บทพูด', thought: 'ความคิด', narration: 'คำบรรยาย', sfx: 'เสียงประกอบ', sign: 'ป้ายหรือข้อความในฉาก' };

export function meaningChecks(source = '', thai = '') {
  if (!source || !thai) return [];
  const notes = meanings.filter(([, from, to]) => from.test(source) && !to.test(thai)).map(([label]) => label);
  return [...notes, ...languageWarnings(source, thai)];
}

// Only explicit, series-scoped preferences may change Thai endings.
export function speakerVoice(series, speaker) {
  const name = speaker?.trim();
  if (!name || /^(?:unknown|null|speaker|auto|ไม่ทราบ)$/i.test(name)) return 'auto';
  return series?.speakerVoices?.find(v => v.name === name)?.voice || 'auto';
}

export function applySpeakerVoice(series, b) {
  const text = b.thai || '';
  if (!['auto', 'speech', undefined].includes(b.role) || /["“”「」]/.test(text)) return text;
  const voice = speakerVoice(series, b.speaker);
  if (voice === 'male') {
    return text.replace(/^ดิฉัน/, 'ผม').replace(/(?:ค่ะ|คะ)(?=[!?！？.…\s]*$)/u, 'ครับ');
  }
  if (voice === 'female') {
    const line = text.replace(/^ผม(?=จะ|อยาก|คิดว่า|ขอ|รู้สึก|ต้อง|ไม่อยาก|ชอบ|รัก|เป็นคน)/, 'ฉัน');
    return line.replace(/ครับ(?=[!?！？.…\s]*$)/u, (_, index) =>
      /(?:นะ|ไหม|มั้ย|เหรอ|หรือ|เปล่า|อะไร|ทำไม|ใคร|ไหน|ยังไง|เมื่อไร|เมื่อไหร่)$/.test(line.slice(0,index))
      || /[?？]/.test(line.slice(index)) ? 'คะ' : 'ค่ะ');
  }
  return text;
}

export function voiceNotes(pairs) {
  return pairs.map(p => `Voice only if identified: ${p.speaker} → ${p.listener}${p.mood ? ' ('+p.mood+')' : ''}: ${p.register || 'previous dialogue: ' + p.sample}`);
}

export function sceneLine(b) {
  return [b.role && b.role !== 'auto' ? roles[b.role] : b.shape === 'transparent' ? 'ข้อความนอกกรอบ' : '',
    b.speaker ? b.speaker + (b.listener ? ' → ' + b.listener : '') : '', b.mood, b.original].filter(Boolean).join(' · ');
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
