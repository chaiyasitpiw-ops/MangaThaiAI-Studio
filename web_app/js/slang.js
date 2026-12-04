/**
 * MangaThai X — Thai Manga Localization Dictionary & Tone Presets
 * Ported & expanded from control_center/pipeline/translator.py for 100% client-side operation.
 */

export const TONE_PRESETS = {
  shonen: {
    label: '⚔️ โชเน็น / ต่อสู้',
    desc: 'ดุดัน โผงผาง ใช้ แก/ข้า/หนอย/ลุย',
    promptRule:
      'Use punchy, expressive Thai shonen action manga dialogue (e.g. เฮ้ย, หนอย, แก, ฉัน/ข้า, ลุยเลย!, ว่าไงนะ!). Short, impactful sentences that fit speech bubbles naturally. Never sound like stiff Google Translate.'
  },
  adult_18: {
    label: '🔞 18+ / เร้าอารมณ์',
    desc: 'เป็นธรรมชาติ ถึงอารมณ์ เสียงคราง/บทพูดไม่แข็งทื่อ',
    promptRule:
      'Translate adult romance/manhwa dialogue naturally and expressively in colloquial Thai manga style (intimate pronouns, natural emotional exclamations and sound effects like อ๊ะ..., อื้อ..., หยุดนะ..., ไม่ไหวแล้ว...). Never censor emotionally or use overly formal Thai.'
  },
  shojo: {
    label: '🌸 โรแมนซ์ / ตาหวาน',
    desc: 'ละมุน ซึนเดเระ เป็นธรรมชาติ (นาย, เธอ, บ้าจริง)',
    promptRule:
      'Use warm, expressive Thai romance/shojo manga style (นาย, เธอ, ฉัน, บ้าจริง!, อย่าเข้าใจผิดนะ!). Natural teenage/adult spoken Thai with emotional nuance.'
  },
  seinen: {
    label: '🕵️ สืบสวน / ดาร์ก',
    desc: 'สุขุม จริงจัง คมคาย เป็นผู้ใหญ่',
    promptRule:
      'Use grounded, mature, natural Thai seinen/thriller dialogue. Crisp phrasing, realistic spoken Thai without cartoon exaggeration.'
  },
  comedy: {
    label: '😂 ตลก / แก๊ก',
    desc: 'กวนๆ ภาษาพูด วลีฮาๆ ร่วมสมัย',
    promptRule:
      'Use witty, snappy, colloquial Thai comedy manga slang (อะไรวะเนี่ย, เอาจริงดิ, บ้าไปแล้ว, ปัดโธ่เอ๊ย). Keep comedic timing sharp and punchy.'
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
  auto: { label: '🌐 อัตโนมัติ (Auto)', tesseract: 'kor+jpn+eng', apiCode: 'autodetect' },
  kr: { label: '🇰🇷 เกาหลี (Manhwa)', tesseract: 'kor', apiCode: 'ko' },
  jp: { label: '🇯🇵 ญี่ปุ่น (Manga)', tesseract: 'jpn', apiCode: 'ja' },
  en: { label: '🇺🇸 อังกฤษ (English)', tesseract: 'eng', apiCode: 'en' },
  cn: { label: '🇨🇳 จีน (Manhua)', tesseract: 'chi_sim', apiCode: 'zh-CN' },
  ru: { label: '🇷🇺 รัสเซีย (Russian)', tesseract: 'rus', apiCode: 'ru' }
};

// Built-in manga dialogue dictionary for instant offline/slang polish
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
  '하아': 'ฮ้าา...',
  '으응': 'อื้ออ...',
  '아앗': 'อ๊ะ...!',
  // English
  'what the hell': 'มันเรื่องบ้าอะไรวะเนี่ย!',
  'what the heck': 'อะไรกันเนี่ย!',
  'no way': 'ไม่มีทางน่า...!',
  'damn it': 'โธ่เว้ย!',
  'dammit': 'บัดซบเอ๊ย!',
  'get out of here': 'ไสหัวไปให้พ้น!',
  'bring it on': 'เข้ามาเลย!',
  "let's go": 'ลุยกันเลย!',
  'are you kidding me': 'ล้อกันเล่นใช่ไหมเนี่ย...!',
  'shut up': 'หุบปากไปซะ!',
  'hold on': 'เดี๋ยวก่อนสิ!',
  'wait a minute': 'ช้าก่อน!',
  'you bastard': 'ไอ้สารเลวเอ๊ย!',
  "i don't care": 'ใครสนกันล่ะ!',
  'huh?': 'หา?!',
  'sigh': 'เฮ้อ...'
};

export function applyGlossary(text, glossaryList = []) {
  if (!text || !glossaryList.length) return text;
  let out = text;
  for (const g of glossaryList) {
    if (!g.source || !g.target) continue;
    const escaped = g.source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), g.target);
  }
  return out;
}

export function lookupSlang(text) {
  if (!text) return null;
  const cleaned = text.trim();
  if (SLANG_MAP[cleaned]) return SLANG_MAP[cleaned];
  const lower = cleaned.toLowerCase();
  if (SLANG_MAP[lower]) return SLANG_MAP[lower];
  return null;
}

export function polishThaiDialogue(text, tone = 'shonen') {
  if (!text) return '';
  let t = text.trim();
  // Remove overly formal robotic endings in manga speech
  if (tone === 'shonen' || tone === 'comedy' || tone === 'adult_18') {
    t = t.replace(/ครับ$/g, '').replace(/ค่ะ$/g, '').replace(/ดิฉัน/g, 'ฉัน');
  }
  if (tone === 'shonen') {
    t = t.replace(/คุณ/g, 'แก');
  }
  return t.trim();
}
