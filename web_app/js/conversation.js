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
  [/^ไหว$/u,'ไหว','ไม่ไหว'],
  [/^สบายดี(?:อยู่)?$/u,'สบายดี','ไม่ค่อยดี'],
  [/^โอเค(?:อยู่)?$/u,'โอเค','ไม่ค่อยโอเค'],
  [/^(?:แน่ใจ|มั่นใจ)(?:แล้ว)?$/u,'แน่ใจ','ไม่แน่ใจ'],
  [/^เชื่อ(?:ฉัน|ผม|เรา|เขา|เธอ|เรื่องนี้|เรื่องนั้น)?$/u,'เชื่อ','ไม่เชื่อ'],
  [/^กล้า$/u,'กล้า','ไม่กล้า'],
  [/^อยู่(?:บ้าน|ที่นี่|ที่นั่น|ข้างใน|ข้างนอก)?$/u,'อยู่','ไม่อยู่'],
  [/^จริง(?:เหรอ|หรือ)?$/u,'จริง','ไม่จริง']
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

function replyKind(source,lang,auto) {
  if (!source || source.length>32) return -1;
  const answer=bare(source);
  const classify=patterns=>patterns.findIndex(pattern=>pattern.test(answer));
  let index=replies[lang] ? classify(replies[lang]) : -1;
  // A page with just one short reply rarely identifies its language.
  if (index<0 && auto) {
    const kinds=new Set(Object.values(replies).map(classify).filter(x=>x>=0));
    if (kinds.size===1) index=[...kinds][0];
  }
  return index;
}

const shortThai=/^(ใช่แล้ว|ใช่|แน่นอน|อืม|อือ|ได้|โอเค|ไม่ใช่|ไม่|เปล่า|ยังไม่ได้|ยังไม่|ยัง|ไม่เลย)?(ครับ|ค่ะ)?([!！.…]*)$/u;

// A provider can expand "yes" to a full answer. That wording belongs only
// to the first turn. Repeated turns need a neutral starting point.
export function neutralForRepeat(source,thai,lang,auto) {
  if (!thai || shortThai.test(thai.trim())) return;
  const index=replyKind(source,lang,auto);
  if (index>=0) return ['ใช่','ไม่','ยัง'][index];
}

