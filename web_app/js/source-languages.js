// Shared by the PWA and the translation Worker. Keep this module DOM-free.
// Language-scoped rules, SFX, idioms, diminutives, OCR repairs and preferences for 11 source languages.
import { simplifyHan } from './glossary-match.js';

export function resolveLangKey(sl = 'auto', sampleText = '') {
  const raw = String(sl || 'auto').trim().toLowerCase();
  if (raw === 'ko' || raw === 'kr' || raw.startsWith('ko-')) return 'kr';
  if (raw === 'ja' || raw === 'jp' || raw.startsWith('ja-')) return 'jp';
  if (raw === 'zh' || raw === 'cn' || raw.startsWith('zh-')) return 'cn';
  if (['ru', 'en', 'es', 'pt', 'id', 'vi', 'fr', 'de'].includes(raw.slice(0, 2))) return raw.slice(0, 2);

  const sample = String(sampleText || '').normalize('NFC').toLowerCase();
  if (!sample) return 'auto';
  const count = (re) => (sample.match(re) || []).length;
  if (count(/[가-힣]/gu) >= 2) return 'kr';
  if (count(/[ぁ-ゖァ-ヺ]/gu) >= 2) return 'jp';
  if (count(/[а-яё]/gu) >= 3) return 'ru';
  if (count(/[一-龯]/gu) >= 3 && !/[ぁ-ヿ]/u.test(sample)) return 'cn';

  const clues = {
    en: 'you your the this that have what she they with are can will not was my for',
    es: 'qué cómo estás usted eres tienes pero los las para estoy una porque quiero vos',
    pt: 'não você vocês também uma está isso que então meu minha muito tenho gente',
    fr: 'vous suis êtes pas les des une nous est dans mon pourquoi dernier pour avec',
    de: 'ich du der die das ist nicht wir sie habe dich und jetzt noch bitte',
    id: 'aku kamu saya tidak bisa yang ini kita sudah belum harus untuk akan kak',
    vi: 'tôi bạn không anh chị đang em một này phải được chúng đã chưa thầy'
  };
  const words = new Set(sample.match(/\p{L}+/gu) || []);
  const scores = Object.entries(clues)
    .map(([lang, list]) => [lang, list.split(' ').filter((w) => words.has(w)).length])
    .sort((a, b) => b[1] - a[1]);
  if (scores[0][1] >= 2 && scores[0][1] > scores[1][1]) return scores[0][0];
  if (/[¡¿ñ]/i.test(sample)) return 'es';
  if (/[ãõç]/i.test(sample)) return 'pt';
  if (/[ăâđêôơư]/i.test(sample)) return 'vi';
  if (/[ßäöü]/i.test(sample) && !/[éèê]/i.test(sample)) return 'de';
  if (/[œçàèê]/i.test(sample)) return 'fr';
  return 'auto';
}

// High-frequency Chinese 4+ char idioms (chengyu) matched after Traditional->Simplified normalization.
export const CHENGYU_BANK = [
  ['不知死活', 'รนหาที่ตาย'],
  ['岂有此理', 'เกินไปแล้ว/เหลวไหลสิ้นดี'],
  ['欺人太甚', 'รังแกกันเกินไปแล้ว'],
  ['拭目以待', 'คอยดูก็แล้วกัน'],
  ['自寻死路', 'แส่หาที่ตาย'],
  ['一派胡言', 'เพ้อเจ้อสิ้นดี'],
  ['手下留情', 'ยั้งมือด้วย'],
  ['名不虚传', 'สมคำร่ำลือ'],
  ['不可思议', 'เหลือเชื่อจริงๆ'],
  ['不见棺材不落泪', 'ไม่เห็นโลงศพไม่หลั่งน้ำตา'],
  ['莫名其妙', 'ไร้เหตุผลสิ้นดี/งงไปหมด'],
  ['轻而易举', 'ง่ายเหมือนพลิกฝ่ามือ'],
  ['胆大包天', 'บังอาจนัก/ใจกล้าบ้าบิ่น'],
  ['无能为力', 'จนปัญญา/ช่วยอะไรไม่ได้'],
  ['一举两得', 'ยิงปืนนัดเดียวได้นกสองตัว'],
  ['恍然大悟', 'ถึงบางอ้อ'],
  ['自作自受', 'ทำตัวเองแท้ๆ'],
  ['半信半疑', 'กึ่งเชื่อกึ่งสงสัย'],
  ['全力以赴', 'ทุ่มสุดตัว'],
  ['迫不及待', 'แทบอดใจรอไม่ไหว'],
  ['理所当然', 'แน่อยู่แล้ว'],
  ['胡说八道', 'พูดจาเหลวไหล'],
  ['无可奈何', 'จำใจ/ไม่มีทางเลือก'],
  ['同归于尽', 'ตายตกไปตามกัน'],
  ['不堪一击', 'เปราะบางรับมือไม่ได้เลย']
];

