import { applySpeakerVoice } from './scene-language.js';
import { termSources, simplifyHan } from './glossary-match.js';
import { genrePolish, fallbackDialogue } from './genre-guides.js';
export { TONE_PRESETS } from './translation-style.js';

export const FONT_PRESETS = {
  mali: { name: 'Mali (การ์ตูนน่ารัก)', css: "'Mali', sans-serif" },
  kanit: { name: 'Kanit (โชเน็นคมชัด)', css: "'Kanit', sans-serif" },
  chakrapetch: { name: 'Chakra Petch (ไซไฟ/เกม)', css: "'Chakra Petch', sans-serif" },
  sriracha: { name: 'Sriracha (ลายมือพู่กัน)', css: "'Sriracha', cursive" },
  itim: { name: 'Itim (อ่านสบายตา)', css: "'Itim', cursive" }
};

export const LANG_PRESETS = {
  auto: { label: '🌐 อัตโนมัติ', tesseract: 'eng', apiCode: 'autodetect' },
  kr: { label: '🇰🇷 เกาหลี', tesseract: 'kor', apiCode: 'ko' },
  jp: { label: '🇯🇵 ญี่ปุ่น', tesseract: 'jpn', apiCode: 'ja' },
  en: { label: '🇺🇸 อังกฤษ', tesseract: 'eng', apiCode: 'en' },
  es: { label: '🇪🇸 สเปน', tesseract: 'spa', apiCode: 'es' },
  pt: { label: '🇵🇹 โปรตุเกส', tesseract: 'por', apiCode: 'pt' },
  id: { label: '🇮🇩 อินโดนีเซีย', tesseract: 'ind', apiCode: 'id' },
  vi: { label: '🇻🇳 เวียดนาม', tesseract: 'vie', apiCode: 'vi' },
  fr: { label: '🇫🇷 ฝรั่งเศส', tesseract: 'fra', apiCode: 'fr' },
  de: { label: '🇩🇪 เยอรมัน', tesseract: 'deu', apiCode: 'de' },
  cn: { label: '🇨🇳 จีน', tesseract: 'chi_sim', apiCode: 'zh-CN' },
  ru: { label: '🇷🇺 รัสเซีย', tesseract: 'rus', apiCode: 'ru' }
};

/**
 * Fix ALL-CAPS English/Spanish comic text & common OCR spacing artifacts BEFORE sending to translator.
 * Google Translate produces MUCH more natural Thai on proper sentence-case Latin dialogue than ALL CAPS!
 */
