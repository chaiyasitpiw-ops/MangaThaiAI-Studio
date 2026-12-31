// Advisory only. Keep the original wording available for comparison.
import { EXTRA_SOUND_CHOICES, resolveLangKey } from './source-languages.js';
import { notYet, ambiguousReading } from './thai-dialogue.js';
import { exactTerm } from './glossary-match.js';

const guides = {
  jp: 'Japanese: resolve omitted subjects, honorifics, senpai, dialect and keigo by relationship. お前 addresses the listener.',
  kr: 'Korean: distinguish kinship from address, age and speech levels. Keep name stems, interpret 오빠/누나/형/언니 in context.',
  cn: 'Chinese: render chengyu idiomatically. Keep sect titles, cultivation stages and ranks consistent. 师兄 names the listener.',
  en: 'English: preserve sarcasm, puns and phrasal verbs. Bro/dude as address does not identify the speaker.',
  ru: 'Russian: resolve case, diminutives and ты/вы. Past tense gender follows the subject, not necessarily the speaker.',
  es: 'Spanish: preserve regional idioms and tú/vos/usted. Resolve dropped subjects and grammatical agreement.',
  pt: 'Portuguese: distinguish você, tu and o senhor. Preserve regional idioms and implied subjects.',
  id: 'Indonesian: distinguish aku/saya, kamu/Anda, kak and pak/bu. Preserve informal particles and reduplication.',
  vi: 'Vietnamese: resolve anh, chị, em, cô, chú by relative age and role, including self-reference.',
  fr: 'French: preserve tu/vous, register, idioms and negation even with omitted ne.',
  de: 'German: distinguish du/ihr/Sie, use case to resolve roles, rejoin separable verbs and preserve modal nuance.'
};
export function languageGuide(lang, protagonist = 'auto', style = {}, sampleText = '') {
  const key = resolveLangKey(lang, sampleText);
  const prefs = [];
  if (key === 'jp' || lang === 'auto') {
    if (style?.jpHonorific === 'keep') prefs.push('Keep Japanese honorifics (-ซัง/-คุง/-จัง/-ซามะ/-เซนไป).');
    if (style?.jpNameOrder === 'givenFirst') prefs.push('Use Given-Name Family-Name order.');
    else if (style?.jpNameOrder === 'familyFirst') prefs.push('Use Family-Name Given-Name order.');
  }
  if ((key === 'cn' || lang === 'auto') && style?.cnRomanize === 'teochew') {
    prefs.push('Use classic Teochew/Hokkien wuxia romanization for martial names and sects.');
  }
  if ((key === 'kr' || lang === 'auto') && style?.krRomanize === 'royal') {
    prefs.push('Use Royal Society Thai transcription for Korean names.');
  }
  return [guides[lang] || guides[key] || 'Infer the source language from the dialogue.',
    ...prefs,
    protagonist === 'auto' ? '' : 'Only the identified protagonist is ' + protagonist + '.',
    'Resolve each speaker separately. Never infer gender from genre, partner, addressee or turn order. Do not copy a previous speaker’s endings. Omit uncertain pronouns/endings. Never add ครับ/ค่ะ/คะ to ambiguous lines. Preserve relationships, mood, catchphrases and changes of register.',
    'Read neighboring turns together. Link split clauses without moving facts between bubbles. For a clear short answer echo the Thai verb (เข้าใจไหม → ไม่เข้าใจ). Keep uncertain replies neutral. Preserve the order of causes and events without inventing a destination or time of day.',
    'Keep agency, double negatives, conditions, probability, time and quantities intact. Add no facts or profanity. Fit concise Thai to each bubble.'
  ].filter(Boolean).join(' ');
}