// Common Russian full-name <-> diminutive pairs injected only when present in the page text.
export const RUSSIAN_DIMINUTIVES = [
  [['Александр', 'Саша', 'Шура', 'Саш', 'Александра'], 'อเล็กซานเดอร์/ซาช่า'],
  [['Дмитрий', 'Дима', 'Диму', 'Диме'], 'ดมิทรี/ดีม่า'],
  [['Алексей', 'Лёша', 'Леша', 'Лёш'], 'อเล็กเซย์/ลโยช่า'],
  [['Михаил', 'Миша', 'Мишу', 'Миш'], 'มิคาอิล/มีช่า'],
  [['Николай', 'Коля', 'Колю', 'Коль'], 'นิโคไล/โคลย่า'],
  [['Иван', 'Ваня', 'Ваню', 'Вань'], 'อีวาน/วานย่า'],
  [['Екатерина', 'Катя', 'Катю', 'Кать'], 'เยคาเตรินา/คัตย่า'],
  [['Анастасия', 'Настя', 'Настю', 'Насть'], 'อนาสตาเซีย/นัสตย่า'],
  [['Мария', 'Маша', 'Машу', 'Маш'], 'มาเรีย/มาช่า'],
  [['Анна', 'Аня', 'Аню', 'Ань'], 'อันนา/อานย่า'],
  [['Владимир', 'Вова', 'Вову', 'Вов'], 'วลาดิมีร์/โวว่า'],
  [['Сергей', 'Серёжа', 'Сережа', 'Серёж'], 'เซอร์เกย์/เซรโยช่า']
];

