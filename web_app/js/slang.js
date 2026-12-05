/**
 * MangaThai X 3.1 — Natural Thai Manga Localization Engine
 * Transforms stiff ALL-CAPS comic OCR & machine translations into natural,
 * expressive Thai manga/manhwa dialogue (Shonen, Fantasy/RPG, 18+, Romance, Seinen, Comedy).
 */

export const TONE_PRESETS = {
  shonen: {
    label: '⚔️ โชเน็น / ต่อสู้',
    desc: 'ดุดัน โผงผาง ใช้ แก/ข้า/หนอย/ลุย',
    promptRule:
      'Use punchy, natural Thai shonen/action manhwa dialogue (เฮ้ย, หนอย, แก, ฉัน/ข้า, ลุยเลย!, ว่าไงนะ!). Short, vivid spoken Thai that sounds like a real Thai scanlation team. Never sound robotic.'
  },
  adult_18: {
    label: '🔞 18+ / เร้าอารมณ์',
    desc: 'เป็นธรรมชาติ ถึงอารมณ์ เสียงคราง/บทพูดไม่แข็งทื่อ',
    promptRule:
      'Translate adult romance/manhwa dialogue naturally and expressively in colloquial Thai manga style (intimate pronouns, natural emotional exclamations like อ๊ะ..., อื้อ..., หยุดนะ..., ไม่ไหวแล้ว...). Never use overly formal Thai.'
  },
  shojo: {
    label: '🌸 โรแมนซ์ / ตาหวาน',
    desc: 'ละมุน ซึนเดเระ เป็นธรรมชาติ (นาย, เธอ, บ้าจริง)',
    promptRule:
      'Use warm, natural Thai romance manga dialogue (นาย, เธอ, ฉัน, บ้าจริง!, อย่าเข้าใจผิดนะ!). Expressive everyday spoken Thai.'
  },
  seinen: {
    label: '🕵️ สืบสวน / ดาร์ก',
    desc: 'สุขุม จริงจัง คมคาย เป็นผู้ใหญ่',
    promptRule:
      'Use grounded, mature, natural Thai seinen/thriller dialogue. Crisp phrasing, realistic spoken Thai.'
  },
  comedy: {
    label: '😂 ตลก / แก๊ก',
    desc: 'กวนๆ ภาษาพูด วลีฮาๆ ร่วมสมัย',
    promptRule:
      'Use witty, snappy, colloquial Thai comedy slang (อะไรวะเนี่ย, เอาจริงดิ, บ้าไปแล้ว, ปัดโธ่เอ๊ย). Sharp comedic timing.'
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
  cn: { label: '🇨🇳 จีน', tesseract: 'chi_sim', apiCode: 'zh-CN' },
  ru: { label: '🇷🇺 รัสเซีย', tesseract: 'rus', apiCode: 'ru' }
};

/**
 * Fix ALL-CAPS English comic text & common OCR spacing artifacts BEFORE sending to translator.
 * Google Translate produces MUCH more natural Thai on proper sentence-case English than ALL CAPS!
 */
export function normalizeEnglishComicText(text) {
  if (!text) return '';
  let t = String(text).replace(/\s+/g, ' ').trim();

  // Fix common comic OCR misreads (e.g., "| am", "don ' t", "I ' m")
  t = t
    .replace(/\b\|\s*([a-zA-Z])/g, 'I $1')
    .replace(/\s+(['’])\s*(s|t|m|re|ve|ll|d)\b/gi, "'$2")
    .replace(/\s+([,?!.:;])/g, '$1')
    .replace(/([?!.])([A-Za-z])/g, '$1 $2');

  // If text is mostly ALL CAPS Latin (>75% uppercase letters), convert to clean sentence case!
  const letters = t.match(/[a-zA-Z]/g) || [];
  const uppers = t.match(/[A-Z]/g) || [];
  if (letters.length >= 4 && uppers.length / letters.length > 0.72) {
    t = t.toLowerCase();
    // Capitalize start of string and after sentence punctuation
    t = t.replace(/(^\s*[a-z])|([.!?]\s+[a-z])/g, (m) => m.toUpperCase());
    // Capitalize standalone "i" and contractions "i'm", "i'll", "i've", "i'd"
    t = t.replace(/\bi(?=('m|'ll|'ve|'d|\b))/g, 'I');
  }

  return t.trim();
}

// Direct manga/manhwa slang & catchphrase dictionary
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
  // English comic phrases
  'what the hell': 'มันเรื่องบ้าอะไรวะเนี่ย!',
  'what the heck': 'อะไรกันเนี่ย!',
  'what is this': 'นี่มันอะไรกันเนี่ย?!',
  'what?': 'หา?! อะไรนะ?!',
  'no way': 'ไม่มีทางน่า...!',
  'impossible': 'เป็นไปไม่ได้น่า...!',
  'damn it': 'โธ่เว้ย!',
  'dammit': 'บัดซบเอ๊ย!',
  'get out of here': 'ไสหัวไปให้พ้น!',
  'bring it on': 'เข้ามาเลย!',
  "let's go": 'ลุยกันเลย!',
  'are you kidding me': 'ล้อกันเล่นใช่ไหมเนี่ย...!',
  'shut up': 'หุบปากไปซะ!',
  'hold on': 'เดี๋ยวก่อนสิ!',
  'wait a minute': 'เดี๋ยวก่อน!',
  'wait a second': 'เดี๋ยวก่อนสิ!',
  'you bastard': 'ไอ้สารเลวเอ๊ย!',
  "i don't care": 'ใครสนกันล่ะ!',
  'huh?': 'หา?!',
  'sigh': 'เฮ้อ...',
  'hahaha': 'ฮ่าๆๆๆ!',
  'hehe': 'หึหึ...',
  'tch': 'ชิ...!',
  'ugh': 'อึก...!',
  'argh': 'อ๊ากกก!',
  'whoa': 'เฮ้ย...!',
  'really?': 'จริงเหรอเนี่ย?!',
  'of course': 'แน่นอนอยู่แล้ว!',
  'leave it to me': 'ปล่อยเป็นหน้าที่ฉันเอง!',
  'thank you': 'ขอบใจนะ',
  'sorry': 'โทษทีนะ'
};

// Post-translation natural Thai manga polish rules (fixes stiff machine-translation phrasing!)
// Use unambiguous conversational edits only. Pronouns, honorifics, and
// generic RPG words depend on who's speaking and what is happening.
const NATURAL_THAI_RULES = [
  [/คุณหมายความว่าอย่างไร/g, 'หมายความว่ายังไง'],
  [/มันเป็นไปไม่ได้/g, 'เป็นไปไม่ได้'],
  [/อย่างไร/g, 'ยังไง'],
  [/ไอเท็ม/g, 'ไอเทม'],
  [/เลเวลอัพ/g, 'เลเวลอัป']
];

export function applyGlossary(text, glossaryList = []) {
  if (!text || !glossaryList.length) return text;
  const bySource = new Map();
  const patterns = [];
  const entries = glossaryList.filter(g => g?.source?.trim() && g?.target)
    .sort((a, b) => b.source.length - a.source.length);
  for (const g of entries) {
    const source = g.source.trim();
    const key = source.toLowerCase();
    if (bySource.has(key)) continue;
    bySource.set(key, g.target);
    const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    patterns.push((/^[a-z0-9_]/i.test(source) ? '(?<![a-z0-9_])' : '') + escaped +
      (/[a-z0-9_]$/i.test(source) ? '(?![a-z0-9_])' : ''));
  }
  if (!patterns.length) return text;
  return text.replace(new RegExp(patterns.join('|'), 'gi'), m => bySource.get(m.toLowerCase()) ?? m);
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

export function polishThaiDialogue(text, tone = 'shonen') {
  if (!text) return '';
  let t = String(text).trim();

  // Apply natural Thai manga phrasing rules
  for (const [pattern, replacement] of NATURAL_THAI_RULES) {
    t = t.replace(pattern, replacement);
  }

  return t.replace(/\s+/g, ' ').trim();
}
