import { applySpeakerVoice } from './scene-language.js';
/**
 * MangaThai X 3.1 — Natural Thai Manga Localization Engine
 * Transforms stiff ALL-CAPS comic OCR & machine translations into natural,
 * expressive Thai manga/manhwa dialogue (Shonen, Fantasy/RPG, 18+, Romance, Seinen, Comedy).
 */

export const TONE_PRESETS = {
  natural: {
    label: '💬 ธรรมชาติ / เว็บตูน',
    shortLabel: '💬 ธรรมชาติ',
    badge: 'แนะนำ',
    desc: 'ลื่นไหลเหมือนทีมแปลเว็บตูนมืออาชีพ ละประธานเมื่อไม่จำเป็น ไม่แข็งทื่อ',
    sample: 'เฮ้ย สายแล้วนะ รีบไปกันเถอะ เดี๋ยวไม่ทัน!',
    promptRule:
      'Use natural modern Thai webtoon localization (Line/Kakao Webtoon Thailand official quality). Write effortless spoken Thai, drop redundant subjects (ฉัน/คุณ/มัน) whenever clear from context, use natural endings (นะ/สิ/ล่ะ/เหรอ/เนี่ย/จัง), and rewrite wooden grammar smoothly.'
  },
  shonen: {
    label: '⚔️ แอ็กชัน / โชเน็น',
    shortLabel: '⚔️ โชเน็น',
    desc: 'ดุดัน มันส์สะใจ สไตล์ต่อสู้ (เฮ้ย, แก, ฉัน, ลุยเลย!, หนอยแน่!)',
    sample: 'เฮ้ย! มัวโอ้เอ้อะไรอยู่ ลุยกันเลยสิ!',
    promptRule:
      'Use punchy, natural Thai shonen/action manhwa dialogue (เฮ้ย, หนอย, แก, ฉัน/ข้า, ลุยเลย!, ว่าไงนะ!). Short, vivid spoken Thai that sounds like a real Thai scanlation team. Never sound robotic or stiff.'
  },
  fantasy: {
    label: '🗡️ แฟนตาซี / กำลังภายใน',
    shortLabel: '🗡️ แฟนตาซี',
    desc: 'ย้อนยุค จอมยุทธ์/ราชา (ข้า, เจ้า, ท่าน, ขอรับ, ศิษย์พี่, บังอาจ!)',
    sample: 'เจ้ายังมัวชักช้าอันใดอยู่ รีบออกเดินทางเถิด!',
    promptRule:
      'Use atmospheric Thai fantasy / wuxia / isekai period dialogue (ข้า, เจ้า, ท่าน, ข้าน้อย, ขอรับ, ศิษย์พี่, บังอาจ!, เช่นไร). Strictly avoid modern slang and modern ครับ/ค่ะ.'
  },
  shojo: {
    label: '🌸 โรแมนซ์ / ละมุน',
    shortLabel: '🌸 โรแมนซ์',
    desc: 'อบอุ่น อ่อนโยน ซึนเดเระเป็นธรรมชาติ (นาย, เธอ, ฉัน, บ้าจริง!)',
    sample: 'นายนี่ยังตื่นสายเหมือนเดิมเลยนะ... รีบไปกันเถอะ',
    promptRule:
      'Use warm, tender, natural Thai romance manga dialogue (นาย, เธอ, ฉัน, บ้าจริง!, อย่ามาล้อเล่นนะ). Expressive, smooth everyday spoken Thai.'
  },
  comedy: {
    label: '😂 ตลก / กวนๆ',
    shortLabel: '😂 ตลก',
    desc: 'แซ่บ ฮา สแลงวัยรุ่นไทย จังหวะโบ๊ะบ๊ะ (เอาจริงดิ, บ้าไปแล้ว, อะไรวะเนี่ย)',
    sample: 'เอาจริงดิ ยังไม่ตื่นอีกเรอะ?! รีบพุ่งเลยเพื่อน!',
    promptRule:
      'Use witty, snappy, colloquial Thai comedy slang (อะไรวะเนี่ย, เอาจริงดิ, บ้าไปแล้ว, โคตรปั่น, ปัดโธ่เอ๊ย). Sharp comedic timing without stiff wording.'
  },
  seinen: {
    label: '🕵️ จริงจัง / ดาร์ก',
    shortLabel: '🕵️ ดาร์ก',
    desc: 'สุขุม คมคาย เป็นผู้ใหญ่ สมจริง ไม่ติดเล่น',
    sample: 'สายเกินไปแล้ว รีบออกเดินทางกันดีกว่า',
    promptRule:
      'Use grounded, mature, crisp Thai seinen/thriller dialogue. Concise realistic adult spoken Thai with restrained emotion and zero childish filler.'
  },
  polite: {
    label: '✨ สุภาพ / อ่านสบาย',
    shortLabel: '✨ สุภาพ',
    desc: 'ภาษาสุภาพนุ่มนวล ไม่มีคำหยาบ อ่านเพลินได้ทุกวัย',
    sample: 'ใกล้สายแล้วนะครับ รีบออกเดินทางกันเถอะ',
    promptRule:
      'Use polite, warm, gentle Thai dialogue suitable for all ages (คุณ, ผม/ฉัน, นะ, เหรอ, ครับ/ค่ะ where natural). ZERO profanity or rough pronouns (never แก/กู/มึง/วะ), yet still smooth and natural.'
  },
  adult_18: {
    label: '🔞 18+ / เร้าอารมณ์',
    shortLabel: '🔞 18+',
    desc: 'เป็นธรรมชาติ ถึงอารมณ์ บทพูดและเสียงครางลื่นไหลไม่แข็ง',
    sample: 'อ๊ะ... อย่าเพิ่งรีบสิ เธอนี่ใจร้อนจังเลยนะ...',
    promptRule:
      'Use natural spoken Thai. Preserve each character’s register, boundaries and intent. Never invent intimacy, exclamations, gender, or relationships. Keep requests, refusals and questions distinct.'
  }
};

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

  // Fix common comic OCR misreads (e.g., "| am", "don ' t", "¡ Qué")
  t = t
    .replace(/\b\|\s*([a-zA-Z\u00C0-\u024F])/g, 'I $1')
    .replace(/([¡¿])\s+/g, '$1')
    .replace(/\s+(['’])\s*(s|t|m|re|ve|ll|d)\b/gi, "'$2")
    .replace(/\s+([,?!.:;])/g, '$1')
    .replace(/([?!.])([A-Za-z\u00C0-\u024F])/g, '$1 $2');

  // If text is mostly ALL CAPS Latin (>72% uppercase letters), convert to clean sentence case!
  const letters = t.match(/[a-zA-Z\u00C0-\u024F]/g) || [];
  const uppers = t.match(/[A-Z\u00C0-\u00D6\u00D8-\u00DE]/g) || [];
  if (letters.length >= 4 && uppers.length / letters.length > 0.72) {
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

function stripUnbalancedOuterQuotes(str) {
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
  '휙': 'ฟึ่บ', '와장창': 'เพล้ง', '띠링': 'ติ๊ง', '딩동': 'ติ๊งต่อง'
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
  '번쩍': 'วูบ!'
};

// Lightweight textbook-translationese cleanup safe even for LLM outputs (never alters pronouns)
const LLM_SAFE_SMOOTH_RULES = [
  [/อย่างแท้จริง/g, 'จริงๆ'],
  [/ในขณะนี้/g, 'ตอนนี้'],
  [/ในเวลานี้/g, 'ตอนนี้'],
  [/อย่างรวดเร็ว/g, 'เร็วๆ'],
  [/ฉันไม่สามารถเชื่อได้(เลย)?/g, 'ไม่อยากจะเชื่อเลย!'],
  [/มันเป็นไปไม่ได้/g, 'เป็นไปไม่ได้น่า'],
  [/อะไรคือสิ่งนี้/g, 'นี่มันอะไรกัน'],
  [/นี่คืออะไรกันแน่/g, 'นี่มันอะไรกันแน่'],
  [/\s+([!?…])/g, '$1']
];

// Shared smooth anti-translationese rules safe for every style (including polite)
const SHARED_SMOOTH_RULES = [
  [/อย่างแท้จริง/g, 'จริงๆ'],
  [/ในขณะนี้/g, 'ตอนนี้'],
  [/ในเวลานี้/g, 'ตอนนี้'],
  [/อย่างรวดเร็ว/g, 'เร็วๆ'],
  [/ฉันไม่สามารถเชื่อได้(เลย)?/g, 'ไม่อยากจะเชื่อเลย!'],
  [/ไม่น่าเชื่อเลย/g, 'ไม่อยากจะเชื่อเลย!'],
  [/อะไรคือสิ่งนี้/g, 'นี่มันอะไรกันเนี่ย'],
  [/นี่คืออะไร/g, 'นี่มันอะไรกัน'],
  [/มันเป็นไปไม่ได้/g, 'เป็นไปไม่ได้น่า'],
  [/คุณกำลังล้อเล่น(กับฉัน)?ใช่ไหม/g, 'ล้อกันเล่นใช่ไหมเนี่ย'],
  [/อย่างแน่นอน/g, 'แน่นอนอยู่แล้ว'],
  [/ฉันหวังว่า/g, 'หวังว่า'],
  [/ฉันเกรงว่า/g, 'เกรงว่า'],
  [/ช่างน่าเสียดาย/g, 'น่าเสียดายจัง'],
  [/ไม่สามารถ([^\s!?.,]{2,18})ได้/g, '$1ไม่ได้'],
  [/อย่างไรก็ตาม/g, 'แต่ว่า'],
  [/มันดูเหมือนว่า/g, 'ดูเหมือนว่า'],
  [/ในที่สุดก็/g, 'ในที่สุดก็'],
  [/ดิฉัน/g, 'ฉัน'],
  [/กระผม/g, 'ผม']
];

// Casual spoken contractions & stiff formal-ending removal (skipped in polite tone)
const CASUAL_SPOKEN_RULES = [
  [/ข้าพเจ้า/g, 'ข้า'],
  [/เกิดอะไรขึ้นที่นี่/g, 'มันเกิดบ้าอะไรขึ้นเนี่ย'],
  [/รอสักครู่/g, 'เดี๋ยวก่อนสิ'],
  [/โปรดรอสักครู่/g, 'เดี๋ยวก่อนนะ'],
  [/กรุณาหยุด/g, 'หยุดเดี๋ยวนี้นะ'],
  [/ไปกันเถอะ/g, 'ไปกันเลย'],
  [/ขอบคุณมาก(?:ครับ|ค่ะ|นะ)?/g, 'ขอบใจมากนะ'],
  [/ขอขอบคุณ/g, 'ขอบใจนะ'],
  [/ฉันขอโทษ(?:ครับ|ค่ะ|นะ)?/g, 'โทษทีนะ'],
  [/ฉันสบายดี/g, 'ฉันไม่เป็นไรหรอก'],
  [/ไม่เป็นไร(?:ครับ|ค่ะ)/g, 'ไม่เป็นไรหรอก'],
  [/มันน่าทึ่งมาก/g, 'สุดยอดไปเลย!'],
  [/มันยอดเยี่ยมมาก/g, 'โคตรเจ๋งเลย!'],
  [/น่ากลัวมาก/g, 'น่ากลัวชะมัด'],
  [/แข็งแกร่งมาก/g, 'โคตรแกร่งเลย'],
  [/ทรงพลังมาก/g, 'พลังมหาศาลชะมัด'],
  [/รีบหน่อย/g, 'เร็วเข้าสิ'],
  [/ระวังตัวด้วย/g, 'ระวังนะ'],
  [/ฉันเข้าใจแล้ว/g, 'เข้าใจแล้วล่ะ'],
  [/ฉันไม่รู้/g, 'ไม่รู้สิ'],
  [/ช่างมันเถอะ/g, 'ช่างเถอะน่า'],
  [/\s*(ครับ|ค่ะ|นะครับ|นะคะ|ขอรับ)\s*([!?.\u2026]*)$/g, '$2']
];

// Fantasy / Action Manhwa / RPG terms
const RPG_ACTION_RULES = [
  [/ภารกิจ(ย่อย|หลัก)?/g, 'เควสต์$1'],
  [/ทักษะ/g, 'สกิล'],
  [/ระดับตำนาน/g, 'ระดับตำนาน'],
  [/ผู้เล่น/g, 'เพลเยอร์'],
  [/สมาคม/g, 'กิลด์'],
  [/หัวหน้ามอนสเตอร์/g, 'บอส'],
  [/ความเสียหาย/g, 'ดาเมจ'],
  [/พลังเวทมนตร์/g, 'มานา'],
  [/ดันเจี้ยน/g, 'ดันเจี้ยน'],
  [/รายการไอเท็ม/g, 'ไอเทม'],
  [/ไอเท็ม/g, 'ไอเทม'],
  [/เลเวลอัพ/g, 'เลเวลอัป'],
  [/ช่างตีเหล็ก/g, 'ช่างตีเหล็ก']
];

export const NATURAL_THAI_RULES = [
  ...SHARED_SMOOTH_RULES,
  ...CASUAL_SPOKEN_RULES,
  ...RPG_ACTION_RULES
];

export function applyGlossary(text, glossaryList = []) {
  if (!text || !glossaryList.length) return text;
  let out = text;
  for (const g of glossaryList) {
    if (!g.source || !g.target) continue;
    const escaped = g.source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const left = /^[a-z0-9]/i.test(g.source) ? '(?<![a-z0-9])' : '';
    const right = /[a-z0-9]$/i.test(g.source) ? '(?![a-z0-9])' : '';
    out = out.replace(new RegExp(left + escaped + right, 'gi'), () => g.target);
  }
  return out;
}

export function lookupSlang(text) {
  if (!text) return null;
  const cleaned = text.trim();
  if (SLANG_MAP[cleaned]) return SLANG_MAP[cleaned];
  const lower = cleaned.toLowerCase().replace(/[.!?]+$/, '').trim();
  if (SLANG_MAP[cleaned.toLowerCase()]) return SLANG_MAP[cleaned.toLowerCase()];
  if (SLANG_MAP[lower]) return SLANG_MAP[lower];
  return null;
}

const KHUN_BLOCKED_PREFIXES = ['ขอบ', 'พระ', 'บุญ', 'มี', 'รู้', 'เนร', 'สรรพ', 'ทดแทน', 'กตัญญู', 'บริ', 'ตระ'];
const KHUN_BLOCKED_SUFFIXES = ['สมบัติ', 'ภาพ', 'ค่า', 'ธรรม', 'ประโยชน์', 'โทษ', 'วุฒิ', 'ลักษณะ', 'นาม', 'ศัพท์', 'ไสย', 'ชาย', 'หนู', 'พ่อ', 'แม่', 'ปู่', 'ย่า', 'ตา', 'ยาย', 'ลุง', 'ป้า', 'น้า', 'อา', 'พี่', 'น้อง', 'ครู', 'หมอ', 'หญิง', 'ท่าน', 'นาย', 'เธอ'];
const PHOM_BLOCKED_PREFIXES = ['เส้น', 'ทรง', 'ตัด', 'สระ', 'หวี', 'สี', 'ปลาย', 'ปอย', 'มัด', 'ถัก', 'รวบ', 'ไว้', 'ดัด', 'ย้อม'];
const CHAN_BLOCKED_PREFIXES = ['ดิ', 'อัศจรรย์', 'มหัศจรรย์'];
const CHAN_BLOCKED_SUFFIXES = ['ท์', 'ท', 'ใด', 'เพล'];

function replaceStandaloneThaiPronoun(text, pronoun, replacement, blockedPrefixes = [], blockedSuffixes = []) {
  return text.replace(new RegExp(pronoun, 'g'), (match, offset, str) => {
    const before = str.slice(0, offset);
    const after = str.slice(offset + match.length);
    if (blockedPrefixes.some((p) => before.endsWith(p))) return match;
    if (blockedSuffixes.some((s) => after.startsWith(s))) return match;
    return replacement;
  });
}

// Apply only to a positively identified speaker, never to an entire page.
export function maleizeThai(text, speakerGender = 'auto') {
  if (!text || speakerGender !== 'male') return text || '';
  return applySpeakerVoice({speakerVoices:[{name:'identified',voice:'male'}]}, {speaker:'identified',thai:String(text)});
}

export function polishThaiDialogue(text, tone = 'natural', isLlmOutput = false, speakerGender = 'auto') {
  return maleizeThai(polishThaiDialogueInner(text, tone, isLlmOutput), speakerGender);
}

function polishThaiDialogueInner(text, tone = 'natural', isLlmOutput = false) {
  if (!text) return '';
  let t = String(text).trim().replace(/(\d+)\s*반/g, 'ห้อง $1');

  if (isLlmOutput || tone === 'natural' || tone === 'adult_18') {
    if (!/["“”「」]/.test(t)) {
      t = t.replace(/(นะ|ไหม|หรือเปล่า|เหรอ|ยังไง)ค่ะ(?=$|[\s.!?…])/gu,'$1คะ')
        .replace(/ขอบคุณคะ(?=$|[\s.!…])/gu,'ขอบคุณค่ะ');
    }
    // Preserve the speaker's register. A teacher, a friend and a narrator need different endings.
    if (!isLlmOutput) {
      t = t.replace(/คุณหมายความว่าอย่างไร/g, 'หมายความว่ายังไง')
        .replace(/คุณกำลังทำอะไรอยู่ที่นี่/g, 'มาทำอะไรที่นี่')
        .replace(/ฉันไม่สามารถเชื่อมันได้เลย/g, 'ไม่อยากจะเชื่อเลย')
        .replace(/คุณไม่จำเป็นต้องกังวลเกี่ยวกับฉัน/g, 'ไม่ต้องห่วงฉันหรอก')
        .replace(/ฉันมีความรู้สึกไม่ดีเกี่ยวกับเรื่องนี้/g, 'สังหรณ์ใจไม่ดีเลย')
        .replace(/เกิดอะไรขึ้นที่นี่/g, 'ที่นี่เกิดอะไรขึ้น')
        .replace(/ฉันคิดว่าบางที/g, 'บางที')
        .replace(/โปรดรอสักครู่/g, 'รอสักครู่นะ');
    }
    for (const [pattern, replacement] of LLM_SAFE_SMOOTH_RULES) {
      t = t.replace(pattern, replacement);
    }
    return stripUnbalancedOuterQuotes(t.replace(/\s+/g, ' ').trim());
  }

  for (const [pattern, replacement] of SHARED_SMOOTH_RULES) {
    t = t.replace(pattern, replacement);
  }

  if (tone !== 'polite' && !/(?:ครับ|ค่ะ|คะ|ขอรับ)(?=$|[!?… .])/.test(t)) {
    for (const [pattern, replacement] of CASUAL_SPOKEN_RULES) {
      t = t.replace(pattern, replacement);
    }
    if (tone !== 'fantasy') {
      t = t.replace(/คุณหมายความว่าอย่างไร/g, 'หมายความว่าไงน่ะ');
    }
  }

  if (tone === 'shonen' || tone === 'fantasy' || tone === 'natural') {
    for (const [pattern, replacement] of RPG_ACTION_RULES) {
      t = t.replace(pattern, replacement);
    }
  }

  // Tone-specific natural pronouns & particles
  if (tone === 'shonen') {
    t = t.replace(/กระผม/g, 'ฉัน');
    t = replaceStandaloneThaiPronoun(t, 'ผม', 'ฉัน', PHOM_BLOCKED_PREFIXES, []);
    t = t
      .replace(/อย่างไร/g, 'ยังไง')
      .replace(/ทำไมคุณถึง/g, 'ทำไมถึง');
  } else if (tone === 'natural') {
    t = t
      .replace(/อย่างไร/g, 'ยังไง')
      .replace(/ทำไมคุณถึง/g, 'ทำไมถึง')
      .replace(/คุณกำลัง/g, 'กำลัง')
      .replace(/หรือเปล่า/g, 'รึเปล่า');
  } else if (tone === 'fantasy') {
    t = t
      .replace(/กระผม/g, 'ข้าน้อย')
      .replace(/(?:โทษทีนะ|ฉันขอโทษ(?:นะ|ครับ|ค่ะ)?)/g, 'ขออภัยด้วย')
      .replace(/ขอบใจมากนะ/g, 'ขอบใจเจ้ามาก')
      .replace(/ขอบใจนะ/g, 'ขอบใจเจ้า')
      .replace(/จริงเหรอ/g, 'จริงรึ')
      .replace(/อย่างไร/g, 'เช่นไร');
    t = replaceStandaloneThaiPronoun(t, 'คุณ', 'เจ้า', KHUN_BLOCKED_PREFIXES, KHUN_BLOCKED_SUFFIXES);
    t = replaceStandaloneThaiPronoun(t, 'ฉัน', 'ข้า', CHAN_BLOCKED_PREFIXES, CHAN_BLOCKED_SUFFIXES);
    t = replaceStandaloneThaiPronoun(t, 'ผม', 'ข้า', PHOM_BLOCKED_PREFIXES, []);
  } else if (tone === 'shojo') {
    t = replaceStandaloneThaiPronoun(t, 'คุณ', 'นาย', KHUN_BLOCKED_PREFIXES, KHUN_BLOCKED_SUFFIXES);
    t = t.replace(/อย่างไร/g, 'ยังไง');
  } else if (tone === 'comedy') {
    t = replaceStandaloneThaiPronoun(t, 'คุณ', 'นาย', KHUN_BLOCKED_PREFIXES, KHUN_BLOCKED_SUFFIXES);
    t = t
      .replace(/อย่างไร/g, 'ยังไง')
      .replace(/อะไรกัน/g, 'อะไรเนี่ย')
      .replace(/จริงเหรอ/g, 'เอาจริงดิ');
  } else if (tone === 'seinen') {
    t = replaceStandaloneThaiPronoun(t, 'คุณ', 'นาย', KHUN_BLOCKED_PREFIXES, KHUN_BLOCKED_SUFFIXES);
    t = t.replace(/อย่างไร/g, 'ยังไง');
  } else if (tone === 'polite') {
    t = t
      .replace(/อย่างไร/g, 'ยังไง')
      .replace(/ข้าพเจ้า/g, 'ฉัน')
      .replace(/กรุณาหยุด/g, 'รบกวนหยุดก่อนนะ')
      .replace(/รอสักครู่/g, 'รอสักครู่นะ')
      .replace(/เกิดอะไรขึ้นที่นี่/g, 'ที่นี่เกิดอะไรขึ้นเหรอ')
      .replace(/ไอ้บ้า/g, 'คนบ้า')
      .replace(/ช่างแม่ง/g, 'ช่างเถอะ');
  } else {
    t = t.replace(/อย่างไร/g, 'ยังไง');
  }

  return stripUnbalancedOuterQuotes(t.replace(/\s+/g, ' ').trim());
}