export const LANGUAGE_PROFILES = {
  kr: {
    name: 'Korean (KR)',
    rules: 'Korean particles: ALWAYS strip attached particles (은/는/이/가/을/를/야/아/이는/이가/한테/에게) before transliterating names (e.g. "도현이는" -> "โดฮยอน", NEVER "โดฮยอนนี่"; "지원아" -> "จีวอน"; "민수는" -> "มินซู"). Translate "3반" as "ห้อง 3", "선배" as "รุ่นพี่", "후배" as "รุ่นน้อง", "누나/형/오빠/언니" as "พี่", "선생님" as "อาจารย์/ครู". Korean speech levels (CRITICAL): for 반말 (casual speech ending in -어/-아/-야/-지/-마/-줘/-해, including casual speech to 형/오빠/누나/언니), NEVER add polite Thai endings ครับ/ค่ะ/คะ — use natural casual Thai (พี่, นะ, สิ, เถอะ, หน่อย). Reserve ครับ/ค่ะ/คะ strictly for formal 존댓말 (-요/-습니다/-세요) AND only when the speaker\'s gender is explicitly known. Common manhwa terms: 회귀->ย้อนเวลา, 빙의->เข้าร่าง/ทะลุมิติเข้าร่าง, 환생->เกิดใหม่, 각성->ตื่นพลัง, 공략->พิชิตใจ, 흑막->ผู้อยู่เบื้องหลัง. Silently repair minor Korean OCR typos (원데->뭔데, 하ot.->ฮ้า..., 스유->ฟุ่บ..., 내해->대해, 색스->섹스, 결지도->걸지도, 지진->지친, 작하->착하) and RPG/phone UI labels ("<Status>"->"<สถานะ>", "사용자:"->"ผู้ใช้:", "등급:"->"ระดับ:", "업무지시"->"คำสั่งงาน", "인턴급"->"ระดับฝึกงาน", "감봉"->"หักเงินเดือน", "체력"->"พลังกาย", "확인"->"ตกลง").',
    sfx: 'Korean SFX: "두근"->"ตึกตัก", "긁적"->"แกรกๆ...", "깨작"->"เขี่ยๆ...", "주욱/스윽"->"รูด.../ฟุ่บ...", "우욱/꿀꺽"->"อึก...", "화들짝/흠칫/움찔"->"สะดุ้ง!", "바들/덜덜"->"สั่นเทิ้ม", "쪽"->"จุ๊บ", "탁/쿵"->"ปึง!/ตุ้บ!", "하아/하앗"->"แฮ่ก.../ฮ้า... (panting, NEVER ฮ่า) or เฮ้อ... (tired sigh)", "하으응/흐읏"->"อ๊า.../อื้อ...", "화끈"->"ร้อนวูบ", "찰칵"->"แชะ".',
    styleNotes: (style = {}) => style?.krRomanize === 'royal'
      ? 'Korean romanization (ราชบัณฑิตฯ / Royal Society): transcribe Korean names cleanly by Royal Society style (e.g. 박->พัค, 정->ช็อง/จอง, 현->ฮย็อน, 석->ซ็อก).'
      : 'Korean romanization: use natural popular Thai webtoon spellings (e.g. 박->พัค/ปาร์ค, 정->จอง, 현->ฮยอน, 민수->มินซู).'
  },
  jp: {
    name: 'Japanese (JP)',
    rules: 'Japanese: resolve omitted subjects from context. Treat first-person cues carefully (俺/僕 = male casual, 私/あたし = context/female, お前/あんた/貴様 = addresses the listener). Respect keigo, senpai/kouhai seniority, and regional dialect tone naturally in Thai.',
    sfx: 'Japanese SFX: "ドキドキ/ドゥクン"->"ตึกตัก", "ドン/バン"->"ปัง!/ตูม!/ตึง!", "ざわっ"->"ซู่...", "ギロッ"->"ขวับ!", "はぁ…はぁ…"->"แฮ่ก…แฮ่ก… (NEVER ฮ่า)", "んっ…"->"อื้อ…/อึก…", "チュッ"->"จุ๊บ", "ギィ/キィ"->"เอี๊ยด…", "ガサッ"->"กรอบแกรบ".',
    styleNotes: (style = {}) => {
      const notes = [];
      if (style?.jpHonorific === 'keep') {
        notes.push('Japanese honorifics: KEEP Japanese suffixes in Thai transliteration (e.g. 田中さん->ทานากะซัง, -くん->-คุง, -ちゃん->-จัง, -様->-ซามะ, 先輩->รุ่นพี่/เซนไป, -殿->-โดโนะ).');
      } else {
        notes.push('Japanese honorifics: convert suffixes to natural Thai equivalents (さん->คุณ, くん/ちゃん->omit or น้อง/พี่ by context, 様->ท่าน, 先輩->รุ่นพี่, 先生->อาจารย์/ครู).');
      }
      if (style?.jpNameOrder === 'givenFirst') {
        notes.push('Japanese name order: prefer Given-Name Family-Name order when full names appear.');
      } else if (style?.jpNameOrder === 'familyFirst') {
        notes.push('Japanese name order: prefer Family-Name Given-Name order when full names appear.');
      }
      return notes.join(' ');
    }
  },
  cn: {
    name: 'Chinese (CN)',
    rules: 'Chinese: resolve self/other pronouns accurately (老子/本少爷/在下/属下/本宫/朕). Keep seniority and martial titles accurate (师兄->ศิษย์พี่, 师弟->ศิษย์น้อง, 师姐->ศิษย์พี่หญิง, 师妹->ศิษย์น้องหญิง, 师父->ท่านอาจารย์). Render chengyu idiomatically instead of word-for-word. Handle both Simplified and Traditional Hanzi seamlessly.',
    sfx: 'Chinese SFX: "轰/嘭"->"ตูม!/ปัง!", "咻"->"ฟิ้ว!", "噗"->"พรวด!", "啪"->"เพียะ!", "咚"->"ตึง!/ตึก!", "哗"->"ซ่า...".',
    styleNotes: (style = {}) => style?.cnRomanize === 'teochew'
      ? 'Chinese romanization (แต้จิ๋วกำลังภายใน / classic Thai wuxia): use classic Teochew/Hokkien martial-arts naming where standard (e.g. 令狐冲->เล่งฮู้ชง, 少林->เส้าหลิน, 武当->บู๊ตึ๊ง, 江湖->บู๊ลิ้ม/ยุทธภพ, 师父->ซือแป๋/ท่านอาจารย์).'
      : 'Chinese romanization: use consistent Mandarin Pinyin-based Thai transliteration (e.g. 萧炎->เซียวเหยียน, 林动->หลินต้ง).'
  },
  ru: {
    name: 'Russian (RU)',
    rules: 'Russian: respect past-tense verb and short-adjective gender agreement (e.g. видел/сказал/пошёл/хотел/готов/рад/уверен = male speaker, NEVER emit ค่ะ/คะ; -ла/готова/рада/уверена = female speaker). Distinguish familiar "ты" from polite singular "Вы" (do NOT translate singular "Вы" as พวกคุณ). Preserve patronymics appropriately and translate Russian slang idiomatically ("Да ладно"->"เอาจริงดิ/ล้อเล่นน่า", "Офигеть"->"สุดยอด/เหลือเชื่อ/อึ้งไปเลย", "Ну и дела"->"ไม่น่าเชื่อเลย/ให้ตายสิ", "Чёрт возьми"->"ให้ตายสิ/บ้าเอ๊ย").',
    sfx: 'Russian SFX: "Бам/Бум/Бах"->"ปัง!/ตูม!/โครม!", "Тук-тук"->"ตึกตัก/ก๊อก ก๊อก", "Вжух"->"ฟิ้ว!/ฟุ่บ!", "Хруст"->"กร๊อบ!", "Вздох"->"เฮ้อ…", "Всхлип"->"ฮึก…".'
  },
  en: {
    name: 'English (EN)',
    rules: 'English: translate sarcasm, slang, and idioms naturally ("No way!"->"ไม่มีทาง!/เอาจริงดิ!", "Screw it"->"ช่างมันเถอะ/เอาไงเอากัน", "Bro/Dude/Man/Buddy" casual male camaraderie, "What the hell" angry shock). Keep simple-past factual events as definite past facts (do NOT insert อาจ/คง). Preserve contractions and tone shifts.',
    sfx: 'English SFX: "Thump/Heartbeat"->"ตึกตัก/ตุ้บ!", "Bam/Bang"->"ปัง!", "Crash"->"โครม!/เพล้ง!", "Whoosh"->"ฟุ่บ!/ฟิ้ว!", "Slam"->"ปึง!", "Crack"->"กร๊อบ!/เปรี้ยง!".'
  },
  es: {
    name: 'Spanish (ES)',
    rules: 'Spanish: respect "tú"/"vos" (casual) vs polite singular "usted" (do NOT pluralize). Translate colloquial idioms naturally ("¿Me tomas el pelo?"->"ล้อกันเล่นเหรอ?", "profe"->"อาจารย์/ครู"). Preserve inverted question/exclamation emotion.',
    sfx: 'Spanish SFX: "¡Pum!/¡Bum!"->"ปัง!/ตูม!", "¡Zas!/¡Plaf!"->"ฟุ่บ!/ผลัวะ!", "¡Snif!"->"ฮึก...", "¡Suspiro!"->"เฮ้อ...", "¡Toc toc!"->"ก๊อก ก๊อก".'
  },
  pt: {
    name: 'Portuguese (PT)',
    rules: 'Portuguese: respect "você"/"tu" (casual) vs "o senhor/a senhora" (polite). Render Brazilian/European idioms naturally ("A gente"->"พวกเรา/เรา", "professor"->"อาจารย์/ครู"). Keep tense and negation exact.',
    sfx: 'Portuguese SFX: "Bum/Pum"->"ตูม!/ปัง!", "Tum tum"->"ตึกตัก", "Snif"->"ฮึก...", "Suspiro"->"เฮ้อ...", "Toc toc"->"ก๊อก ก๊อก".'
  },
  id: {
    name: 'Indonesian (ID)',
    rules: 'Indonesian: match pronoun register ("aku/kamu" casual, "saya/Anda" formal, "gue/lu" street slang) and kinship/titles ("Kak/Kakak"->"พี่", "Bang"->"พี่ชาย", "Pak/Bu"->"คุณ/อาจารย์"). Preserve negation ("tidak/belum/bukan").',
    sfx: 'Indonesian SFX: "deg-degan/duk"->"ตึกตัก", "duar/bum"->"ตูม!", "bruk/gedebuk"->"ตุ้บ!/โครม!", "sret/wush"->"ฟุ่บ!/ฟิ้ว!", "plak"->"เพียะ!", "hiks"->"ฮึก…".'
  },
  vi: {
    name: 'Vietnamese (VI)',
    rules: 'Vietnamese: preserve exact kinship pronoun pairs ("anh/em", "chị/em", "ông/bà", "chú/bác/cô", "thầy/cô"->"ครู/อาจารย์", "cậu/tớ" school peers, "mày/tao" rough). Keep aspect/negation exact ("đã/chưa/không/phải").',
    sfx: 'Vietnamese SFX: "thình thịch"->"ตึกตัก", "ầm/đùng"->"ตูม!/ปัง!", "vù/vút"->"ฟิ้ว!", "hu hu/hức"->"ฮือ…/ฮึก…", "khò khò"->"คร่อกฟี้", "bốp/chát"->"เพียะ!/ผัวะ!".'
  },
  fr: {
    name: 'French (FR)',
    rules: 'French: distinguish familiar "tu" from polite singular "vous" (do NOT translate singular "vous" as พวกคุณ). Preserve titles ("Monsieur/Madame"->"คุณ/ท่าน") and exact negation ("ne...pas/ne...plus").',
    sfx: 'French SFX: "Boum/Pan/Vlan"->"ตูม!/ปัง!/ผัวะ!", "Boum boum"->"ตึกตัก", "Zou/Frou"->"ฟุ่บ!", "Snif"->"ฮึก…", "Soupir"->"เฮ้อ…", "Toc toc"->"ก๊อก ก๊อก", "Crac"->"กร๊อบ!".'
  },
  de: {
    name: 'German (DE)',
    rules: 'German: distinguish familiar "du", plural "ihr", and formal singular "Sie" (NEVER translate formal singular "Sie" as พวกคุณ or พวกเขา!). Preserve titles ("Herr/Frau"->"คุณ/อาจารย์") and exact negation ("nicht/kein").',
    sfx: 'German SFX: "Bumm/Peng/Krach"->"ตูม!/ปัง!/โครม!", "Poch poch"->"ตึกตัก", "Zisch/Wusch"->"ฟิ้ว!/ฟู่!", "Klopf klopf"->"ก๊อก ก๊อก", "Seufz"->"เฮ้อ…", "Schluchz"->"ฮึก…".'
  }
};