export function normalizeEnglishComicText(text, langKey = 'en') {
  if (!text) return '';
  let t = String(text).replace(/\s+/g, ' ').trim();

  if (langKey === 'en') t = t.replace(/(^|\s)\|(?=\s+[a-zA-Z])/g, '$1I');
  // Fix common comic OCR misreads (e.g., "| am", "don ' t", "¡ Qué")
  t = t
    .replace(/([¡¿])\s+/g, '$1')
    .replace(/\s+(['’])\s*(s|t|m|re|ve|ll|d)\b/gi, "'$2")
    .replace(/\s+([,?!.:;])/g, '$1')
    .replace(/([?!.])([A-Za-z\u00C0-\u024F])/g, '$1 $2');

  // If text is mostly ALL CAPS Latin (>72% uppercase letters), convert to clean sentence case!
  const letters = t.match(/[a-zA-Z\u00C0-\u024F]/g) || [];
  const uppers = t.match(/[A-Z\u00C0-\u00D6\u00D8-\u00DE]/g) || [];
  if (['en','es'].includes(langKey) && !/\b(?:HP|MP|XP|NPC|RPG|SSS|DNA|AI|ID|UI)\b/.test(t) && letters.length >= 4 && uppers.length / letters.length > 0.72) {
    t = t.toLowerCase();
    // Capitalize start of string, after sentence punctuation, and after opening ¡ / ¿
    t = t.replace(/(^\s*|[.!?]\s+|[¡¿]+)([a-z\u00DF-\u00F6\u00F8-\u00FF])/g, (_, p, c) => p + c.toUpperCase());
    // Capitalize English standalone "i" and contractions "i'm", "i'll", "i've", "i'd"
    if (langKey === 'en') {
      t = t.replace(/\bi(?=('m|'ll|'ve|'d|\b))/g, 'I');
    }
  }

  return t.trim();
}

export function stripUnbalancedOuterQuotes(str) {
  let t = String(str || '').trim();
  const pairs = [['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’']];
  for (const [openQ, closeQ] of pairs) {
    const starts = t.startsWith(openQ);
    const ends = t.endsWith(closeQ);
    if (starts && !ends) {
      if (openQ === closeQ ? (t.match(new RegExp(`\\${openQ}`, 'g')) || []).length % 2 === 1 : !t.includes(closeQ)) {
        t = t.slice(openQ.length).trim();
      }
    } else if (ends && !starts) {
      if (openQ === closeQ ? (t.match(new RegExp(`\\${closeQ}`, 'g')) || []).length % 2 === 1 : !t.includes(openQ)) {
        t = t.slice(0, -closeQ.length).trim();
      }
    }
  }
  return t;
}

/**
 * Normalize NFC Unicode & fix common Hangul OCR character confusions before translation.
 */
export function normalizeKoreanOcrText(text) {
  if (!text) return '';
  let t = String(text)
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,?!…])/g, '$1')
    .replace(/색스/g, '섹스')
    .replace(/야이니까/g, '아이니까')
    .replace(/야이는/g, '아이는')
    .replace(/결지도/g, '걸지도')
    .replace(/지진\s*기분/g, '지친 기분')
    .replace(/작하잖아/g, '착하잖아')
    .replace(/작하고/g, '착하고')
    .replace(/^에이([가-힣]{2,})/, '에이... $1')
    .replace(/([가-힣])에\s+내해(?:\s|$)/g, '$1에 대해 ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripUnbalancedOuterQuotes(t);
}

// Direct manga/manhwa slang & catchphrase dictionary
// Exact matches only. A single Hangul syllable can also be dialogue.
const KOREAN_EFFECTS = new Map(Object.entries({
  '찰칵': 'แชะ', '찰칵찰칵': 'แชะ แชะ', '딸깍': 'คลิก', '철컥': 'แกร๊ก',
  '찰칵찰칵찰칵': 'แชะ แชะ แชะ', '찰칵찰칵찰칵찰칵': 'แชะ แชะ แชะ แชะ',
  '쿵': 'ตุ้บ', '쿵쿵': 'ตุ้บ ตุ้บ', '쾅': 'โครม', '쾅쾅': 'โครม โครม',
  '두근': 'ตึกตัก', '두근두근': 'ตึกตัก ตึกตัก', '똑똑': 'ก๊อก ก๊อก',
  '짝짝': 'แปะ แปะ', '뚜벅뚜벅': 'ตึก ตึก', '부스럭': 'สวบ', '스윽': 'ฟุ่บ',
  '휙': 'ฟึ่บ', '와장창': 'เพล้ง', '띠링': 'ติ๊ง', '딩동': 'ติ๊งต่อง',
  '하으응': 'อ๊า...', '흐읏': 'อื้อ...', '하앗': 'ฮ้า...', '아앗': 'อ๊ะ...',
  '후아': 'ฮ้า...', '쪽': 'จุ๊บ', '화끈': 'ร้อนวูบ', '움찔': 'สะดุ้ง',
  '흠칫': 'สะดุ้ง', '바들': 'สั่นเทิ้ม', '바들바들': 'สั่นเทิ้ม',
  '부들부들': 'สั่นเทิ้ม', '찌릿': 'แปลบ', '꿀꺽': 'อึก', '꼴깍': 'อึก',
  '훌쩍': 'ฮึก...'
}));

export function koreanEffect(text) {
  const key = String(text || '').normalize('NFC').replace(/[\s!！.…~·-]/gu, '');
  return KOREAN_EFFECTS.get(key);
}

export const SLANG_MAP = {
  // Japanese
  'おい、待てよ': 'เฮ้ย! รอก่อนสิ!',
  'おい、待てよ！': 'เฮ้ย! รอก่อนสิ!',
  '待て': 'หยุดเดี๋ยวนี้นะ!',
  'もう遅いぞ': 'สายไปแล้วล่ะ...',
  'もう遅いぞ…': 'สายไปแล้วล่ะ...',
  'もう遅いよ': 'สายไปแล้วล่ะ...',
  '行くぞ': 'ลุยกันเลย!',
  '行くぞ！': 'ลุยกันเลย!',
  '何だと': 'ว่าไงนะ...!',
  'なんだと': 'ว่าไงนะ...!',
  '嘘だろ': 'โกหกน่า...!',
  'まさか': 'หรือว่าจะเป็นไปได้ว่า...!',
  '信じられない': 'ไม่อยากจะเชื่อเลย...!',
  '馬鹿な': 'บ้าไปแล้ว... เป็นไปไม่ได้!',
  '貴様': 'หนอย... แก!',
  'てめえ': 'ไอ้เวรเอ๊ย!',
  'くそっ': 'โธ่เว้ย!',
  'ちくしょう': 'เจ็บใจนัก!',
  '覚悟しろ': 'เตรียมใจไว้ได้เลย!',
  '許さない': 'ฉันไม่ยกโทษให้แกแน่!',
  '逃げろ': 'หนีเร็วเข้า!',
  'ふふ': 'หึหึ...',
  'ありがとう': 'ขอบใจนะ',
  'ごめん': 'โทษทีนะ',
  '助けて': 'ช่วยด้วย!',
  '大丈夫': 'ไม่เป็นไรใช่ไหม',
  'わかった': 'เข้าใจแล้วล่ะ',
  'バカ': 'เจ้าบ้าเอ๊ย...!',
  'うるさい': 'หนวกหูจริง!',
  // Korean
  '아': 'อ่า...',
  '아.': 'อ๊ะ...',
  '아..': 'อ๊ะ...',
  '...아.': 'อ๊ะ...',
  '아...': 'อ๊ะ...',
  '어': 'เอ๊ะ',
  '어?': 'เอ๊ะ?',
  '응': 'อืม',
  '네': 'ได้เลย',
  '뭐?': 'อะไรนะ?',
  '왜?': 'ทำไมเหรอ?',
  '헉': 'เฮือก!',
  '칫': 'ชิ!',
  '후...': 'เฮ้อ...',
  '하': 'เฮ้อ...',
  '하아': 'เฮ้อ...',
  '하앗': 'ฮ้า...',
  '하ot.': 'ฮ้า...',
  '아그래?': 'อ้อ... งั้นเหรอ?',
  '아... 그래?': 'อ้อ... งั้นเหรอ?',
  '가자~': 'ไปกันเลย~',
  '긁적': 'เกาหัว',
  '힐끔': 'ชำเลือง',
  '힐끔..': 'ชำเลือง...',
  '누나, 일어났어?': 'พี่ ตื่นแล้วเหรอ?',
  '두근': 'ตึกตัก',
  '두큰': 'ตึกตัก',
  '스윽': 'ฟุ่บ',
  '스욕': 'ฟุ่บ',
  '푸쇼': 'ฟู่',
  '꼴깍': 'อึก',
  '꼴각': 'เอื๊อก',
  '오물 오물': 'งั่มๆ',
  '끼익': 'เอี๊ยด...',
  '꾸욱': 'อึก...',
  '깨작': 'เขี่ยๆ',
  '아아니이': 'ม-ไม่นะ',
  '뭐야': 'อะไรกันเนี่ย?!',
  '뭐라고': 'ว่าไงนะ?!',
  '잠깐': 'เดี๋ยวก่อน!',
  '잠깐만': 'เดี๋ยวก่อนสิ!',
  '안 돼': 'ไม่นะ... อย่านะ!',
  '안돼': 'ไม่ได้นะ!',
  '제발': 'ขอร้องล่ะ...',
  '미쳤어': 'บ้าไปแล้วเหรอ?!',
  '그만해': 'พอได้แล้ว!',
  '괜찮아': 'ไม่เป็นไรหรอก',
  '고마워': 'ขอบใจนะ',
  '미안해': 'ขอโทษนะ',
  '살려줘': 'ช่วยด้วย!',
  '가자': 'ไปกันเลย!',
  '죽어': 'ไปตายซะ!',
  '휘익': 'ฟิ้ว',
  '부스럭': 'สวบสาบ',
  '주욱': 'รูด...',
  '주우욱': 'รูด...',
  '우욱': 'อึก...',
  '바들': 'สั่นเทิ้ม',
  '바들바들': 'สั่นเทิ้ม...',
  '흠칫': 'สะดุ้ง!',
  '흐읏': 'อื้อ...',
  '하아..': 'อ่า...',
  '아앗': 'อ๊ะ...!',
  '아앗~': 'อ๊า~',
  '쪽': 'จุ๊บ',
  '덥석': 'หมับ!',
  '철컥': 'แกร๊ก',
  '탁': 'ตึง',
  '쿵': 'ตุ้บ',
  '번쩍': 'วูบ!',
  '하으응': 'อ๊า...',
  '하으응..': 'อ๊า...',
  '화끈': 'ร้อนวูบ',
  '움찔': 'สะดุ้ง!',
  'はぁ…はぁ…': 'แฮ่ก…แฮ่ก…',
  'んっ…': 'อื้อ…',
  'ドキドキ': 'ตึกตัก',
  'ドンッ': 'ตูม!',
  'ドン': 'ตูม!',
  '轰': 'ตูม',
  'тук-тук': 'ก๊อก ก๊อก',
  'crash': 'โครม!',
  'pum': 'ปัง!'
};

// Never insert interjections or a sentence break into a subordinate clause.
// In particular, "ได้" can also begin ได้รับ / ได้ยิน or occur in a second clause.
const LLM_SAFE_SMOOTH_RULES = [
  [/อย่างแท้จริง/g, 'จริงๆ'],
  [/ใน(?:ขณะ|เวลา)นี้/g, 'ตอนนี้'],
  [/^ฉันไม่สามารถเชื่อได้(?:เลย)?(?=$| จริงๆ)/u, 'ไม่อยากจะเชื่อเลย!'],
  [/^มันเป็นไปไม่ได้(?=$| จริงๆ$|[!！…]+$)/u, 'เป็นไปไม่ได้น่า'],
  [/^อะไรคือสิ่งนี้(?=$|[!?？])/u, 'นี่มันอะไรกัน'],
  [/^นี่คืออะไรกันแน่/u, 'นี่มันอะไรกันแน่'],
  [/\s+([!?…])/g, '$1']
];

const compactAbility = [/ไม่สามารถ(ทำ(?:อะไร|เช่นนั้น|แบบนั้น)?|ไป|มา|อยู่|กลับ|รอ|รอคอย|ขยับ|ขยับตัว|เดิน|วิ่ง|หนี|หนีรอด|หยุด|หยุดยั้ง|เข้าใจ|พูด|พูดคุย|บอก|ช่วย|ยอมรับ|ยอมแพ้|ลืม|จำ|ทน|เชื่อ|เชื่อใจ|ไว้ใจ|สู้|ต่อสู้|คิด|มองเห็น|ได้ยิน|รู้สึก|สัมผัส|ควบคุม|ปกป้อง|ปล่อย|อภัย|ยกโทษ|ตัดสินใจ|อธิบาย|เปลี่ยนแปลง|หลีกเลี่ยง|ปฏิเสธ|นอนหลับ|หายใจ)ได้(?=$|เลย|อีก|แล้ว|หรอก|ครับ|ค่ะ|[\s.!?…])/gu, '$1ไม่ได้'];
const SHARED_SMOOTH_RULES = [
  ...LLM_SAFE_SMOOTH_RULES,
  [/^นี่คืออะไร(?=$|[!?？])/u, 'นี่มันอะไรกัน'],
  [/^คุณกำลังล้อเล่น(?:กับฉัน)?ใช่ไหม(?=$|[!?？])/u, 'ล้อกันเล่นใช่ไหมเนี่ย'],
  [/^ฉันหวังว่า/u, 'หวังว่า'],
  [/^ฉันเกรงว่า/u, 'เกรงว่า'],
  [/^ช่างน่าเสียดาย(?=$|[!…])/u, 'น่าเสียดายจัง'],
  compactAbility,
  [/^มันดูเหมือนว่า/u, 'ดูเหมือนว่า']
];

// Fantasy / Action Manhwa / RPG terms
const RPG_ACTION_RULES = [
  [/ภารกิจ(ย่อย|หลัก)?/g, 'เควสต์$1'],
  [/ทักษะ/g, 'สกิล'],
  [/ผู้เล่น/g, 'เพลเยอร์'],
  [/สมาคม/g, 'กิลด์'],
  [/หัวหน้ามอนสเตอร์/g, 'บอส'],
  [/ความเสียหาย/g, 'ดาเมจ'],
  [/พลังเวทมนตร์/g, 'มานา'],
  [/รายการไอเท็ม/g, 'ไอเทม'],
  [/ไอเท็ม/g, 'ไอเทม']
];

export const NATURAL_THAI_RULES = [
  ...SHARED_SMOOTH_RULES,
  ...RPG_ACTION_RULES
];

export function applyGlossary(text, glossaryList = [], options = {}) {
  if (!text || !glossaryList.length) return text;
  const preserveKoParticles = Boolean(options?.preserveKoreanParticles);
  let out = String(text);
  for (const g of glossaryList) {
    if (!g?.source || !g?.target) continue;
    const target = String(g.target);
    for (const alias of termSources(g)) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const left = /^[a-z0-9\u00c0-\u024f]/i.test(alias) ? '(?<![a-z0-9\\u00c0-\\u024f])' : '';
      const right = /[a-z0-9\u00c0-\u024f]$/i.test(alias) ? '(?![a-z0-9\\u00c0-\\u024f])' : '';
      const re = new RegExp(left + escaped + right, 'gi');
      if (/[가-힣]/u.test(alias) && !/(?:님|은|는|이|가|을|를|야|아|이는|이가|한테|에게)$/u.test(alias)) {
        out = out.replace(new RegExp(escaped + '(님(?=[^가-힣]|$)|이는|이가|이도|은|는|이|가|을|를|야|아)?', 'gu'), (m, particle = '') => {
          if (particle === '님' && alias.length >= 2) return 'คุณ' + target;
          return preserveKoParticles && particle ? target + particle : target;
        });
      } else {
        out = out.replace(re, () => target);
      }
      if (/[一-龯]/u.test(alias)) {
        const simpAlias = simplifyHan(alias);
        const chars = [...out];
        const simpOut = simplifyHan(out);
        if (simpAlias !== out && simpOut.includes(simpAlias) && chars.length === [...simpOut].length) {
          let rebuilt = '';
          let idx = 0;
          while (idx < simpOut.length) {
            const hit = simpOut.indexOf(simpAlias, idx);
            if (hit === -1) {
              rebuilt += chars.slice(idx).join('');
              break;
            }
            rebuilt += chars.slice(idx, hit).join('') + target;
            idx = hit + simpAlias.length;
          }
          out = rebuilt;
        }
      }
    }
  }
  return out;
}