const negativeQuestion = /\b(?:not|never|no|não|nao|tidak|nggak|pas|nicht|kein|keine)\b|n't\b|(?:^|\s)не |아니|(?:^|\s)(?:안|못)\s|지 않|ない|ません|[不没沒]|không (?!ạ\?)/iu;
function echoQuestion(a,b,lang,auto) {
  const q=normalize(a.original);
  if ((!q.endsWith('?') && !/(?:[吗嗎]|ですか|ますか|나요|니|까)$/u.test(q)) || negativeQuestion.test(q) || /[;?!]/u.test(q.slice(0,-1))) return;
  const match=a.thai.trim().match(/^(?:ตอนนี้)?(?:คุณ|เธอ|นาย|แก|พี่|น้อง)?(?:ได้(?=กิน|ทาน|รับประทาน|ทำ))?(.+?)(หรือยัง|รึยัง|หรือไม่|ไหม|มั้ย|หรือเปล่า|รึเปล่า)(?:ครับ|คะ|นะ|ล่ะ)?[?？!！…]*$/u);
  if (!match) return;
  const predicate=predicates.find(row=>row[0].test(match[1]));
  if (!predicate) return;
  const index=replyKind(b.original,lang,auto);
  if (index<0 || !predicate[index+1]) return;
  // A question about eating as a habit or preference is not about completion.
  if (predicate[1]==='กินแล้ว' && !/แล้ว|ยัง/u.test(match[0])) return;
  const ending=b.thai.trim().match(shortThai);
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

// Answer an apology with natural Thai reassurance instead of literal "it's good / no problem".
const reassuranceSource=/^(?:it['’]s (?:okay|ok|fine|alright)|that['’]s (?:okay|ok|fine|alright)|no problem|don['’]t worry(?: about it)?|괜찮아(?:요)?|大丈夫(?:だよ|です)?|没[关關]系|沒關係|no pasa nada|est[aá] bien|tudo bem|tidak apa-apa|không sao đâu|ce n['’]est rien|schon gut|ничего страшного)$/u;
function apologyReply(a,b) {
  if (!/^(?:ขอโทษ|โทษที|ขออภัย)(?:มากๆ?|จริงๆ)?(?:นะ)?(?:ครับ|ค่ะ|คะ|จ้ะ)?[.!！…]*$/u.test(a.thai) || /[?？]/u.test(a.original)) return;
  if (!reassuranceSource.test(bare(b.original))) return;
  const literal=b.thai.match(/^(?:มัน)?(?:โอเค|ดีแล้ว|ไม่เป็นอะไร|ไม่มีปัญหา)(นะ|หรอก)?(ครับ|ค่ะ)?([.!！…]*)$/u);
  if (literal) return 'ไม่เป็นไร'+(literal[1]||'')+(literal[2]||'')+literal[3];
}

// Smooth split sentences and preserve pronoun/ending consistency across adjacent bubbles.
const continuationStartRe=/^(?:…|\.{3}|—|–|\p{Ll}|(?:but|and|so|because|then|or|though|yet|pero|porque|mas|mais|aber|denn|tapi|nhưng|а|но|でも|しかし|だけど|でもね|그런데|하지만|그래서|그러니까|但是|可是|所以|不过)\b)/u;
const continuationThaiRe=/^(?:…\s*)?(?:แต่ทว่า|อย่างไรก็ตาม|ดังนั้น|เพราะฉะนั้น|นอกจากนี้)/u;
const contHairAfterRe=/^(?:จะ)?(?:ร่วง|ยาว|สั้น|หงอก|เสีย|บาง|ขาด|แห้ง|สวย|นุ่ม|หอม|ดำ|ทอง|แดง|ขาว|น้ำตาล|ยุ่ง|เปียก|ฟู|ตรง|หยิก|หนา|มัน|พันกัน|ปิดหน้า|ปรกหน้า|ปลิว|กระเซิง|หน้าม้า|เปีย|หางม้า|บ๊อบ|ของ(?:ฉัน|เธอ|เขา|คุณ|นาย|พี่|น้อง))/u;
const contHairBeforeRe=/(?:ตัด|สระ|หวี|ทำ|ย้อม|ดัด|มัด|ถัก|ลูบ|จับ|ดึง|กระชาก|เป่า|เช็ด|ไว้|โกน|เสย|ปัด|ทัด|ทรง|เส้น|ปลาย|โคน|สี|กลิ่น|ตรวจดู|จัด|เกล้า|สาง|ขยี้)$/u;
const contHairPossBeforeRe=/(?:สี|กลิ่น|ทรง|เส้น|ปลาย|โคน|สภาพ|ความยาว)$/u;
const contSubjPrefix='(?:^|[\\s!?…。,]|แต่|เพราะ|ถ้า|ว่า|งั้น|แล้ว|ส่วน|หรือ|ถึง|เมื่อ|ตอน|จน|หาก)';
const contVerbs='(?:จะ|ไม่|ก็|กำลัง|เคย|ยัง|เพิ่ง|แค่|คง|อาจ|น่าจะ|ควร|ได้|โดน|ถูก|อยาก|คิด|ขอ(?!ง)|รู้สึก|ต้อง|ชอบ|รัก|เกลียด|โกรธ|ห่วง|เป็น|อยู่|มี|รู้|เข้าใจ|เห็น|มอง|ฟัง|ได้ยิน|พูด|บอก|ถาม|ตอบ|เรียก|ทำ|ไป|มา|กลับ|รอ|ช่วย|ลืม|จำ|เชื่อ|ไว้ใจ|ไว้วางใจ|กลัว|เจ็บ|หิว|เหนื่อย|ง่วง|ดีใจ|เสียใจ|ยินดี|พร้อม|โอเค|สบายดี|ไหว|แน่ใจ|มั่นใจ|สงสัย|หวัง|สัญญา|สาบาน|รับปาก|ตาม|หา|เจอ|พบ|กิน|ทาน|ดื่ม|นอน|ตื่น|เดิน|วิ่ง|หนี|สู้|แพ้|ชนะ|ตาย|รอด|เลือก|ยอม|หยุด|เริ่ม|เลิก|ลอง|ส่ง|รับ|เก็บ|ทิ้ง|ซื้อ|ขาย|จ่าย|เปิด|ปิด|ใช้|เอา|ให้|พา|ถือ|กอด|จูบ|เอง|ด้วย|คนเดียว)';
const contObjPrefix='(?:ของ|กับ|ให้|เพื่อ|ถึง|ต่อ|ตัว|ช่วย|บอก|เชื่อ|ไว้ใจ|ไว้วางใจ|รอ|ตามหา|ตาม|มาหา|ไปหา|หา|มอง|ฟัง|ถาม|เรียก|เจอ|พบ|รัก|ชอบ|เกลียด|โกรธ|คิดถึง|เป็นห่วง|ห่วง|เข้าใจ|ขอโทษ|กอด|จูบ|พา|ปล่อย|ทิ้ง|ปกป้อง|แคร์|เพื่อน|พ่อ|แม่|พี่|น้อง|ครอบครัว|บ้าน|ห้อง|รถ|หัวใจ|ชีวิต|แฟน|สามี|ภรรยา|คนรัก|หัวหน้า|เจ้านาย)';
const contObjAfter='(?=$|[\\s,.!?…]|นะ|สิ|หน่อย|ด้วย|ก่อน|มาก|ไหม|มั้ย|หรือเปล่า|ได้ไหม|เหรอ|จริง|ครับ|ค่ะ|คะ|แล้ว|อยู่|เหมือนกัน|เลย|ตลอด|ได้|ไม่|ก็|จะ|ที่|นี้|นั้น|กำลัง|ยัง|เพิ่ง|เคย|คง|อาจ|ต้อง|อยาก|เถอะ|ไว้|เถิด|ซะ|ที|บ้าง)';

function findFirstSelfPronoun(text, allowKha) {
  const group=allowKha?'(ฉัน|ผม|ข้า|หนู)':'(ฉัน|ผม)';
  const subjRe=new RegExp(`(${contSubjPrefix})${group}(?=${contVerbs})`,'gu');
  const objRe=new RegExp(`(${contObjPrefix})${group}${contObjAfter}`,'gu');
  let best=null;
  for (const re of [subjRe,objRe]) {
    for (const m of text.matchAll(re)) {
      const idx=m.index+m[1].length;
      const word=m[2];
      const after=text.slice(idx+word.length);
      const beforeWord=text.slice(Math.max(0,idx-12),idx);
      const beforePrefix=text.slice(Math.max(0,m.index-12),m.index);
      if (word==='ผม' && (contHairAfterRe.test(after) || contHairBeforeRe.test(beforeWord) || (m[1]==='ของ' && contHairPossBeforeRe.test(beforePrefix)))) continue;
      if (m[1]==='ของ' && word==='ฉัน' && /ผม$/.test(beforePrefix)) continue;
      if (!best || idx<best.idx) best={idx,word};
    }
  }
  return best?.word || '';
}

function replaceSelfPronounConsistent(text, target, allowKha) {
  const group=allowKha?'(ฉัน|ผม|ข้า|หนู)':'(ฉัน|ผม)';
  const subjRe=new RegExp(`(${contSubjPrefix})${group}(?=${contVerbs})`,'gu');
  const objRe=new RegExp(`(${contObjPrefix})${group}${contObjAfter}`,'gu');
  let out=text.replace(subjRe,(all,prefix,word,offset,full)=>{
    const idx=offset+prefix.length;
    const after=full.slice(idx+word.length);
    const beforeWord=full.slice(Math.max(0,idx-12),idx);
    if (word==='ผม' && (contHairAfterRe.test(after) || contHairBeforeRe.test(beforeWord))) return all;
    return prefix+target;
  });
  out=out.replace(objRe,(all,prefix,word,offset,full)=>{
    const idx=offset+prefix.length;
    const after=full.slice(idx+word.length);
    const beforePrefix=full.slice(Math.max(0,offset-12),offset);
    if (word==='ผม' && (contHairAfterRe.test(after) || (prefix==='ของ' && contHairPossBeforeRe.test(beforePrefix)))) return all;
    if (prefix==='ของ' && word==='ฉัน' && /ผม$/.test(beforePrefix)) return all;
    return prefix+target;
  });
  return out;
}

function continuationFlow(a,b) {
  const srcA=String(a.original||'').trim();
  const srcB=String(b.original||'').trim();
  const sameExplicitSpeaker=Boolean(a.speaker && b.speaker && a.speaker===b.speaker);
  const isContinuation=((!/[.!?。！？]["'”»」』]?$/u.test(srcA) || /(?:…|\.{3}|,|—|–)$/u.test(srcA))
    && continuationStartRe.test(srcB)) || continuationThaiRe.test(b.thai.trim());
  if ((!isContinuation && !sameExplicitSpeaker) || /\r|\n/u.test(b.thai)) return b.thai;
  let out=b.thai;
  if (isContinuation) {
    out=out
      .replace(/^(…\s*)?(?:แต่ทว่า|อย่างไรก็ตาม)\s*/u,'$1แต่')
      .replace(/^(…\s*)?(?:ดังนั้น|เพราะฉะนั้น)\s*(ฉัน|ผม|เรา|หนู|เขา|เธอ)?(?:จึง)?(?=ต้อง|อยาก|จะ|ไม่|มา|ไป|กลับ|ตัดสินใจ|เลย)/u,
        (_,lead='',subj='')=>lead+subj+'ก็เลย')
      .replace(/^(…\s*)?นอกจากนี้\s*/u,'$1แถมยัง');
  }
  const continuationNoConflict=!(a.speaker && b.speaker && a.speaker!==b.speaker)
    && !(a.speaker && b.listener && a.speaker===b.listener);
  if (sameExplicitSpeaker || (isContinuation && continuationNoConflict && !a.speaker && !b.speaker && !/[?？]/u.test(srcA))) {
    const prevPron=findFirstSelfPronoun(a.thai,sameExplicitSpeaker);
    if (prevPron) {
      out=replaceSelfPronounConsistent(out,prevPron,sameExplicitSpeaker);
    }
  }
  // Keep polite ending consistent when two adjacent bubbles share the same explicit speaker.
  if (sameExplicitSpeaker) {
    const endA=a.thai.match(/(ครับ|ค่ะ|คะ)(?=$|[\s!?！？.,…ฯ。])/u)?.[1];
    if (endA==='ครับ') {
      out=out.replace(/(?:ค่ะ|คะ)(?=$|[\s!?！？.,…ฯ。])/gu,(word,index)=>{
        const before=out.slice(Math.max(0,index-30),index);
        if (word==='คะ' && /(?:โย|รา|อุท)$/.test(before)) return word;
        return 'ครับ';
      });
    } else if (endA==='ค่ะ' || endA==='คะ') {
      out=out.replace(/ครับ(?=$|[\s!?！？.,…ฯ。])/gu,(_,index)=>{
        const before=out.slice(Math.max(0,index-30),index);
        const question=/(?:นะ|ไหม|มั้ย|เหรอ|หรือ|เปล่า|อะไร|ทำไม|ใคร|ไหน|ยังไง|เมื่อไร|เมื่อไหร่|กี่โมง|เท่าไร|เท่าไหร่)$/.test(before)
          || /^\s*[?？]/.test(out.slice(index+4));
        return question?'คะ':'ค่ะ';
      });
    }
  }
  return out;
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
    if (!eligible(a)) continue;
    if (i && (a.panelPath!==b.panelPath || JSON.stringify(a.panel)!==JSON.stringify(b.panel))) continue;
    if (partners(a,b)) {
      const echo=echoQuestion(a,b,language,auto || language==='auto') || agreement(a,b) || thanks(a,b) || apologyReply(a,b);
      if (echo) { b.thai=echo; continue; }
    }
    if (a.speaker && b.speaker && a.speaker===b.speaker || partners(a,b)) {
      b.thai=continuationFlow(a,b);
    }
  }
}