export function matchedChengyu(sampleText = '') {
  const simplified = simplifyHan(String(sampleText || ''));
  if (!simplified) return [];
  return CHENGYU_BANK.filter(([idiom]) => simplified.includes(idiom));
}

export function matchedRussianDiminutives(sampleText = '') {
  const sample = String(sampleText || '');
  if (!/[А-Яа-яЁё]/u.test(sample)) return [];
  return RUSSIAN_DIMINUTIVES.filter(([forms]) =>
    forms.some((f) => new RegExp('(?<![А-Яа-яЁё])' + f, 'iu').test(sample))
  );
}

// Return ONLY the active source language profile (plus matched idioms/diminutives).
export function buildLanguagePrompt(sl = 'auto', sampleText = '', style = {}) {
  const key = resolveLangKey(sl, sampleText);
  if (key === 'auto') {
    return 'SOURCE LANGUAGE (AUTO): Detect Korean/Japanese/Chinese/Russian/English/Spanish/Portuguese/Indonesian/Vietnamese/French/German per line. Strip Korean name particles (도현이는->โดฮยอน), honor Japanese keigo/senpai, Chinese seniority/chengyu, Russian -л gender & singular Вы, Spanish usted/vos, French tu/vous, German du/Sie, Vietnamese kinship pairs, Indonesian registers, and render comic SFX by meaning (e.g. 두근/ドキドキ/thình thịch->ตึกตัก, 轰/Бам/Boum->ตูม!/ปัง!, 하아/はぁ panting->แฮ่ก...).';
  }
  const profile = LANGUAGE_PROFILES[key];
  const parts = [`SOURCE LANGUAGE (${profile.name}): ${profile.rules}`, profile.sfx];
  if (typeof profile.styleNotes === 'function') {
    const note = profile.styleNotes(style);
    if (note) parts.push(note);
  }
  if (key === 'cn') {
    const idioms = matchedChengyu(sampleText);
    if (idioms.length) {
      parts.push('Matched Chinese idioms in this page: ' + idioms.map(([s, t]) => `${s} = ${t}`).join('; ') + '.');
    }
  }
  if (key === 'ru') {
    const dims = matchedRussianDiminutives(sampleText);
    if (dims.length) {
      parts.push('Matched Russian name/diminutive pairs: ' + dims.map(([forms, t]) => `${forms.slice(0, 2).join('/')} = ${t}`).join('; ') + '.');
    }
  }
  return parts.filter(Boolean).join(' ');
}

