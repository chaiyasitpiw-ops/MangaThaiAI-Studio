// Shared by the PWA, the translation Worker and chapter jobs. Keep this module DOM-free.
import { genreGuide } from './genre-guides.js';

function preset(label, desc, sample, promptRule, shortLabel = label) {
  return {label, shortLabel, desc, sample, promptRule};
}

export const TONE_PRESETS = {
  natural: {...preset('💬 ธรรมชาติ / เว็บตูน','ภาษาพูดลื่นไหลตามความสัมพันธ์','ไปกันเถอะ เดี๋ยวสายนะ','Everyday conversational Thai. Omit redundant subjects when unambiguous.','💬 ธรรมชาติ'), badge:'แนะนำ'},
  shonen: preset('⚔️ แอ็กชัน','บทต่อสู้กระชับ มีแรงส่ง','ระวังข้างหลัง!','Punchy battle dialogue. Keep tactical directions precise.'),
  fantasy: preset('🪄 จอมเวทตะวันตก','เวทมนตร์ อัศวิน และสมาคมจอมเวท','คราวก่อนเจ้าหนีไปได้…','Western magic and knights. Use ข้า/เจ้า only where rank and era fit. Avoid Chinese sect terms and excessive archaisms.','🪄 จอมเวท'),
  wuxia: preset('🗡️ กำลังภายใน','ยุทธภพ ลำดับศิษย์และสำนัก','ศิษย์พี่ อย่าฝืนเลย','Wuxia. Respect sect seniority, martial techniques and forms of address.'),
  xianxia: preset('☁️ เทพเซียน','คงชื่อขั้นบำเพ็ญและวิชา','อีกเพียงก้าวเดียวก็จะทะลวงขั้นได้แล้ว','Cultivation fantasy. Keep realms, spiritual power and immortal titles distinct.'),
  isekai: preset('🌀 ต่างโลก','แยกเสียงคนยุคใหม่กับคนในโลกใหม่','ที่นี่มันที่ไหนกันเนี่ย','Contrast modern inner thoughts with local register only when supported.'),
  game: preset('🎮 เกม / ระบบ','ข้อความระบบสั้น คงชื่อตัวแปรและตัวเลข','ได้รับค่าประสบการณ์ 50 หน่วย','Game UI. Concise labels. Preserve HP, MP, XP, ranks, signs and values. Separate dialogue from notifications.'),
  hunter: preset('🏹 ฮันเตอร์','แฟนตาซีเมือง กิลด์และดันเจียน','กิลด์ส่งทีมสำรองมาแล้ว','Modern hunter teams. Keep guild, gate, raid and rank terminology consistent. No period speech.'),
  court: preset('👑 ราชสำนัก','คำเรียกตามยศและฐานะ','ฝ่าบาททรงทราบแล้วหรือ','Court register by actual rank. Never invent royalty.'),
  school: preset('🎓 โรงเรียน','แยกบทพูดเพื่อน รุ่นพี่ และครู','พี่ ยังไม่กลับอีกเหรอ','School dialogue. Vary register between peers, older students and teachers.'),
  shojo: preset('🌸 โรแมนซ์','รักษาระยะความสนิทของตัวละคร','กลับด้วยกันไหม','Warm dialogue. Preserve awkwardness and boundaries. Never assume intimacy.'),
  drama: preset('🎭 ดราม่า','คงจังหวะเงียบและความรู้สึกที่พูดไม่หมด','ฉันแค่… อยากให้เธอฟัง','Preserve emotional subtext and hesitation without adding explanations.'),
  comedy: preset('😂 ตลก','รักษาจังหวะรับส่งมุก','เอาจริงดิ ไหนบอกว่าไหว','Idiomatic banter. Preserve setup, timing and punchline. Do not add jokes.'),
  seinen: preset('🌑 ดาร์กแฟนตาซี','บรรยากาศหม่น น้ำเสียงหนักแน่น','คำสาปยังอยู่…','Restrained dark fantasy. Preserve tension without inventing violence or threats.','🌑 ดาร์ก'),
  horror: preset('🕯️ สยองขวัญ','เว้นจังหวะลุ้น เก็บความคลุมเครือ','ได้ยินเสียงนั่นไหม…','Suspense, pauses and ambiguous noises. Do not reveal the unseen.'),
  mystery: preset('🔎 สืบสวน','รักษาเงื่อนเวลาและน้ำหนักหลักฐาน','เขาอาจยังอยู่ที่นี่','Preserve alibis, uncertainty, clues and exact time. Never resolve ambiguity early.'),
  scifi: preset('🚀 ไซไฟ','คำเทคนิคและหน่วยวัดสม่ำเสมอ','ระบบขับเคลื่อนขัดข้อง','Keep technical terms, units and identifiers consistent. Separate machine status from speech.'),
  daily: preset('🍵 ชีวิตประจำวัน','คุยกันสบาย ๆ ตามวัย','แวะกินอะไรก่อนไหม','Relaxed everyday exchanges. Match age and familiarity.'),
  historical: preset('🏮 ย้อนยุค','กลิ่นอายตามสมัยและถิ่นของเรื่อง','พรุ่งนี้ค่อยออกเดินทางกันเถอะ','Period diction appropriate to place and era. Avoid invented court or sect titles.'),
  regression: preset('⏳ ย้อนเวลา / แก้แค้น','แยกอดีตชาติกับชาตินี้ น้ำเสียงผู้รู้อนาคต','ชาตินี้จะไม่ยอมให้ซ้ำรอยเดิม','Regression fantasy. Distinguish past life from current timeline. Keep foreknowledge certain.','⏳ ย้อนเวลา'),
  villainess: preset('🌹 นางร้าย / โอโตเมะ','สำนวนชนชั้นสูง ประชดคม แยกเนื้อเรื่องนิยายเดิม','ในนิยายต้นฉบับ นางร้ายต้องถูกถอนหมั้น','Villainess otome. Noble register (คุณหนู/ท่านดยุก/องค์รัชทายาท). Contrast original novel plot with changes.','🌹 นางร้าย'),
  sports: preset('⚽ กีฬา','จังหวะสนามแข่ง คงสกอร์ เวลา และตำแหน่ง','อีกสองนาทีหมดครึ่งแรก ยิงเลย!','Sports action. Short calls, exact scores, match clock and positions.'),
  office: preset('💼 ออฟฟิศ / ธุรกิจ','ลำดับตำแหน่งในที่ทำงาน สุภาพตามสายงาน','ผู้จัดการคะ เอกสารประชุมพร้อมแล้วค่ะ','Workplace drama. Accurate corporate titles and polite-vs-peer register.','💼 ออฟฟิศ'),
  cooking: preset('🍳 ทำอาหาร','คงชื่อวัตถุดิบ เทคนิค และคำบรรยายรสชาติ','กลิ่นกระทะชัดมาก น้ำซุปกลมกล่อมสุด ๆ','Culinary comic. Accurate ingredients, cooking methods and vivid taste reactions.'),
  military: preset('🪖 ทหาร / สงคราม','ยศและหน่วยรบแม่นยำ คำสั่งวิทยุกระชับ','ผู้กอง หมวด 2 เข้าประจำจุดแล้ว รับทราบ','Military operations. Exact Thai ranks, units, coordinates and clipped radio talk.','🪖 ทหาร'),
  medical: preset('🩺 การแพทย์','ศัพท์คลินิก ขนาดยา และสัญญาณชีพแม่นยำ','ความดันตกแล้ว เตรียมห้องผ่าตัดด่วน!','Medical drama. Accurate Thai clinical terms, dosages and vitals; gentle with patients.'),
  bl: preset('💙 BL (ชายรักชาย)','คู่ตัวละครชาย รักษาสรรพนามและระยะความสนิท','พี่… ชอบผมจริง ๆ เหรอครับ','Boys’ Love. Male speakers use male/neutral pronouns and endings. Preserve exact intimacy.','💙 BL'),
  gl: preset('💗 GL (หญิงรักหญิง)','คู่ตัวละครหญิง รักษาสรรพนามและระยะความสนิท','พี่… ชอบฉันจริง ๆ เหรอคะ','Girls’ Love. Female speakers use female/neutral pronouns and endings. Preserve exact intimacy.','💗 GL'),
  polite: preset('✨ สุภาพ','ให้เกียรติคู่สนทนา ละคำลงท้ายเมื่อไม่รู้ผู้พูด','รอสักครู่นะครับ','Warm courteous Thai, ZERO profanity. Use gendered endings only for known speakers.'),
  adult_18: preset('🔞 18+','ถ่ายทอดอารมณ์ จังหวะ และระดับความสนิทตรงตามฉากจริง','เดี๋ยวก่อน… อย่าเพิ่งไปนะ','Mature romance & drama dialogue. Match each line’s true emotional mood (shy/flustered, teasing/playful, tender/vulnerable, passionate/overwhelmed, jealous/possessive, or angry/firm refusal). Preserve stutter, hesitation, breathy pauses (…) and tone shifts in natural spoken Thai without textbook phrasing. Keep firm refusal sharp and unambiguous (never soften anger with นะ or translate refusal as ไม่ชอบ); keep tender lines warm (never harsh commands like ซะ). Preserve exact subject/object direction and register. Render breaths and intimate SFX naturally (하아/はぁ panting->แฮ่ก.../ฮ้า..., never laughing ฮ่า; 흐읏/んっ->อื้อ.../อึก...; 하으응->อ๊า.../อื้อ...; 쪽/チュッ->จุ๊บ; 화끈->ร้อนวูบ). Never invent intimacy, profanity or gender.')
};

