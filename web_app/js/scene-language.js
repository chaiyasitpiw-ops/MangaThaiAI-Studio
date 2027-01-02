import { dialogueNotes, notYet } from './thai-dialogue.js';
import { languageWarnings } from './language-review.js';
import { termInText, targetInThai, termSources } from './glossary-match.js';
import { genreChecks, contextSize } from './genre-guides.js';
// Notes are advisory. A fluent translation can express these meanings implicitly.
const meanings = [
  ['เกือบ / แทบจะ', /\b(?:almost|nearly|почти)\b|почти|差点|差點|险些|もう少しで|뻔했/iu, /เกือบ|แทบ|อีกนิด/],
  ['ยังไม่', notYet, /ยัง|ไม่ได้.*เลย/],
  ['วันหรือเวลา', /\byesterday\b|昨日|昨天|어제|вчера|\bayer\b|ontem|kemarin|hôm qua|\bhier\b|gestern/iu, /เมื่อวาน|วานนี้|วันก่อน/],
  ['วันหรือเวลา', /\btomorrow\b|明日|明天|내일|завтра|mañana|amanhã|besok|ngày mai|demain|morgen/iu, /พรุ่งนี้|วันรุ่งขึ้น|วันถัดไป/],
  ['เงื่อนไข', /\b(?:if|unless|wenn|jika)\b|(?<!か)もし(?!れ|もし)|如果|만약|если|nếu|(?:^|\s)si (?:je|tu|vous|nous|il|elle|on|yo|usted|tú|el|la|no|hay|llueve|quieres|puedes)\b|(?:^|\s)se (?:eu|você|ele|ela|não|tu)\b|apabila/iu, /ถ้า|หาก|เว้นแต่|ยกเว้น|สมมติ|เมื่อ|ก็ต่อเมื่อ/],
  ['ความเป็นไปได้', /\b(?:maybe|perhaps|might|possibly|vielleicht|talvez|peut-être|mungkin)\b|quizá(?:s)?|tal vez|かもしれ|可能|어쩌면|지도 몰라|может быть|có thể/iu, /อาจ|บางที|คง|น่าจะ|เป็นไปได้|มั้ง/],
  ['ปฏิเสธซ้อน', /not (?:impossible|uncommon)|cannot not|ないわけではない|不是不|не могу не|no es imposible/iu, /ไม่ใช่|ใช่ว่า|ไม่ได้แปลว่า|พอเป็นไปได้|เป็นไปได้อยู่|อด.+ไม่ได้|ต้อง/],
  ['คำปฏิเสธ', /\b(?:not|never|cannot|no longer)\b|n['’]t\b|(?:^|\s)не\s|没有|沒有|不能|하지 않|ないよ|ません|(?:^|\s)(?:no|não|tidak|không|nicht|pas)\s/iu, /ไม่|ไม่ได้|ยัง|ห้าม|อย่า|หมด|เลิก|ไร้|เปล่า|มิ|ปราศจาก/]
];

export const roles = { auto: 'ดูตามบริบท', speech: 'บทพูด', thought: 'ความคิด', narration: 'คำบรรยาย', sfx: 'เสียงประกอบ', sign: 'ป้ายหรือข้อความในฉาก' };

export function detectSceneCue(text = '', role = 'auto') {
  const s = String(text || '');
  if (!s) return '';
  if (/^\s*[[【『<《].*(?:LV|HP|MP|EXP|XP|QUEST|STATUS|SYSTEM|레벨|퀘스트|스킬|상태창|ステータス|クエスト|系统|ระบบ|ภารกิจ|สถานะ)/iu.test(s) ||
      /^\s*【[^】]+】\s*$/u.test(s)) {
    return '[ข้อความระบบ]';
  }
  if (/ㅋㅋㅋ|ㅎㅎㅎ|ｗｗｗ|\bwww+\b/iu.test(s)) return '[จังหวะตลก]';
  if (/^\s*(?:\d+\s*(?:years?|months?|days?)\s+ago|\d+년\s*전|\d+年前|回想|회상|flashback|ย้อนอดีต)/iu.test(s) || role === 'narration' && /years?\s+ago|년\s*전|年前/iu.test(s)) {
    return '[ย้อนอดีต]';
  }
  return '';
}

export function meaningChecks(source = '', thai = '') {
  if (!source || !thai) return [];
  const notes = meanings.filter(([name, from, to]) => {
    if (name==='คำปฏิเสธ' && /được không(?: ạ)?[?？]$/iu.test(source) && !/không/iu.test(source.split(/được không/iu)[0])) return false;
    if (name==='วันหรือเวลา' && /\bhier\b/iu.test(source) && /\b(?:bitte|warten|sie|bleiben)\b/iu.test(source)) return false;
    return from.test(source) && !to.test(thai);
  }).map(([label]) => label);
  return [...notes, ...languageWarnings(source, thai)];
}

// Only explicit, series-scoped preferences may change Thai endings.
export function speakerVoice(series, speaker) {
  const name = speaker?.trim();
  if (!name || /^(?:unknown|null|speaker|auto|ไม่ทราบ)$/i.test(name)) return 'auto';
  return series?.speakerVoices?.find(v => v.name === name)?.voice || 'auto';
}

// Shared Thai pronoun safety guards (hair nouns vs. male self-pronoun, titles vs. "you").
const HAIR_AFTER_RE = /^(?:จะ)?(?:ร่วง|ยาว|สั้น|หงอก|เสีย|บาง|ขาด|แห้ง|สวย|นุ่ม|หอม|ดำ|ทอง|แดง|ขาว|น้ำตาล|ยุ่ง|เปียก|ฟู|ตรง|หยิก|หนา|มัน|พันกัน|ปิดหน้า|ปรกหน้า|ปลิว|กระเซิง|หน้าม้า|เปีย|หางม้า|บ๊อบ|ของ(?:ฉัน|เธอ|เขา|คุณ|นาย|พี่|น้อง))/u;
const HAIR_BEFORE_RE = /(?:ตัด|สระ|หวี|ทำ|ย้อม|ดัด|มัด|ถัก|ลูบ|จับ|ดึง|กระชาก|เป่า|เช็ด|ไว้|โกน|เสย|ปัด|ทัด|ทรง|เส้น|ปลาย|โคน|สี|กลิ่น|ตรวจดู|จัด|เกล้า|สาง|ขยี้)$/u;
const HAIR_POSSESSIVE_BEFORE_RE = /(?:สี|กลิ่น|ทรง|เส้น|ปลาย|โคน|สภาพ|ความยาว)$/u;
const KHUN_TITLE_AFTER_RE = /^(?:แม่|พ่อ|ครู|หมอ|หนู|ชาย|หญิง|นาย|ปู่|ย่า|ตา|ยาย|ลุง|ป้า|น้า|อา|พี่|น้อง|ลูกค้า|ท่าน|ค่า|ภาพ|สมบัติ|ธรรม|ประโยชน์)/u;
const SELF_SUBJ_PREFIX_SRC = '(?:^|[\\s!?…。,]|แต่|เพราะ|ถ้า|ว่า|งั้น|แล้ว|ส่วน|หรือ|ถึง|เมื่อ|ตอน|จน|หาก)';
const SELF_VERBS_SRC = '(?:จะ|ไม่|ก็|กำลัง|เคย|ยัง|เพิ่ง|แค่|คง|อาจ|น่าจะ|ควร|ได้|โดน|ถูก|อยาก|คิด|ขอ(?!ง)|รู้สึก|ต้อง|ชอบ|รัก|เกลียด|โกรธ|ห่วง|เป็น|อยู่|มี|รู้|เข้าใจ|เห็น|มอง|ฟัง|ได้ยิน|พูด|บอก|ถาม|ตอบ|เรียก|ทำ|ไป|มา|กลับ|รอ|ช่วย|ลืม|จำ|เชื่อ|ไว้ใจ|ไว้วางใจ|กลัว|เจ็บ|หิว|เหนื่อย|ง่วง|ดีใจ|เสียใจ|ยินดี|พร้อม|โอเค|สบายดี|ไหว|แน่ใจ|มั่นใจ|สงสัย|หวัง|สัญญา|สาบาน|รับปาก|ตาม|หา|เจอ|พบ|กิน|ทาน|ดื่ม|นอน|ตื่น|เดิน|วิ่ง|หนี|สู้|แพ้|ชนะ|ตาย|รอด|เลือก|ยอม|หยุด|เริ่ม|เลิก|ลอง|ส่ง|รับ|เก็บ|ทิ้ง|ซื้อ|ขาย|จ่าย|เปิด|ปิด|ใช้|เอา|ให้|พา|ถือ|กอด|จูบ|เอง|ด้วย|คนเดียว)';
const SAFE_OBJ_PREFIX_SRC = '(?:ของ|กับ|ให้|เพื่อ|ถึง|ต่อ|ตัว|ช่วย|บอก|เชื่อ|ไว้ใจ|ไว้วางใจ|รอ|ตามหา|ตาม|มาหา|ไปหา|หา|มอง|ฟัง|ถาม|เรียก|เจอ|พบ|รัก|ชอบ|เกลียด|โกรธ|คิดถึง|เป็นห่วง|ห่วง|เข้าใจ|ขอโทษ|กอด|จูบ|พา|ปล่อย|ทิ้ง|ปกป้อง|แคร์|เพื่อน|พ่อ|แม่|พี่|น้อง|ครอบครัว|บ้าน|ห้อง|รถ|หัวใจ|ชีวิต|แฟน|สามี|ภรรยา|คนรัก|หัวหน้า|เจ้านาย)';
const OBJ_AFTER_BOUNDARY_SRC = '(?=$|[\\s,.!?…]|นะ|สิ|หน่อย|ด้วย|ก่อน|มาก|ไหม|มั้ย|หรือเปล่า|ได้ไหม|เหรอ|จริง|ครับ|ค่ะ|คะ|แล้ว|อยู่|เหมือนกัน|เลย|ตลอด|ได้|ไม่|ก็|จะ|ที่|นี้|นั้น|กำลัง|ยัง|เพิ่ง|เคย|คง|อาจ|ต้อง|อยาก|เถอะ|ไว้|เถิด|ซะ|ที|บ้าง)';

function isHairPhom(text, idx, len) {
  const before = text.slice(Math.max(0, idx - 12), idx);
  const after = text.slice(idx + len);
  return HAIR_AFTER_RE.test(after) || HAIR_BEFORE_RE.test(before);
}

export function applySpeakerVoice(series, b, voices=series?.voices || []) {
  if (/["“”「」『』«»]/u.test((b.original||'')+(b.thai||''))) return b.thai || '';
  const text = applyBaseVoice(series,b);
  if (!b.speaker || !b.listener || b.speaker===b.listener || !['auto','speech',undefined].includes(b.role)
      || !text) return text;
  const pair=voices.find(v=>v.speaker===b.speaker && v.listener===b.listener);
  if (!pair) return text;
  let address=pair.address;
  if (!address && pair.relation==='พี่น้อง') {
    const age=name=>series?.speakerVoices?.find(v=>v.name===name)?.age;
    const a=age(b.speaker), bAge=age(b.listener);
    if (Number.isFinite(a) && Number.isFinite(bAge) && a!==bAge) address=a<bAge?'พี่':'น้อง';
  }
  // เธอ can mean “she”. Preserve it in reported speech and references to a third party.
  const thirdPerson=/(?:^|[^\p{L}])(?:ella|ellas|ela|elas|she|her|elle|она|её|ей|cô ấy|chị ấy|la (?:amo|quiero|extraño|espero|vi|conozco))(?!\p{L})|彼女|그녀|她/iu.test(b.original || '');
  const subject=new RegExp(`(${SELF_SUBJ_PREFIX_SRC}|^ทำไม)(ดิฉัน|ฉัน|ผม|หนู|ข้า|คุณ|เธอ|ท่าน)(?=${SELF_VERBS_SRC}|[ ,!?])`,'gu');
  const object=new RegExp(`(${SAFE_OBJ_PREFIX_SRC})(ดิฉัน|ฉัน|ผม|หนู|คุณ|เธอ|ท่าน)${OBJ_AFTER_BOUNDARY_SRC}`,'gu');
  const replaceSubj=(all,prefix,word,offset,full)=>{
    const wordIdx=offset+prefix.length;
    const after=full.slice(wordIdx+word.length);
    if (word==='เธอ' && thirdPerson) return all;
    if (word==='ผม' && isHairPhom(full,wordIdx,word.length)) return all;
    if (word==='คุณ' && KHUN_TITLE_AFTER_RE.test(after)) return all;
    return prefix+((/^(?:คุณ|เธอ|ท่าน)$/u.test(word)?address:pair.self)||word);
  };
  const replaceObj=(all,prefix,word,offset,full)=>{
    const wordIdx=offset+prefix.length;
    const after=full.slice(wordIdx+word.length);
    const beforePrefix=full.slice(Math.max(0,offset-12),offset);
    if (word==='เธอ' && thirdPerson) return all;
    if (word==='คุณ' && KHUN_TITLE_AFTER_RE.test(after)) return all;
    if (word==='ผม' && (HAIR_AFTER_RE.test(after) || (prefix==='ของ' && HAIR_POSSESSIVE_BEFORE_RE.test(beforePrefix)))) return all;
    if (prefix==='ของ' && word==='ฉัน' && /ผม$/.test(beforePrefix)) return all;
    return prefix+((/^(?:คุณ|เธอ|ท่าน)$/u.test(word)?address:pair.self)||word);
  };
  return text.replace(subject,replaceSubj).replace(object,replaceObj);
}

function applyBaseVoice(series, b) {
  const text = b.thai || '';
  if (!['auto', 'speech', undefined].includes(b.role)) return text;
  const voice = speakerVoice(series, b.speaker);
  if (voice === 'auto') return text;
  const targetSelf = voice === 'male' ? 'ผม' : 'ฉัน';
  const subject = new RegExp(`(${SELF_SUBJ_PREFIX_SRC})(ดิฉัน|ฉัน|ผม)(?=${SELF_VERBS_SRC})`, 'gu');
  const object = new RegExp(`(${SAFE_OBJ_PREFIX_SRC})(ดิฉัน|ฉัน|ผม)${OBJ_AFTER_BOUNDARY_SRC}`, 'gu');
  let line = text.replace(subject, (all, prefix, word, offset, full) => {
    const wordIdx = offset + prefix.length;
    if (voice === 'male' && word === 'ผม') return all;
    if (voice === 'female' && word !== 'ผม') return all;
    if (word === 'ผม' && isHairPhom(full, wordIdx, word.length)) return all;
    return prefix + targetSelf;
  });
  line = line.replace(object, (all, prefix, word, offset, full) => {
    const wordIdx = offset + prefix.length;
    const after = full.slice(wordIdx + word.length);
    const beforePrefix = full.slice(Math.max(0, offset - 12), offset);
    if (voice === 'male' && word === 'ผม') return all;
    if (voice === 'female' && word !== 'ผม') return all;
    if (prefix === 'ของ' && voice === 'male' && word === 'ฉัน' && /ผม$/.test(beforePrefix)) return all;
    if (word === 'ผม' && voice === 'female' && (HAIR_AFTER_RE.test(after) || (prefix === 'ของ' && HAIR_POSSESSIVE_BEFORE_RE.test(beforePrefix)))) return all;
    return prefix + targetSelf;
  });
  return line.replace(/(?:ครับ|ค่ะ|คะ)(?=$|[\s!?！？.,…ฯ。])/gu, (word, index) => {
    const before = line.slice(Math.max(0, index - 30), index);
    if (word === 'คะ' && /(?:โย|รา|อุท)$/.test(before)) return word;
    if (voice === 'male') return 'ครับ';
    // Standalone เปล่า is a reply, unlike a question ending in หรือเปล่า.
    if (/(?:^|[.!?…]\s*)เปล่า$/u.test(before) && !/^\s*[?？]/.test(line.slice(index + word.length))) return 'ค่ะ';
    const question = /(?:นะ|ไหม|มั้ย|เหรอ|หรือ|เปล่า|อะไร|ทำไม|ใคร|ไหน|ยังไง|เมื่อไร|เมื่อไหร่|กี่โมง|เท่าไร|เท่าไหร่)$/.test(before)
      || /^\s*[?？]/.test(line.slice(index + word.length));
    if (question) return 'คะ';
    return word === 'ครับ' ? 'ค่ะ' : word;
  });
}

function hasMixedSelfPronouns(thai = '') {
  if (!thai || /["“”「」『』«»]/u.test(thai)) return false;
  const subjRe = new RegExp(`(${SELF_SUBJ_PREFIX_SRC})(ดิฉัน|ฉัน|ผม|ข้า)(?=${SELF_VERBS_SRC})`, 'gu');
  const objRe = new RegExp(`(${SAFE_OBJ_PREFIX_SRC})(ดิฉัน|ฉัน|ผม|ข้า)${OBJ_AFTER_BOUNDARY_SRC}`, 'gu');
  const found = new Set();
  for (const m of thai.matchAll(subjRe)) {
    const wordIdx = m.index + m[1].length;
    if (m[2] === 'ผม' && isHairPhom(thai, wordIdx, m[2].length)) continue;
    found.add(m[2] === 'ดิฉัน' ? 'ฉัน' : m[2]);
  }
  for (const m of thai.matchAll(objRe)) {
    const wordIdx = m.index + m[1].length;
    const after = thai.slice(wordIdx + m[2].length);
    const beforePrefix = thai.slice(Math.max(0, m.index - 12), m.index);
    if (m[2] === 'ผม' && (HAIR_AFTER_RE.test(after) || (m[1] === 'ของ' && HAIR_POSSESSIVE_BEFORE_RE.test(beforePrefix)))) continue;
    if (m[1] === 'ของ' && m[2] === 'ฉัน' && /ผม$/.test(beforePrefix)) continue;
    found.add(m[2] === 'ดิฉัน' ? 'ฉัน' : m[2]);
  }
  return (found.has('ผม') && found.has('ฉัน')) || (found.has('ข้า') && found.has('ผม'));
}

// Qualitative checks, not a probability of translation correctness.
export function assessLine(b, series, glossary = []) {
  const notes = meaningChecks(b.original, b.thai);
  if (b.original && b.thai && b.role!=="sfx") notes.push(...dialogueNotes(b.original,b.thai,series?.tone,b.manual));
  if (!b.thai?.trim()) notes.push('ยังไม่มีคำแปล');

  if (b.confidence != null && b.confidence < 0.72) notes.push('OCR ไม่ชัด');
  if (b._overflow) notes.push('ข้อความแน่นหรือล้นกรอบ');
  if (b.thai && applySpeakerVoice(series,b) !== b.thai) notes.push('คำลงท้ายไม่ตรงกับผู้พูด');
  if (/(?:ครับ.*(?:ค่ะ|(?<!โย|รา|อุท)คะ)|(?:ค่ะ|(?<!โย|รา|อุท)คะ).*ครับ)(?=$|[\s!?….,])/u.test(b.thai || '')) notes.push('คำลงท้ายต่างกันในกล่องเดียว');
  if (b.thai && b.role !== 'sfx' && hasMixedSelfPronouns(b.thai)) notes.push('สรรพนามแทนตัวต่างกันในกล่องเดียว');
  if (b.original?.length >= 36 && b.thai?.trim().length < 5) notes.push('อาจแปลตกหล่น');
  for (const g of glossary) {
    if (g.source && g.target && termInText(g, b.original) && !targetInThai(g, b.thai)) {
      notes.push('ตรวจชื่อหรือศัพท์ “' + g.target + '”');
    }
  }
  notes.push(...genreChecks(series?.tone || 'natural', series?.style, b.original, b.thai, glossary));
  const uniqueNotes = [...new Set(notes)];
  const level = uniqueNotes.length ? 'ต่ำ' : !b.original || !Number.isFinite(b.confidence) || b.confidence < .88 ? 'ปานกลาง' : 'สูง';
  return {notes: uniqueNotes, level};
}

export function chapterReport(pages, series) {
  const flagged = pages.map(p => (p.bubbles || []).filter(b => !b.hidden &&
    (assessLine(b,series).notes.length || b.aiSuggestion?.before === b.thai && b.aiSuggestion?.source === b.original && b.aiSuggestion?.thai)));
  const numbers = flagged.flatMap((list,i) => list.length ? [i+1] : []);
  const count = flagged.reduce((n,list) => n + list.length, 0);
  const pending = pages.filter(p => !p.translated || p.translationDraft?.missing?.length).length;
  return {flagged, numbers, count, pending};
}

export function voiceNotes(pairs) {
  return pairs.map(p => `Voice only if identified: ${p.speaker} → ${p.listener}${p.mood ? ' ('+p.mood+')' : ''}: ${[p.relation,p.self && 'แทนตัวว่า'+p.self,p.address && 'เรียกว่า'+p.address,p.register].filter(Boolean).join(' ') || 'previous dialogue: ' + (p.sample || '')}`);
}

export function sceneLine(b) {
  const cue = detectSceneCue(b.original, b.role);
  return [cue, b.role && b.role !== 'auto' ? roles[b.role] : b.shape === 'transparent' ? 'ข้อความนอกกรอบ' : '',
    b.speaker ? b.speaker + (b.listener ? ' → ' + b.listener : '') : '', b.mood, b.original].filter(Boolean).join(' · ');
}

export function nearbyContext(lines, start, end, history, voices, limit = 8) {
  const maxLines = Number.isFinite(limit) && limit > 0 ? Math.min(16, Math.max(8, limit)) : contextSize();
  const relevant = lines.slice(Math.max(0, start - 1), end + 3);
  const named = voices.filter(p => relevant.some(b => b.speaker === p.speaker && b.listener === p.listener));
  const mentioned = voices.filter(p => !named.includes(p) && relevant.some(b => b.original?.includes(p.speaker) || b.original?.includes(p.listener)));
  const pairs = [...named, ...mentioned, ...voices.filter(p => !named.includes(p) && !mentioned.includes(p))].slice(0, 3);
  const around = [
    ...lines.slice(Math.max(0, start - 1), start).map(b => 'Before: ' + sceneLine(b)),
    ...lines.slice(end + 1, end + 3).map(b => 'After: ' + sceneLine(b)),
    ...voiceNotes(pairs)
  ];
  const histKeep = Math.max(2, maxLines - around.length - 1);
  return [...history.slice(-histKeep), ...around,
    'Read as one scene. Use concise spoken Thai, no added profanity. Omit unclear pronouns. Preserve who did what, negation, timing and numbers. Match SFX to action.'].slice(-maxLines);
}

export function readingOrder(bubbles, rtl) {
  if (bubbles.length && bubbles.every(b=>b.panel)) {
    const groups = new Map();
    for(const b of bubbles) {
      const key = JSON.stringify(b.panel);
      if(!groups.has(key)) groups.set(key,{...b.panel, members:[]});
      groups.get(key).members.push({...b,panel:null,sourceBubble:b});
    }
    return readingOrder([...groups.values()],rtl).flatMap(g=>readingOrder(g.members,rtl).map(m=>m.sourceBubble));
  }
  // Keep nested columns together, including when the reading direction changes.
  if (bubbles.length && bubbles.every(b=>typeof b.panelPath==='string' && /^[TBLR]+$/.test(b.panelPath))) {
    const order=rtl?'TBRL':'TBLR';
    return [...bubbles].sort((a,b)=>{
      for (let i=0;i<Math.min(a.panelPath.length,b.panelPath.length);i++) {
        const diff=order.indexOf(a.panelPath[i])-order.indexOf(b.panelPath[i]);
        if (diff) return diff;
      }
      return 0;
    });
  }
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

// Re-identify only unique, same-page matches. Repeated replies in adjacent
// panels must not inherit each other's names when OCR changes the boundaries.
export function restoreDialogueSpeakers(next, previous) {
  if (!previous?.some(b=>b.speaker || b.listener)) return;
  const key=b=>(b.original || '').trim().replace(/\s+/gu,' ').toLowerCase();
  const area=b=>(b.xmax-b.xmin)*(b.ymax-b.ymin);
  const matches=(a,b)=>{
    const w=Math.min(a.xmax,b.xmax)-Math.max(a.xmin,b.xmin);
    const h=Math.min(a.ymax,b.ymax)-Math.max(a.ymin,b.ymin);
    return w>0 && h>0 && w*h>=.6*Math.max(area(a),area(b)) && key(a)===key(b);
  };
  for (const b of next) {
    if (b.manual || b.hidden || b.speaker || b.listener || !key(b) || !['auto','speech',undefined].includes(b.role)) continue;
    const hits=previous.filter(p=>matches(p,b));
    if (hits.length!==1) continue;
    const old=hits[0];
    if (old.hidden || !['auto','speech',undefined].includes(old.role) || next.some(other=>other!==b && matches(old,other))) continue;
    if (old.speaker) b.speaker=old.speaker;
    if (old.listener) b.listener=old.listener;
  }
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
  if (!b.original || !b.thai) return false;
  let text = b.thai;
  for (const alias of termSources({ source })) {
    if (!b.original.includes(alias) && !b.original.toLowerCase().includes(alias.toLowerCase())) continue;
    if (b.original.trim().toLowerCase() === alias.toLowerCase()) text = target;
    else if (/[a-z]/i.test(alias)) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      text = text.replace(new RegExp('(?<![A-Za-z0-9])' + escaped + '(?![A-Za-z0-9])', 'gi'), () => target);
    }
  }
  if (text === b.thai) return false;
  b.previousThai = b.thai;
  b.thai = text;
  return true;
}