export const EXTRA_SOUND_CHOICES = {
  // Korean
  '찰칵': ['แชะ', 'แชะ!'],
  '화들짝': ['สะดุ้ง!', 'ตกใจ!'],
  '긁적': ['แกรกๆ...', 'เกา...'],
  '끼익': ['เอี๊ยด…', 'แอ๊ด…'],
  '똑똑': ['ก๊อก ก๊อก', 'ก๊อกๆ'],
  '바스락': ['กรอบแกรบ', 'สวบสาบ'],
  // Japanese
  'ざわっ': ['ซู่...', 'ฮือฮา...'],
  'ギロッ': ['ขวับ!', 'จ้องเขม็ง'],
  'ギィ': ['เอี๊ยด…', 'แอ๊ด…'],
  'チュッ': ['จุ๊บ', 'จูบ'],
  // Chinese
  '嘭': ['ปัง!', 'ตูม!'],
  '咻': ['ฟิ้ว!', 'ฟุ่บ!'],
  '噗': ['พรวด!', 'พุ่ย!'],
  '啪': ['เพียะ!', 'ป้าบ!'],
  // Russian
  'бум': ['ตูม!', 'ปัง!'],
  'вжух': ['ฟิ้ว!', 'ฟุ่บ!'],
  'тук-тук': ['ก๊อก ก๊อก', 'ตึกตัก'],
  'хруст': ['กร๊อบ!', 'แกรก!'],
  'вздох': ['เฮ้อ…', 'ถอนหายใจ…'],
  'всхлип': ['ฮึก…', 'สะอื้น…'],
  // Spanish / Portuguese
  'bum': ['ตูม!', 'ปัง!'],
  'zas': ['ฟุ่บ!', 'ฉับ!'],
  'plaf': ['ผลัวะ!', 'เพียะ!'],
  'snif': ['ฮึก...', 'ฟืด...'],
  'suspiro': ['เฮ้อ...', 'ถอนหายใจ…'],
  'tum tum': ['ตึกตัก', 'ตึก…'],
  'toc toc': ['ก๊อก ก๊อก', 'ก๊อกๆ'],
  // Indonesian
  'deg-degan': ['ตึกตัก', 'ใจเต้นตึกตัก'],
  'duar': ['ตูม!', 'ปัง!'],
  'bruk': ['ตุ้บ!', 'โครม!'],
  'gedebuk': ['โครม!', 'ตุ้บ!'],
  'wush': ['ฟิ้ว!', 'ฟุ่บ!'],
  'plak': ['เพียะ!', 'ผัวะ!'],
  'hiks': ['ฮึก…', 'ฮือ…'],
  // Vietnamese
  'thình thịch': ['ตึกตัก', 'ตึกตักๆ'],
  'ầm': ['ตูม!', 'ครืน!'],
  'đùng': ['ปัง!', 'ตูม!'],
  'vù': ['ฟิ้ว!', 'ฟุ่บ!'],
  'vút': ['ฟิ้ว!', 'พรวด!'],
  'hu hu': ['ฮือ…', 'ฮือๆ'],
  'hức': ['ฮึก…', 'สะอื้น…'],
  'khò khò': ['คร่อกฟี้', 'คร่อก…'],
  'bốp': ['ผัวะ!', 'เพียะ!'],
  'chát': ['เพียะ!', 'ป้าบ!'],
  // French
  'boum': ['ตูม!', 'ปัง!'],
  'pan': ['ปัง!', 'เปรี้ยง!'],
  'vlan': ['ผัวะ!', 'ปึง!'],
  'boum boum': ['ตึกตัก', 'ตึกๆ'],
  'zou': ['ฟุ่บ!', 'ฟิ้ว!'],
  'soupir': ['เฮ้อ…', 'ถอนหายใจ…'],
  'crac': ['กร๊อบ!', 'แกรก!'],
  // German
  'bumm': ['ตูม!', 'ปัง!'],
  'peng': ['ปัง!', 'เปรี้ยง!'],
  'krach': ['โครม!', 'เปรี้ยง!'],
  'poch poch': ['ตึกตัก', 'ตึกๆ'],
  'zisch': ['ฟู่!', 'ฟิ้ว!'],
  'wusch': ['ฟุ่บ!', 'ฟิ้ว!'],
  'klopf klopf': ['ก๊อก ก๊อก', 'ก๊อกๆ'],
  'seufz': ['เฮ้อ…', 'ถอนหายใจ…'],
  'schluchz': ['ฮึก…', 'สะอื้น…']
};