const thaiDigits = ['ศูนย์','หนึ่ง','สอง','สาม','สี่','ห้า','หก','เจ็ด','แปด','เก้า'];
const units = { สิบ:10, ร้อย:100, พัน:1000, หมื่น:10000, แสน:100000, ล้าน:1000000 };
const numeral = /ศูนย์|หนึ่ง|เอ็ด|ยี่|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน/g;
function numericThai(token) {
  let total = 0, digit = null;
  for (const part of token.match(numeral)) {
    if (part === 'ล้าน') total = (total + (digit ?? 0) || 1) * 1000000;
    else if (units[part]) total += (digit ?? 1) * units[part];
    else {
      digit = part === 'เอ็ด' ? 1 : part === 'ยี่' ? 2 : thaiDigits.indexOf(part);
      continue;
    }
    digit = null;
  }
  return String(total + (digit ?? 0));
}
const numbers = s => (s.normalize('NFKC').replace(/[๐-๙]/g, d => String(d.charCodeAt(0)-0x0e50))
  .replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1').match(/\d+(?:\.\d+)?/g) || []).sort();
const written = new RegExp('(?:' + numeral.source + ')+', 'g');
const english = 'zero one two three four five six seven eight nine ten'.split(' ');
export function mismatchedNumbers(source, thai) {
  const a = numbers(source.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten)(?= (?:days?|hours?|minutes?|years?|times?|people|coins?)\b)/gi,
    word => String(english.indexOf(word.toLowerCase()))));
  if (!a.length) return false;
  const b = numbers(thai);
  if (a.join('|') === b.join('|')) return false;
  // Avoid substring matches such as สาม in สามารถ and หก in หกล้ม.
  const words = thai.replace(/สามารถ|สามี|หกล้ม|หกเลอะ|สี่เหลี่ยม|ครั้งเดียว/g, w => w === 'ครั้งเดียว' ? '1' : ' ');
  return a.join('|') !== numbers(words.replace(written, t => ' '+numericThai(t)+' ')).join('|');
}