export function lookupSlang(text) {
  if (!text) return null;
  const cleaned = text.trim();
  if (SLANG_MAP[cleaned]) return SLANG_MAP[cleaned];
  if (/[?？]$/u.test(cleaned)) {
    const question=cleaned.replace(/[?？]+$/u,'').trim();
    if (/^(?:大丈夫|괜찮아)$/u.test(question)) return 'เป็นอะไรไหม?';
    if (/^(?:네|응)$/u.test(question)) return 'หืม?';
    if (question==='わかった') return 'เข้าใจไหม?';
  }
  const lower = cleaned.toLowerCase().replace(/[.!?]+$/, '').trim();
  if (SLANG_MAP[cleaned.toLowerCase()]) return SLANG_MAP[cleaned.toLowerCase()];
  if (SLANG_MAP[lower]) return SLANG_MAP[lower];
  return null;
}

// Apply only to a positively identified speaker, never to an entire page.
export function maleizeThai(text, speakerGender = 'auto') {
  if (!text || (speakerGender !== 'male' && speakerGender !== 'female')) return text || '';
  return applySpeakerVoice({ speakerVoices: [{ name: 'identified', voice: speakerGender }] }, { speaker: 'identified', thai: String(text) });
}

const INLINE_HAIR_AFTER_RE = /^(?:จะ)?(?:ร่วง|ยาว|สั้น|หงอก|เสีย|บาง|ขาด|แห้ง|สวย|นุ่ม|หอม|ดำ|ทอง|แดง|ขาว|น้ำตาล|ยุ่ง|เปียก|ฟู|ตรง|หยิก|หนา|มัน|พันกัน|ปิดหน้า|ปรกหน้า|ปลิว|กระเซิง|หน้าม้า|เปีย|หางม้า|บ๊อบ|ของ(?:ฉัน|เธอ|เขา|คุณ|นาย|พี่|น้อง))/u;
const INLINE_HAIR_BEFORE_RE = /(?:ตัด|สระ|หวี|ทำ|ย้อม|ดัด|มัด|ถัก|ลูบ|จับ|ดึง|กระชาก|เป่า|เช็ด|ไว้|โกน|เสย|ปัด|ทัด|ทรง|เส้น|ปลาย|โคน|สี|กลิ่น|ตรวจดู|จัด|เกล้า|สาง|ขยี้)$/u;
const INLINE_HAIR_POSS_BEFORE_RE = /(?:สี|กลิ่น|ทรง|เส้น|ปลาย|โคน|สภาพ|ความยาว)$/u;
const INLINE_SUBJ_PREFIX = '(?:^|[\\s!?…。,]|แต่|เพราะ|ถ้า|ว่า|งั้น|แล้ว|ส่วน|หรือ|ถึง|เมื่อ|ตอน|จน|หาก)';
const INLINE_VERBS = '(?:จะ|ไม่|ก็|กำลัง|เคย|ยัง|เพิ่ง|แค่|คง|อาจ|น่าจะ|ควร|ได้|โดน|ถูก|อยาก|คิด|ขอ(?!ง)|รู้สึก|ต้อง|ชอบ|รัก|เกลียด|โกรธ|ห่วง|เป็น|อยู่|มี|รู้|เข้าใจ|เห็น|มอง|ฟัง|ได้ยิน|พูด|บอก|ถาม|ตอบ|เรียก|ทำ|ไป|มา|กลับ|รอ|ช่วย|ลืม|จำ|เชื่อ|ไว้ใจ|ไว้วางใจ|กลัว|เจ็บ|หิว|เหนื่อย|ง่วง|ดีใจ|เสียใจ|ยินดี|พร้อม|โอเค|สบายดี|ไหว|แน่ใจ|มั่นใจ|สงสัย|หวัง|สัญญา|สาบาน|รับปาก|ตาม|หา|เจอ|พบ|กิน|ทาน|ดื่ม|นอน|ตื่น|เดิน|วิ่ง|หนี|สู้|แพ้|ชนะ|ตาย|รอด|เลือก|ยอม|หยุด|เริ่ม|เลิก|ลอง|ส่ง|รับ|เก็บ|ทิ้ง|ซื้อ|ขาย|จ่าย|เปิด|ปิด|ใช้|เอา|ให้|พา|ถือ|กอด|จูบ|เอง|ด้วย|คนเดียว)';
const INLINE_OBJ_PREFIX = '(?:ของ|กับ|ให้|เพื่อ|ถึง|ต่อ|ตัว|ช่วย|บอก|เชื่อ|ไว้ใจ|ไว้วางใจ|รอ|ตามหา|ตาม|มาหา|ไปหา|หา|มอง|ฟัง|ถาม|เรียก|เจอ|พบ|รัก|ชอบ|เกลียด|โกรธ|คิดถึง|เป็นห่วง|ห่วง|เข้าใจ|ขอโทษ|กอด|จูบ|พา|ปล่อย|ทิ้ง|ปกป้อง|แคร์|เพื่อน|พ่อ|แม่|พี่|น้อง|ครอบครัว|บ้าน|ห้อง|รถ|หัวใจ|ชีวิต|แฟน|สามี|ภรรยา|คนรัก|หัวหน้า|เจ้านาย)';
const INLINE_OBJ_AFTER = '(?=$|[\\s,.!?…]|นะ|สิ|หน่อย|ด้วย|ก่อน|มาก|ไหม|มั้ย|หรือเปล่า|ได้ไหม|เหรอ|จริง|ครับ|ค่ะ|คะ|แล้ว|อยู่|เหมือนกัน|เลย|ตลอด|ได้|ไม่|ก็|จะ|ที่|นี้|นั้น|กำลัง|ยัง|เพิ่ง|เคย|คง|อาจ|ต้อง|อยาก|เถอะ|ไว้|เถิด|ซะ|ที|บ้าง)';

