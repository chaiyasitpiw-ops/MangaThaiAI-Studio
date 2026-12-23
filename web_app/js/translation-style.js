// Shared by the PWA, the translation Worker and chapter jobs. Keep this module DOM-free.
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
  polite: preset('✨ สุภาพ','ให้เกียรติคู่สนทนา ละคำลงท้ายเมื่อไม่รู้ผู้พูด','รอสักครู่นะครับ','Warm courteous Thai, ZERO profanity. Use gendered endings only for known speakers.'),
  adult_18: preset('🔞 18+','ถ่ายทอดอารมณ์ จังหวะ และระดับความสนิทตรงตามฉากจริง','เดี๋ยวก่อน… อย่าเพิ่งไปนะ','Mature romance & drama dialogue. Match each line’s true emotional mood (shy/flustered, teasing/playful, tender/vulnerable, passionate/overwhelmed, jealous/possessive, or angry/firm refusal). Preserve stutter, hesitation, breathy pauses (…) and tone shifts in natural spoken Thai without textbook phrasing. Keep firm refusal sharp and unambiguous (never soften anger with นะ or translate refusal as ไม่ชอบ); keep tender lines warm (never harsh commands like ซะ). Preserve exact subject/object direction and register. Render breaths and intimate SFX naturally (하아/はぁ panting->แฮ่ก.../ฮ้า..., never laughing ฮ่า; 흐읏/んっ->อื้อ.../อึก...; 하으응->อ๊า.../อื้อ...; 쪽/チュッ->จุ๊บ; 화끈->ร้อนวูบ). Never invent intimacy, profanity or gender.')
};

export const STYLE_OPTIONS = {
  strength: {auto:'ตามฉาก', light:'อ่อน', strong:'ชัดเจน'},
  era: {auto:'ตามเรื่อง', modern:'ร่วมสมัย', period:'ย้อนยุค'},
  register: {auto:'ตามต้นฉบับ', clean:'เลี่ยงคำหยาบ', blunt:'คงความแรงเดิม'},
  relation: {auto:'ตามบทพูด', peers:'เพื่อน', rivals:'คู่แข่ง', mentor:'อาจารย์กับศิษย์', rank:'หัวหน้ากับลูกน้อง'}
};

export function styleOptions(input) {
  return Object.fromEntries(Object.entries(STYLE_OPTIONS).map(([key, options]) =>
    [key, Object.hasOwn(options, input?.[key]) ? input[key] : 'auto']));
}

export function styleProfile(tone, input) {
  const key = Object.hasOwn(TONE_PRESETS,tone) ? tone : 'natural';
  const {strength, era, register, relation} = styleOptions(input);
  const preset = TONE_PRESETS[key];
  return [
    'Thai localization profile ' + preset.label + '. ' + preset.promptRule,
    'สำนวน' + STYLE_OPTIONS.strength[strength] + ' • ภาษา' + STYLE_OPTIONS.era[era] +
      ' • คำแรง' + STYLE_OPTIONS.register[register] + ' • คู่สนทนา' + STYLE_OPTIONS.relation[relation],
    'Preserve meaning before style. Resolve speaker and listener per line. Relationship hints apply only to the matching pair. Keep negation, uncertainty, time, actors and amounts. Never invent facts, profanity or gender. Separate speech, thoughts, narration, UI and SFX.'
  ].join('\n');
}

// Only enumerated choices leave the device for GitHub Actions.
export function cloudStyle(series, tone) {
  return JSON.stringify({tone: Object.hasOwn(TONE_PRESETS,tone) ? tone : 'natural', ...styleOptions(series?.style)});
}