// Advisory only. Use explicit subjects and objects, including colloquial and period Thai.
const agency = [
  [/\bI (?:helped|saved|called|hit) you\b|私があなたを助け|我帮了你|我幫了你|내가 널 도왔|te ayudé|я помог(?:ла)? тебе|eu te ajudei|je t[’']ai aidé|ich habe dir geholfen|aku membantumu|tôi đã giúp bạn/iu, /(?:คุณ|เธอ|นาย|แก|เจ้า|ท่าน)(?:เป็นคน)?(?:ช่วย|โทรหา|ตี)(?:ฉัน|ผม|ข้า|เรา)/],
  [/\byou (?:helped|saved|called|hit) me\b|あなたが私を助け|你帮了我|你幫了我|네가 날 도왔|me ayudaste|ты помог(?:ла)? мне|você me ajudou|tu m[’']as aidé|du hast mir geholfen|kamu membantuku|bạn đã giúp tôi/iu, /(?:ฉัน|ผม|ข้า|เรา)(?:เป็นคน)?(?:ช่วย|โทรหา|ตี)(?:คุณ|เธอ|นาย|แก|เจ้า|ท่าน)/],
  [/(?:彼|彼女)が私を助け|[他她]帮了我|그가 나를 도왔|(?:he|she) helped me|me ayudó|он помог мне/iu, /(?:ฉัน|ผม|เรา)ช่วย(?:เขา|เธอ)/],
  [/私が(?:彼|彼女)を助け|我帮了[他她]|I helped (?:him|her)/iu, /(?:เขา|เธอ)ช่วย(?:ฉัน|ผม|เรา)/]
];
export function languageWarnings(source, thai) {
  const notes = [];
  const speech = '(?:บอก|กล่าว|พูด|คิด|อ้าง|ยืนยัน)';
  if (/\b(?:did(?:n['’]t| not)|never|do(?:n['’]t| not))\s+(?:say|tell|think|claim|confirm)\b/i.test(source) &&
      new RegExp(speech+'.{0,36}(?:ไม่|มิได้)').test(thai) && !new RegExp('(?:ไม่(?:ได้|เคย)?|มิได้)'+speech).test(thai))
    notes.push('ตรวจตำแหน่งคำปฏิเสธ');
  if (/\b(?:said|told|thought|claimed)\b.{1,40}\b(?:did not|didn['’]t|never|wasn['’]t)\b/i.test(source) &&
      new RegExp('ไม่(?:ได้|เคย)?'+speech).test(thai)) notes.push('ตรวจตำแหน่งคำปฏิเสธ');
  if (/\b(?:he|she) (?:saved|killed|kissed|betrayed|attacked) me\b/i.test(source) &&
      /(?:ฉัน|ผม|ข้า|เรา)(?:ช่วย|ฆ่า|จูบ|หักหลัง|โจมตี)(?:เขา|เธอ)/.test(thai)) notes.push('ผู้กระทำและผู้รับการกระทำ');
  if (/\b(?:yesterday|last night)\b/i.test(source) && /พรุ่งนี้|คืนพรุ่งนี้/.test(thai)) notes.push('เวลาขัดกัน');
  if (/ยัง/.test(thai) && /(?:ยัง|ไป|มา|กลับ|เสร็จ|จบ|ถึง)แล้ว/.test(thai) && !/ยังไม่|ยังไม่ได้/.test(thai) &&
      notYet.test(source))
    notes.push('ตรวจว่าเหตุการณ์เกิดขึ้นแล้วหรือยัง');
  // A refusal can be the second sentence. A standalone "ไม่!" in the
  // first one does not by itself preserve the instruction that follows.
  const commands = source.split(/[.!！?？。;,，、]+/u).map(s=>s.trim().replace(/^¡/u,''));
  if (commands.some(s=>/^(?:(?:do not|don['’]t|never)\s+(?:go|run|touch|move|open|enter|let|fire|shoot)\b|行くな|触(?:るな|らないで)|動くな|撃つな|가지\s*마|만지지\s*마|발포하지\s*마|(?:[别別]|不要)(?:动|動|碰|开火|開火)|no (?:me toques|dispares?|disparen|entres)|não (?:toque|atir|entre)|jangan\b|đừng\s|không được\s|ne (?:me touche|tirez|bouge|touchez) pas|nicht (?:schießen|anfassen|bewegen)|fass mich nicht an|не (?:трогай|стрелять|двигайся))/iu.test(s))
      && !/อย่า|ห้าม|ไม่(?:ได้|ให้|ต้อง|ควร|อนุญาต)|หยุด|งด|มิให้|จงละเว้น/u.test(thai)) notes.push('คำสั่งห้ามอาจหายไป');
  const time=s=>s.normalize('NFKC').replace(/[๐-๙]/g,d=>String(d.charCodeAt(0)-0x0e50)).match(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g);
  const clocks=time(source), targets=time(thai);
  if (clocks?.length && targets?.length && clocks.map(x=>x.padStart(5,'0')).join()!==targets.map(x=>x.padStart(5,'0')).join())
    notes.push('ลำดับเวลาเปลี่ยน');
  if (mismatchedNumbers(source, thai)) notes.push('จำนวนหรือตัวเลข');
  if (agency.some(([a,b]) => a.test(source) && b.test(thai))) notes.push('ผู้กระทำและผู้รับการกระทำ');
  if (/นะค่ะ|(?:ไหม|หรือเปล่า|เหรอ|อย่างไร|ยังไง)ค่ะ|ขอบคุณคะ(?=$|\s|[.!])/.test(thai)) notes.push('คะ / ค่ะ / นะคะ');
  if (/(?:ใคร|ทำไม|อะไร|ไหน|ไง)ว่ะ|จริงวะ(?=$|[.!])/.test(thai)) notes.push('วะ / ว่ะ');
  if (/(?:^|\s)[ัิ-ฺ็-๎]|[่-๋]{2}|[ิ-ื]{2}|[่-๋][ิ-ืุู]/.test(thai)) notes.push('สระหรือวรรณยุกต์');
  if (/([ก-๙]{5,})\s*\1/u.test(thai.slice(0,800)) || /(.{6,})\s+\1/iu.test(source.slice(0,800))) notes.push('ข้อความซ้ำ');
  return notes;
}

const soundChoices = {
  'ドン': ['ปัง!', 'ตึง!', 'ตูม!'], 'ドキドキ': ['ตึกตัก...', 'ตึกตัก ตึกตัก!'],
  '하아': ['เฮ้อ...', 'แฮ่ก...'], '하으응': ['อ๊า...', 'อื้อ...'], '흐읏': ['อื้อ...', 'อึก...'],
  'はぁ': ['แฮ่ก...', 'ฮ้า...', 'เฮ้อ...'], 'んっ': ['อื้อ...', 'อึก...'],
  '화끈': ['ร้อนวูบ', 'ร้อนผ่าว'], '쪽': ['จุ๊บ', 'จูบ'],
  'ㅋㅋㅋ': ['ฮ่าๆ', 'ฮ่าๆๆ'], '두근': ['ตึกตัก', 'ตึก...'],
  '轰': ['ตูม!', 'ครืน!'], 'thump': ['ตุ้บ!', 'ตึกตัก'], 'бам': ['ปัง!', 'โครม!'], 'pum': ['ปัง!', 'ตูม!'],
  ...EXTRA_SOUND_CHOICES
};
export function alternatives(b, glossary = []) {
  const original = b.original?.trim() || '', thai = b.thai || '';
  const sound = original.toLowerCase().replace(/[！!¡…。.ッ]+/gu, '');
  const options = Object.hasOwn(soundChoices, sound) ? [...soundChoices[sound]] : [];
  const choice = ambiguousReading(original,thai);
  if (choice && !b.manual) options.push(...choice.options);
  // Repetition may be intentional. Only offer a shorter alternative.
  const single = thai.slice(0,800).replace(/([ก-๙]{5,})\s*\1/gu,'$1');
  if (thai.length <= 800 && single !== thai) options.push(single);
  const revised = thai.replace(/นะค่ะ/g,'นะคะ').replace(/(ไหม|เหรอ|หรือเปล่า)ค่ะ/g,'$1คะ')
    .replace(/ขอบคุณคะ(?=$|\s|[.!])/g,'ขอบคุณค่ะ').replace(/(ทำไม|อะไร|ไหน|ไง)ว่ะ/g,'$1วะ');
  if (revised !== thai) options.push(revised);
  const short = thai.replace(/มีความรู้สึกว่า/g,'รู้สึกว่า').replace(/ในเวลานี้/g,'ตอนนี้')
    .replace(/ไม่ต้องเป็นกังวล/g,'ไม่ต้องห่วง').replace(/มีความต้องการที่จะ/g,'อยาก')
    .replace(/ในขณะนี้/g,'ตอนนี้').replace(/มีความจำเป็นต้อง/g,'ต้อง')
    .replace(/คุณไม่จำเป็นต้องกังวลเกี่ยวกับฉัน/g,'ไม่ต้องห่วงฉันหรอก').replace(/คุณกำลังทำอะไรอยู่ที่นี่/g,'มาทำอะไรที่นี่')
    .replace(/ฉันมีความรู้สึกไม่ดีเกี่ยวกับเรื่องนี้/g,'สังหรณ์ใจไม่ดีเลย');
  if (short.length < thai.length) options.push(short);
  const exact = exactTerm(glossary, original);
  if (exact) options.push(exact.target);
  return [...new Set(options)].filter(t => t && t !== thai);
}

// Require multiple cues for Latin scripts. A name, borrowed word or isolated sound is weak evidence.
export function dialogueLanguage(text, fallback) {
  const sample = text.normalize('NFC').toLowerCase();
  const count = pattern => (sample.match(pattern) || []).length;
  if (count(/[가-힣]/gu) >= 3) return 'kr';
  if (count(/[ぁ-ゖァ-ヺ]/gu) >= 2) return 'jp';
  if (count(/[а-яё]/gu) >= 4) return 'ru';
  if (count(/[一-龯]/gu) >= 5 && !/[ぁ-ヿ]/u.test(sample) && fallback !== 'jp') return 'cn';
  const clues = {
    en:'you your the this that have what she they with are can will not was',
    es:'qué cómo estás usted eres tienes pero los las para estoy una porque quiero',
    pt:'não você vocês também uma está isso que então meu minha muito tenho',
    fr:'vous suis êtes pas les des une nous est dans mon pourquoi dernier pour avec',
    de:'ich du der die das ist nicht wir sie habe dich und jetzt noch',
    id:'aku kamu saya tidak bisa yang ini kita sudah belum harus untuk akan',
    vi:'tôi bạn không anh chị đang em một này phải được chúng đã chưa'
  };
  const words = new Set(sample.match(/\p{L}+/gu));
  const scores = Object.entries(clues).map(([lang,list]) =>
    [lang,list.split(' ').filter(w=>words.has(w)).length]).sort((a,b)=>b[1]-a[1]);
  return scores[0][1] >= 2 && scores[0][1] > scores[1][1] ? scores[0][0] : fallback;
}