export function harmonizeInlineSelfPronouns(text) {
  const s = String(text || '');
  if (!s || /["“”「」『』«»]/u.test(s)) return s;
  const subjRe = new RegExp(`(${INLINE_SUBJ_PREFIX})(ดิฉัน|ฉัน|ผม)(?=${INLINE_VERBS})`, 'gu');
  const objRe = new RegExp(`(${INLINE_OBJ_PREFIX})(ดิฉัน|ฉัน|ผม)${INLINE_OBJ_AFTER}`, 'gu');
  const hits = [];
  for (const m of s.matchAll(subjRe)) {
    const idx = m.index + m[1].length;
    const after = s.slice(idx + m[2].length);
    const before = s.slice(Math.max(0, idx - 12), idx);
    if (m[2] === 'ผม' && (INLINE_HAIR_AFTER_RE.test(after) || INLINE_HAIR_BEFORE_RE.test(before))) continue;
    hits.push({ idx, norm: m[2] === 'ผม' ? 'ผม' : 'ฉัน' });
  }
  for (const m of s.matchAll(objRe)) {
    const idx = m.index + m[1].length;
    const after = s.slice(idx + m[2].length);
    const beforePrefix = s.slice(Math.max(0, m.index - 12), m.index);
    if (m[2] === 'ผม' && (INLINE_HAIR_AFTER_RE.test(after) || (m[1] === 'ของ' && INLINE_HAIR_POSS_BEFORE_RE.test(beforePrefix)))) continue;
    if (m[1] === 'ของ' && m[2] === 'ฉัน' && /ผม$/.test(beforePrefix)) continue;
    hits.push({ idx, norm: m[2] === 'ผม' ? 'ผม' : 'ฉัน' });
  }
  const hasPhom = hits.some(h => h.norm === 'ผม');
  const hasChan = hits.some(h => h.norm === 'ฉัน');
  if (!hasPhom || !hasChan) return s;
  const hasKhrap = /ครับ(?=$|[\s!?！？.,…ฯ。])/u.test(s);
  const hasKha = /(?:ค่ะ|(?<!โย|รา|อุท)คะ)(?=$|[\s!?！？.,…ฯ。])/u.test(s);
  let target;
  if (hasKhrap && !hasKha) target = 'ผม';
  else if (hasKha && !hasKhrap) target = 'ฉัน';
  else target = hits.sort((a, b) => a.idx - b.idx)[0].norm;
  let out = s.replace(subjRe, (all, prefix, word, offset, full) => {
    const idx = offset + prefix.length;
    const after = full.slice(idx + word.length);
    const before = full.slice(Math.max(0, idx - 12), idx);
    if (word === 'ผม' && (INLINE_HAIR_AFTER_RE.test(after) || INLINE_HAIR_BEFORE_RE.test(before))) return all;
    return prefix + target;
  });
  out = out.replace(objRe, (all, prefix, word, offset, full) => {
    const idx = offset + prefix.length;
    const after = full.slice(idx + word.length);
    const beforePrefix = full.slice(Math.max(0, offset - 12), offset);
    if (word === 'ผม' && (INLINE_HAIR_AFTER_RE.test(after) || (prefix === 'ของ' && INLINE_HAIR_POSS_BEFORE_RE.test(beforePrefix)))) return all;
    if (prefix === 'ของ' && word === 'ฉัน' && /ผม$/.test(beforePrefix)) return all;
    return prefix + target;
  });
  return out;
}

const CONVERSATIONAL_TONES = new Set([
  'natural', 'daily', 'school', 'shojo', 'comedy', 'drama', 'seinen', 'adult_18', 'bl', 'gl', 'office', 'shonen'
]);
const THAI_MID_ABBREV_RE = /(?:^|[\s\d])(?:มก|กก|ซม|มม|มล|ชม|น|พ\.ศ|ค\.ศ|ตร\.ม|ดร|ผศ|รศ)$/;

export function smoothThaiPunctuation(text) {
  let t = String(text || '')
    .replace(/([!?])\s+([!?])/g, '$1$2')
    .replace(/([ก-๙])\s*\.{3,}\s*(?=[ก-๙])/gu, '$1… ')
    .replace(/(นะ|ไหม|มั้ย|หรือเปล่า|เหรอ|ยังไง|อย่างไร)ค่ะ(?=$|[\s.!?…])/gu, '$1คะ')
    .replace(/ขอบคุณคะ(?=$|[\s.!…])/gu, 'ขอบคุณค่ะ');
  t = t.replace(/([ก-๙])\.(?!\.)\s+(?=[ก-๙])/gu, (m, ch, offset, full) => {
    const before = full.slice(Math.max(0, offset - 8), offset + 1);
    return THAI_MID_ABBREV_RE.test(before) ? m : ch + ' ';
  });
  return t;
}

function smoothConversationalMtThai(text, tone) {
  if (!CONVERSATIONAL_TONES.has(tone)) return text;
  const out = text
    .replace(/ทำการ(ตรวจสอบ|โจมตี|ค้นหา|ต่อสู้|รักษา|ช่วยเหลือ|ป้องกัน|หลบหนี|ตัดสินใจ|สังเกต)/gu, '$1')
    .replace(/ไม่มีความจำเป็น(?:ที่จะ)?ต้อง|ไม่จำเป็นที่จะต้อง/gu, 'ไม่ต้อง')
    .replace(/มีความจำเป็น(?:ที่จะ)?ต้อง|จำเป็นที่จะต้อง/gu, 'ต้อง')
    .replace(/กำลังพยายามที่จะ/gu, 'กำลังพยายาม')
    .replace(/มีความรู้สึกว่า/gu, 'รู้สึกว่า')
    .replace(/สถานที่แห่งนี้/gu, 'ที่นี่')
    .replace(/สถานที่แห่งนั้น/gu, 'ที่นั่น')
    .replace(/บุคคลนี้/gu, 'คนนี้')
    .replace(/บุคคลนั้น/gu, 'คนนั้น')
    .replace(/หมายความว่าอย่างไร/gu, 'หมายความว่ายังไง')
    .replace(/ทำอย่างไร/gu, 'ทำยังไง')
    .replace(/เป็นอย่างไร/gu, 'เป็นยังไง')
    .replace(/ใช่หรือไม่(?=[?？!]*$)/gu, 'ใช่ไหม')
    .replace(/^(?!.*ไม่ว่า.{0,30}หรือไม่)(.+)หรือไม่(?=[?？!]*$)/u, '$1ไหม')
    .replace(/อย่างไรก็ตาม/gu, 'แต่ยังไงก็ตาม')
    .replace(/ตามความจริงแล้ว|ในความเป็นจริงแล้ว/gu, 'จริงๆ แล้ว')
    .replace(/^มัน(สายเกินไป|เป็นไปไม่ได้|ไม่สำคัญ|ไม่เป็นไร|แปลกมาก|เจ็บมาก|อันตราย|ยากเกินไป|ง่ายมาก|ไม่ใช่แบบนั้น|ไม่ใช่ความผิดของ|ดูเหมือนว่า|คุ้มค่า|น่าเสียดาย)(?=$|แล้ว|เลย|หรอก|นะ|จัง|มาก|จริงๆ|ครับ|ค่ะ|[\s.!?…])/u, '$1')
    .replace(/(ฉัน|ผม|เรา|หนู)(คิดว่า|ไม่รู้ว่า|หวังว่า|จำได้ว่า|เชื่อว่า|รู้สึกว่า)\1(?=จะ|ต้อง|อยาก|ไม่|กำลัง|ควร|เคย|ได้|ทำ|ไป|มา|อยู่)/gu, '$1$2');
  return harmonizeInlineSelfPronouns(out);
}

export function polishThaiDialogue(text, tone = 'natural', isLlmOutput = false, speakerGender = 'auto', source = '', style = {}) {
  // Direct quotations can be titles or reported speech. Do not restyle them.
  if (/["“「『«].+["”」』»]/su.test(text)) return String(text).trim();
  const polished = polishThaiDialogueInner(text, tone, isLlmOutput);
  const genreFixed = source ? (isLlmOutput ? genrePolish : fallbackDialogue)(tone, style, source, polished) : polished;
  return maleizeThai(genreFixed, speakerGender);
}

function polishThaiDialogueInner(text, tone = 'natural', isLlmOutput = false) {
  if (!text) return '';
  let t = String(text).trim().replace(/(\d+)\s*반/g, 'ห้อง $1');
  const hasQuotes = /["“”「」『』«»]/.test(t);

  if (!hasQuotes) {
    t = isLlmOutput
      ? t.replace(/(นะ|ไหม|มั้ย|หรือเปล่า|เหรอ|ยังไง|อย่างไร)ค่ะ(?=$|[\s.!?…])/gu, '$1คะ')
          .replace(/ขอบคุณคะ(?=$|[\s.!…])/gu, 'ขอบคุณค่ะ')
      : smoothThaiPunctuation(t);
  }
  if (isLlmOutput || tone === 'natural' || tone === 'adult_18') {
    // Preserve the speaker's register. A teacher, a friend and a narrator need different endings.
    if (!isLlmOutput) {
      t = t.replace(/คุณหมายความว่าอย่างไร/g, 'หมายความว่ายังไง')
        .replace(/คุณกำลังทำอะไรอยู่ที่นี่/g, 'มาทำอะไรที่นี่')
        .replace(/ฉันไม่สามารถเชื่อมันได้เลย/g, 'ไม่อยากจะเชื่อเลย')
        .replace(/ฉันไม่สามารถทนได้อีกต่อไป/g, 'ฉันทนไม่ไหวแล้ว')
        .replace(/คุณต้องกำลังล้อฉันเล่น/g, 'ล้อฉันเล่นใช่ไหมเนี่ย')
        .replace(/มีความจำเป็นที่จะต้อง/g, 'ต้อง')
        .replace(/คุณไม่จำเป็นต้องกังวลเกี่ยวกับฉัน/g, 'ไม่ต้องห่วงฉันหรอก')
        .replace(/ฉันมีความรู้สึกไม่ดีเกี่ยวกับเรื่องนี้/g, 'สังหรณ์ใจไม่ดีเลย')
        .replace(/เกิดอะไรขึ้นที่นี่/g, 'ที่นี่เกิดอะไรขึ้น')
        .replace(/ฉันคิดว่าบางที/g, 'บางที')
        .replace(/^โปรดรอสักครู่(?=$|[.!…])/u, 'รอสักครู่นะ')
        .replace(/แตะต้องตัวฉัน/g, 'แตะตัวฉัน')
        .replace(/หลบตาจากฉัน/g, 'หลบตาฉัน')
        .replace(/ร่างกายซื่อสัตย์/g, 'ร่างกายมันฟ้อง');
    }
    for (const [pattern, replacement] of LLM_SAFE_SMOOTH_RULES) {
      t = t.replace(pattern, replacement);
    }
    if (!isLlmOutput) {
      t = t.replace(...compactAbility);
      if (!hasQuotes) t = smoothConversationalMtThai(t, tone);
    }
    if (!/(?:^|[\s\d])(?:มก|กก|ซม|มม|มล|ชม|น|พ\.ศ|ค\.ศ|ตร\.ม|ดร|ผศ|รศ)\.\s*$/u.test(t)) {
      t = t.replace(/([\u0E00-\u0E7F])\.(?!\.)\s*$/u, '$1');
    }
    return stripUnbalancedOuterQuotes(t.replace(/\s+/g, ' ').trim());
  }

  for (const [pattern, replacement] of SHARED_SMOOTH_RULES) {
    t = t.replace(pattern, replacement);
  }
  if (!hasQuotes) t = smoothConversationalMtThai(t, tone);

  // No global pronoun substitution. ผม may be hair and คุณ may be part of a title.
  if (tone === 'game') {
    for (const [pattern, replacement] of RPG_ACTION_RULES) t = t.replace(pattern, replacement);
  }
  if (hasQuotes) return stripUnbalancedOuterQuotes(t);
  if (['fantasy','wuxia','xianxia','court','historical'].includes(tone)) {
    t = t.replace(/^คุณหมายความว่าอย่างไร([?？!]*)$/, 'หมายความว่าเช่นไร$1')
      .replace(/^(?:โทษทีนะ|ฉันขอโทษ(?:นะ|ครับ|ค่ะ)?)$/, 'ขออภัยด้วย')
      .replace(/^จริงเหรอ([?？]*)$/, 'จริงรึ$1');
  } else if (tone === 'comedy') {
    t = t.replace(/อะไรกัน/g, 'อะไรเนี่ย').replace(/จริงเหรอ/g, 'เอาจริงดิ');
  } else if (tone === 'polite') {
    t = t
      .replace(/อย่างไร/g, 'ยังไง')
      .replace(/^กรุณาหยุด(?=$|[.!…])/u, 'กรุณาหยุดก่อน')
      .replace(/^รอสักครู่(?=$|[.!…])/u, 'รอสักครู่นะ')
      .replace(/^เกิดอะไรขึ้นที่นี่(?=$|[?？])/u, 'ที่นี่เกิดอะไรขึ้นเหรอ')
      .replace(/ไอ้บ้า/g, 'คนบ้า')
      .replace(/ช่างแม่ง/g, 'ช่างเถอะ');
  }

  return stripUnbalancedOuterQuotes(t.replace(/\s+/g, ' ').trim());
}
