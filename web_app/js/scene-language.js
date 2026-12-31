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
  const thirdPerson=/(?:^|[^\p{L}])(?:ella|ellas|she|her|elle|la (?:amo|quiero|extraño|espero|vi|conozco))(?!\p{L})|彼女|그녀|她/iu.test(b.original || '');
  const substitute=(all,prefix,word)=>{
    if (word==='เธอ' && thirdPerson) return all;
    return prefix+((/^(?:คุณ|เธอ|ท่าน)$/u.test(word)?address:pair.self)||word);
  };
  // Match complete pronouns, never the คุณ in ขอบคุณ or a title such as คุณแม่.
  // Keep ผม after ambiguous verbs (จับผม, ตัดผม) and in descriptions of hair.
  const subject=/(^|[!?…]\s*|^ทำไม|^ถ้า|^แต่)(ดิฉัน|ฉัน|ผม|หนู|ข้า|คุณ|เธอ|ท่าน)(?=จะ(?!ร่วง|ยาว|สั้น|หงอก|เสีย|บาง|ขาด|แห้ง)|อยาก|ลืม|คิดว่า|คิดถึง|ขอ(?!ง)|ต้อง|ชอบ|รัก|ไป|มา|ทำ|รู้|ช่วย|รอ|บอก|ยังไม่|ไม่ได้|ไม่ไป|อยู่|เห็น|เข้าใจ|กลับ|พูด|ถึงไม่|[ ,!?])/gu;
  const object=/(คิดถึง|เป็นห่วง|เชื่อใจ|เข้าใจ|บอก|ช่วย|รัก|ชอบ|รอ|ตามหา|มาหา|ไปหา|ไปกับ|อยู่กับ|คุยกับ|พูดกับ|ให้|เพื่อ)(ดิฉัน|ฉัน|ผม|หนู|คุณ|เธอ|ท่าน)(?=$|[\s,.!?…]|นะ|สิ|หน่อย|ด้วย|ก่อน|มาก|ไหม|มั้ย|หรือเปล่า|ได้ไหม|เหรอ|จริง|ครับ|ค่ะ|คะ|แล้ว|อยู่|เหมือนกัน)/gu;
  return text.replace(subject,substitute).replace(object,substitute);
}

function applyBaseVoice(series, b) {
  const text = b.thai || '';
  if (!['auto', 'speech', undefined].includes(b.role)) return text;
  const voice = speakerVoice(series, b.speaker);
  if (voice === 'auto') return text;
  // Keep the matched boundary intact. ผม can refer to hair, and คะ can end a noun.
  const subject = /(^|[\s!?…。])(?:ดิฉัน|ฉัน|ผม)(?!จะ(?:ร่วง|ยาว|สั้น|หงอก|เสีย|บาง|ขาด|แห้ง))(?=จะ|อยาก|คิดว่า|ขอ(?!ง)|รู้สึก|ต้อง|ไม่อยาก|ชอบ|รัก|เป็นคน|ไหว|กลับ|ไป|มา|ทำ|พูด|บอก|เห็น|เข้าใจ)/gu;
  const line = text.replace(subject, (word, prefix) => {
    if (voice === 'male' && word.endsWith('ผม')) return word;
    if (voice === 'female' && !word.endsWith('ผม')) return word;
    return prefix + (voice === 'male' ? 'ผม' : 'ฉัน');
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

// Qualitative checks, not a probability of translation correctness.
export function assessLine(b, series, glossary = []) {
  const notes = meaningChecks(b.original, b.thai);
  if (b.original && b.thai && b.role!=="sfx") notes.push(...dialogueNotes(b.original,b.thai,series?.tone,b.manual));
  if (!b.thai?.trim()) notes.push('ยังไม่มีคำแปล');

  if (b.confidence != null && b.confidence < 0.72) notes.push('OCR ไม่ชัด');
  if (b._overflow) notes.push('ข้อความแน่นหรือล้นกรอบ');
  if (b.thai && applySpeakerVoice(series,b) !== b.thai) notes.push('คำลงท้ายไม่ตรงกับผู้พูด');
  if (/(?:ครับ.*(?:ค่ะ|(?<!โย|รา|อุท)คะ)|(?:ค่ะ|(?<!โย|รา|อุท)คะ).*ครับ)(?=$|[\s!?….,])/u.test(b.thai || '')) notes.push('คำลงท้ายต่างกันในกล่องเดียว');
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