export const STYLE_OPTIONS = {
  strength: {auto:'ตามฉาก', light:'อ่อน', strong:'ชัดเจน'},
  blend: {
    auto:'ไม่มีแนวรอง', shonen:'แอ็กชัน', fantasy:'จอมเวท', wuxia:'กำลังภายใน', xianxia:'เทพเซียน',
    isekai:'ต่างโลก', game:'เกม / ระบบ', hunter:'ฮันเตอร์', court:'ราชสำนัก', school:'โรงเรียน',
    shojo:'โรแมนซ์', drama:'ดราม่า', comedy:'ตลก', seinen:'ดาร์ก', horror:'สยองขวัญ',
    mystery:'สืบสวน', scifi:'ไซไฟ', daily:'ชีวิตประจำวัน', historical:'ย้อนยุค', regression:'ย้อนเวลา',
    villainess:'นางร้าย', sports:'กีฬา', office:'ออฟฟิศ', cooking:'ทำอาหาร', military:'ทหาร',
    medical:'การแพทย์', bl:'BL', gl:'GL'
  },
  scene: {auto:'ปรับตามฉาก', fixed:'คงโทนทั้งตอน'},
  era: {auto:'ตามเรื่อง', modern:'ร่วมสมัย', period:'ย้อนยุค'},
  register: {auto:'ตามต้นฉบับ', clean:'เลี่ยงคำหยาบ', blunt:'คงความแรงเดิม'},
  relation: {auto:'ตามบทพูด', peers:'เพื่อน', rivals:'คู่แข่ง', mentor:'อาจารย์กับศิษย์', rank:'หัวหน้ากับลูกน้อง'},
  jpHonorific: {auto:'แปลงเป็นไทย', keep:'คง -ซัง/-คุง/-จัง'},
  jpNameOrder: {auto:'ตามต้นฉบับ', givenFirst:'ชื่อ-นามสกุล', familyFirst:'นามสกุล-ชื่อ'},
  cnRomanize: {auto:'จีนกลาง', teochew:'แต้จิ๋วกำลังภายใน'},
  krRomanize: {auto:'นิยมในเว็บตูน', royal:'ราชบัณฑิตฯ'}
};

