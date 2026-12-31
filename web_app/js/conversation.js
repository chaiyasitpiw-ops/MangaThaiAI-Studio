// Apply these rules after phrase lookup. The same "yes" or "no" can have
// different Thai readings even when repeated on a single page.
import { resolveLangKey } from './source-languages.js';
import { relevantTerms, targetInThai } from './glossary-match.js';
import { polishSpanishScene } from './spanish-dialogue.js';
import { contextualDialogue, naturalDialogue } from './thai-dialogue.js';

const informal = new Set(['natural','daily','school','shojo','comedy','drama','seinen','adult_18','bl','gl','office','shonen']);
const quoted = /["“”「」『』«»]|‘.*’|(?:^|\s)'[^']+'/u;
const normalize = s => s.normalize('NFKC').toLowerCase().trim().replace(/[’‘]/gu,"'").replace(/\s+/gu,' ');
const bare = s => normalize(s).replace(/^¡\s*|[!…。.\s]+$/gu,'');

// Match complete turns only. "Not yet" is distinct from a refusal.
const replies = {
  kr: [/^(?:응|네|예|그래|맞아|응응)$/u, /^(?:아니|아니요|아뇨)$/u, /^아직(?:이야|이요|요)?$/u],
  jp: [/^(?:はい|うん|ええ|そうだよ)$/u, /^(?:いいえ|ううん|いや)$/u, /^まだ(?:だ|です|だよ)?$/u],
  cn: [/^(?:是的?|对啊?|對啊?|嗯嗯?|好[啊的]?)$/u, /^(?:不|不是|没有|沒有)$/u, /^[还還][没沒]有?$/u],
  en: [/^(?:yes|yep|yeah|yes,? i (?:am|can|do|did|have))$/u, /^(?:no|nope|no,? i (?:don't|didn't|can't|haven't|am not))$/u, /^not yet$/u],
  es: [/^s[ií]$/u, /^no$/u, /^(?:a[uú]n|todav[ií]a) no$/u],
  pt: [/^sim$/u, /^n[aã]o$/u, /^ainda n[aã]o$/u],
  id: [/^(?:ya|iya|iya dong)$/u, /^(?:tidak|nggak|enggak|gak)$/u, /^belum$/u],
  vi: [/^(?:vâng|ừ|có|dạ có|có ạ)$/u, /^(?:dạ )?không(?: ạ)?$/u, /^(?:dạ )?chưa(?: ạ)?$/u],
  fr: [/^(?:oui|ouais)$/u, /^non$/u, /^pas encore$/u],
  de: [/^(?:ja|jap)$/u, /^(?:nein|nee)$/u, /^noch nicht$/u],
  ru: [/^(?:да|ага)$/u, /^нет$/u, /^(?:ещ[её]|пока) нет$/u]
};

// A contextual provider may return a full predicate for an isolated reply.
// Keep such results distinct in both the batch and the persistent cache.
export function replyScope(source,before) {
  if (!source || source.length>32) return '';
  const answer=bare(source);
  if (!Object.values(replies).some(group=>group.some(pattern=>pattern.test(answer)))) return '';
  return '|turn:'+JSON.stringify(before && !before.hidden && !before.peekOnly ?
    [before.original,before.thai,before.speaker,before.listener,before.role] : null);
}

// The translated predicate keeps the reply short even when the question
// includes a name, object or time in the source. Do not echo those details.
const predicates = [
  [/^เข้าใจ(?:เรื่องนี้|เรื่องนั้น|สิ่งที่ฉันพูด|สิ่งที่ผมพูด|ที่พูด|ที่บอก|ที่ฉันพูด|ที่ผมพูด|ฉัน|ผม)?(?:แล้ว)?$/u,'เข้าใจ','ไม่เข้าใจ','ยังไม่เข้าใจ'],
  [/^ได้ยิน(?:เสียง)?(?:ฉัน|ผม|เรา|กัน)?(?:ชัด)?$/u,'ได้ยิน','ไม่ได้ยิน'],
  [/^(?:มอง)?เห็น(?:ฉัน|ผม|เรา|มัน)?$/u,'เห็น','ไม่เห็น'],
  [/^รู้(?:เรื่องนี้|เรื่องนั้น)?$/u,'รู้','ไม่รู้'],
  [/^ชอบ(?:มัน|อันนี้|แบบนี้|แบบนั้น|ที่นี่)?$/u,'ชอบ','ไม่ชอบ'],
  [/^จำ(?:ฉัน|ผม|เรา|เขา|เธอ)?ได้$/u,'จำได้','จำไม่ได้'],
  [/^มีเวลา(?:ว่าง)?(?:บ้าง)?$/u,'มีเวลา','ไม่มีเวลา'],
  [/^ว่าง(?:อยู่)?$/u,'ว่าง','ไม่ว่าง'],
  [/^พร้อม(?:แล้ว)?$/u,'พร้อมแล้ว','ยังไม่พร้อม','ยังไม่พร้อม'],
  [/^(?:กิน|ทาน|รับประทาน)(?:ข้าว|อะไร|อาหาร(?:เช้า|กลางวัน|เย็น)?)?(?:แล้ว)?$/u,'กินแล้ว','ยังไม่ได้กิน','ยังไม่ได้กิน'],
  [/^(?:มา)?ถึง(?:บ้าน|ที่นั่น|ที่นี่|แล้ว|หรือยัง)?(?:แล้ว)?$/u,'ถึงแล้ว','ยังไม่ถึง','ยังไม่ถึง'],
  [/^(?:ทำ(?:งาน|การบ้าน)?|เรียน|ทาน|กิน)?เสร็จ(?:เรียบร้อย)?(?:แล้ว)?$/u,'เสร็จแล้ว','ยังไม่เสร็จ','ยังไม่เสร็จ'],
  [/^ตัดสินใจ(?:ได้)?(?:แล้ว)?$/u,'ตัดสินใจแล้ว','ยังไม่ได้ตัดสินใจ','ยังไม่ได้ตัดสินใจ'],
  [/^หิว(?:ข้าว)?$/u,'หิว','ไม่หิว'],
  [/^เหนื่อย$/u,'เหนื่อย','ไม่เหนื่อย'],
  [/^เจ็บ$/u,'เจ็บ','ไม่เจ็บ'],
  [/^กลัว$/u,'กลัว','ไม่กลัว'],
  [/^ไปด้วย(?:กัน)?$/u,'ไปด้วย','ไม่ไป'],
  [/^ไหว$/u,'ไหว','ไม่ไหว']
];

function eligible(b) {
  return b?.original && b.thai && !b.hidden && !b.peekOnly && !b.manual && !(b.manual==null && b.previousThai)
    && (!b.role || b.role==='speech' || b.role==='auto') && !['sfx','thought','sign','narration'].includes(b.kind)
    && (b.confidence==null || b.confidence>=.72) && !quoted.test(b.original+b.thai);
}

function partners(a,b) {
  if (a.speaker && (a.speaker===b.speaker || b.listener && a.speaker!==b.listener)) return false;
  if (a.listener && (b.speaker && a.listener!==b.speaker || a.listener===b.listener)) return false;
  return true;
}

const negativeQuestion = /\b(?:not|never|no|não|nao|tidak|nggak|pas|nicht|kein|keine)\b|n't\b|(?:^|\s)не |아니|(?:^|\s)(?:안|못)\s|지 않|ない|ません|[不没沒]|không (?!ạ\?)/iu;
function echoQuestion(a,b,lang,auto) {
  const q=normalize(a.original);
  if ((!q.endsWith('?') && !/(?:[吗嗎]|ですか|ますか|나요|니|까)$/u.test(q)) || negativeQuestion.test(q) || /[;?!]/u.test(q.slice(0,-1))) return;
  const match=a.thai.trim().match(/^(?:ตอนนี้)?(?:คุณ|เธอ|นาย|แก|พี่|น้อง)?(?:ได้(?=กิน|ทาน|รับประทาน|ทำ))?(.+?)(หรือยัง|รึยัง|หรือไม่|ไหม|มั้ย|หรือเปล่า|รึเปล่า)(?:ครับ|คะ|นะ|ล่ะ)?[?？!！…]*$/u);
  if (!match) return;
  const predicate=predicates.find(row=>row[0].test(match[1]));
  if (!predicate) return;
  const answer=bare(b.original);
  const classify=patterns=>patterns.findIndex(pattern=>pattern.test(answer));
  let index=replies[lang] ? classify(replies[lang]) : -1;
  // A page with just one short reply rarely identifies its language.
  if (index<0 && auto) {
    const kinds=new Set(Object.values(replies).map(classify).filter(x=>x>=0));
    if (kinds.size===1) index=[...kinds][0];
  }
  if (index<0 || !predicate[index+1]) return;
  // A question about eating as a habit or preference is not about completion.
  if (predicate[1]==='กินแล้ว' && !/แล้ว|ยัง/u.test(match[0])) return;
  const ending=b.thai.trim().match(/^(ใช่แล้ว|ใช่|แน่นอน|อืม|อือ|ได้|โอเค|ไม่ใช่|ไม่|เปล่า|ยังไม่ได้|ยังไม่|ยัง|ไม่เลย)?(ครับ|ค่ะ)?([!！.…]*)$/u);
  if (!ending) return;
  const negative=/^(?:ไม่|ยัง|เปล่า)/u.test(ending[1] || '');
  if ((index===0 && negative) || (index>0 && !negative)) return;
  if (index===1 && /^ยัง/u.test(ending[1]) && !predicate[3]) return;
  let reply=predicate[index+1];
  if (index===1 && (match[2].endsWith('ยัง') || ending[1].startsWith('ยัง')) && predicate[3]) reply=predicate[3];
  if (predicate[1]==='กินแล้ว' && /ทาน/u.test(match[1])) reply=reply.replace('กิน','ทาน');
  return reply+(ending[2]||'')+ending[3];
}

// "Me too" and "me neither" need the preceding speaker's predicate, not
// their pronouns. Only repeat short states without a referent or time shift.
function agreement(a,b) {
  const response=bare(b.original);
  const positive=/^(?:me too|so (?:am|do) i|나도요?|저도요?|私も|僕も|俺も|我也是|yo tambi[eé]n|eu tamb[eé]m|aku juga|saya juga|tôi cũng vậy|moi aussi|ich auch|я тоже)$/u.test(response);
  const negative=/^(?:me neither|neither (?:am|do) i|yo tampoco|eu tamb[eé]m n[aã]o|aku juga tidak|moi non plus|ich auch nicht|я тоже нет)$/u.test(response);
  if ((!positive && !negative) || /[?？]/u.test(a.original+a.thai)) return;
  const state=a.thai.match(/^(?:ฉัน|ผม|เรา|หนู)(ไม่)?(หิว|เหนื่อย|ง่วง|กลัว|เจ็บ|อยากไป|อยากกลับบ้าน|ชอบ|เข้าใจ|อยากรู้|รู้|ไหว)(?:นะ|ครับ|ค่ะ)?[.!…]*$/u);
  const short=b.thai.match(/^(ฉัน|ผม|เรา|หนู)?(?:ก็)?(?:ด้วย|เช่นกัน|เหมือนกัน|ก็ไม่|ไม่ด้วย|ไม่เช่นกัน)(ครับ|ค่ะ)?([!！.…]*)$/u);
  if (!state || !short || Boolean(state[1])!==negative || positive && b.thai.includes('ไม่')) return;
  return (short[1]||'')+'ก็'+(state[1]||'')+state[2]+'เหมือนกัน'+(short[2]||'')+short[3];
}

// Distinguish an acknowledgement of thanks from a greeting or request.
function thanks(a,b) {
  if (!/^(?:ขอบคุณ|ขอบใจ)(?:มากๆ?|จริงๆ)?(?:นะ)?(?:ครับ|ค่ะ|คะ|จ้ะ)?[.!！…]*$/u.test(a.thai) || /[?？]/u.test(a.original)) return;
  if (!/^(?:천만에요?|별말씀을요?|どういたしまして|不客[气氣]|不用[谢謝]|别客气|you're welcome|you are welcome|don't mention it|de nada|por nada|sama-sama|sama sama|không có gì|de rien|je (?:vous en|t'en) prie|bitte(?: schön| sehr)?|gern geschehen|пожалуйста|не за что)$/u.test(bare(b.original))) return;
  const literal=b.thai.match(/^(?:ยินดีต้อนรับ|ด้วยความยินดี|กรุณา|โปรด|ไม่มีอะไร|อย่าพูดถึงมัน)(ครับ|ค่ะ)?([.!！…]*)$/u);
  if (literal) return 'ยินดี'+(literal[1]||'นะ')+literal[2];
}

// Tighten spoken Thai without deleting tense, conditions, names, or titles.
function spoken(b) {
  if (/\r|\n/u.test(b.thai)) return b.thai;
  return b.thai
    .replace(/^เนื่องจาก(.{2,48}?)[, ]+ดังนั้น(ฉัน|ผม|เรา|หนู|เขา|เธอ|พวกเรา|พวกเขา)(?!จึง|เลย)(?=ต้อง|อยาก|จะ|ไม่|มา|ไป|กลับ|ตัดสินใจ|แวะ)/u,'เพราะ$1 $2เลย')
    .replace(/^(ฉัน|ผม|เรา|หนู)?ไม่มีทางเลือกอื่นนอกจาก(?:การ|ที่จะ)?(?=ไป|มา|ทำ|รอ|กลับ|ช่วย|บอก|ยอม|อยู่)/u,'$1ไม่มีทางเลือก เลยต้อง')
    .replace(/^(ฉัน|ผม|เรา|หนู)?กำลังพยายามที่จะ(?=ไป|มา|ทำ|ตาม|หา|ช่วย|บอก|พูด|เข้าใจ|แก้|จำ)/u,'$1กำลังพยายาม')
    .replace(/^(ฉัน|ผม|เรา|หนู)?ไม่สามารถ(ไป|มา|กลับ|ทำ|บอก|พูด|ช่วย|จำ|อยู่)(ให้คุณ|ให้เธอ|ที่นี่|ตรงนี้|ตอนนี้|บ้าน|เรื่องนี้|แบบนั้น|ด้วย|ต่อไป|คนเดียว)?ได้(?=$|[.!?…]|ครับ|ค่ะ)/u,'$1$2$3ไม่ได้')
    .replace(/^(ฉัน|ผม|เรา|หนู)?มีความรู้สึกว่า(?=.{2})/u,'$1รู้สึกว่า')
    .replace(/^(ฉัน|ผม|เรา|หนู)?มีความต้องการที่จะ(?=ไป|มา|รู้|ถาม|บอก|เจอ|พบ|พูด|คุย|กลับ|ช่วย|ทำ|กิน|ฟัง|เห็น)/u,'$1อยาก')
    .replace(/^(ฉัน|ผม|เรา|หนู)ไม่รู้ว่า\1ควร(?:จะ)?ทำ(?:อย่างไร|ยังไง)(?=$|[.!?…]|ดี|ครับ|ค่ะ)/u,'$1ไม่รู้ว่าควรทำยังไง')
    .replace(/^(ฉัน|ผม|เรา|หนู)?(?:กำลัง)?อยู่ในระหว่างการเดินทาง(?=$|[.!…]|ไป|มา|กลับ|ครับ|ค่ะ)/u,'$1กำลังเดินทาง')
    .replace(/^(ฉัน|ผม|เรา|หนู)?(?:ในขณะนี้|ในเวลานี้)(?=กำลัง|ยัง|ต้อง|อยาก|จะ|ไม่|ฉัน|ผม|เรา|หนู)/u,'$1ตอนนี้')
    .replace(/^(?:คุณ)?(?:มีความ)?พร้อม(?:แล้ว)?(?:หรือยัง|รึยัง)(?=$|[?？!]|ครับ|คะ)/u,'พร้อมหรือยัง')
    .replace(/^(?:คุณ)?(?:ได้)?(กิน|ทาน)(ข้าว|อาหารเช้า|อาหารกลางวัน|อาหารเย็น)?(?:แล้ว)?หรือยัง(?=$|[?？!]|ครับ|คะ)/u,'$1$2หรือยัง')
    .replace(/^(?:คุณ)?(?:สามารถ)?ได้ยิน(?:เสียง)?(ฉัน|ผม|เรา|หนู)?(?:ได้)?(?:หรือไม่|ไหม)(?=$|[?？!]|ครับ|คะ)/u,'ได้ยิน$1ไหม')
    .replace(/^(?:คุณ)?เข้าใจ(?:ใน)?(สิ่งที่(?:ฉัน|ผม)พูด|เรื่องนี้|เรื่องนั้น)?(?:แล้ว)?หรือไม่(?=$|[?？!]|ครับ|คะ)/u,'เข้าใจ$1ไหม')
    .replace(/^(?:มัน|นั่น)มีความหมายว่าอย่างไร(?=$|[?？!]|ครับ|คะ)/u,'หมายความว่ายังไง')
    .replace(/^อะไรคือสิ่งที่(คุณ|เธอ|นาย)ต้องการ(?=$|[?？!]|ครับ|คะ)/u,'$1ต้องการอะไร');
}

export function polishConversation(lines,{lang='auto',auto=false,review=false,tone='natural',previous,glossary=[],canEdit=()=>true}={}) {
  if (!lines.length || (!review && !informal.has(tone))) return;
  auto=auto || lang==='auto';
  const language=resolveLangKey(lang,lines.map(b=>b.original).join(' '));
  const editable=new Set(lines.filter(b=>eligible(b) && canEdit(b) &&
    !relevantTerms(glossary,b.original).length && !glossary.some(g=>targetInThai(g,b.thai))));
  // Reuse existing idiom and genre checks for books saved by older versions.
  if (review) {
    for (const b of editable) b.thai=contextualDialogue(b.original,naturalDialogue(b.original,b.thai,tone),tone);
  }
  if (!informal.has(tone)) return;
  if (language==='es') polishSpanishScene(lines,tone,b=>editable.has(b),previous);
  for (const [i,b] of lines.entries()) {
    if (!editable.has(b)) continue;
    b.thai=spoken(b);
    const a=i?lines[i-1]:previous;
    if (!eligible(a) || !partners(a,b)) continue;
    if (i && (a.panelPath!==b.panelPath || JSON.stringify(a.panel)!==JSON.stringify(b.panel))) continue;
    const echo=echoQuestion(a,b,language,auto || language==='auto') || agreement(a,b) || thanks(a,b);
    if (echo) b.thai=echo;
  }
}