export function styleOptions(input) {
  return Object.fromEntries(Object.entries(STYLE_OPTIONS).map(([key, options]) =>
    [key, Object.hasOwn(options, input?.[key]) ? input[key] : 'auto']));
}

export function styleProfile(tone, input, text = null, glossary = []) {
  const key = Object.hasOwn(TONE_PRESETS,tone) ? tone : 'natural';
  const opts = styleOptions(input);
  const {strength, blend, scene, era, register, relation, jpHonorific, jpNameOrder, cnRomanize, krRomanize} = opts;
  const preset = TONE_PRESETS[key];
  const extras = [
    blend !== 'auto' && blend !== key ? 'แนวรอง' + STYLE_OPTIONS.blend[blend] : '',
    scene !== 'auto' ? STYLE_OPTIONS.scene[scene] : '',
    jpHonorific !== 'auto' ? 'ญี่ปุ่น:' + STYLE_OPTIONS.jpHonorific[jpHonorific] : '',
    jpNameOrder !== 'auto' ? 'ชื่อญี่ปุ่น:' + STYLE_OPTIONS.jpNameOrder[jpNameOrder] : '',
    cnRomanize !== 'auto' ? 'ชื่อจีน:' + STYLE_OPTIONS.cnRomanize[cnRomanize] : '',
    krRomanize !== 'auto' ? 'ชื่อเกาหลี:' + STYLE_OPTIONS.krRomanize[krRomanize] : ''
  ].filter(Boolean);
  return [
    'Thai localization profile ' + preset.label + '. ' + preset.promptRule,
    'สำนวน' + STYLE_OPTIONS.strength[strength] + ' • ภาษา' + STYLE_OPTIONS.era[era] +
      ' • คำแรง' + STYLE_OPTIONS.register[register] + ' • คู่สนทนา' + STYLE_OPTIONS.relation[relation] +
      (extras.length ? ' • ' + extras.join(' • ') : ''),
    'Preserve meaning before style. Resolve speaker and listener per line. Relationship hints apply only to the matching pair. Keep negation, uncertainty, time, actors and amounts. Never invent facts, profanity or gender. Separate speech, thoughts, narration, UI and SFX.',
    genreGuide(key, opts, text, glossary)
  ].join('\n');
}

// Only enumerated choices leave the device for GitHub Actions.
export function cloudStyle(series, tone) {
  return JSON.stringify({tone: Object.hasOwn(TONE_PRESETS,tone) ? tone : 'natural', ...styleOptions(series?.style)});
}
