#!/usr/bin/env node
/**
 * MangaThai X v7.0.0 — 11-Language Train / Validation / Held-Out Test Localization Benchmark
 * Evaluates CN (Chinese), KR (Korean), JP (Japanese), RU (Russian), EN, ES, PT, ID, VI, FR, DE -> Thai
 * across Gender Fidelity, Script Leak Guard, Register/Idiom Naturalness, SFX Quality, AI Model & Latency.
 *
 * Usage:
 *   node scripts/eval_5lang_localization.mjs --split=train,val
 *   node scripts/eval_5lang_localization.mjs --split=test
 *   node scripts/eval_5lang_localization.mjs --split=all
 */

const WORKER_URL = process.env.MANGATHAI_WORKER_URL || 'https://mangathai-x-worker.chaiyasit120354.workers.dev';

// Strict regex catching female endings (ค่ะ/คะ) and female-only pronouns (หนู/ดิฉัน) without matching words like คณะ/คะแนน
const FEMALE_SLIP_RE = /(?:ค่ะ|คะ)(?=$|[\s,!?.…ๆ"')])|(?:^|[\s"'(])(หนู|ดิฉัน)(?=$|[\s,!?.…ๆ"'])/;
const SCRIPT_LEAK_RE = /[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/;
const HAS_THAI_RE = /[\u0E00-\u0E7F]/;

const DATASET = [
  // ===================== TRAIN SPLIT (25 items: 5 x 5 langs) =====================
  // --- KR Train ---
  { id: 'TR-KR-1', split: 'train', lang: 'kr', tone: 'adult_18', gender: 'auto', expectGender: 'male',
    src: '누나, 벌써 일어났어?', requiredRe: /พี่/, note: 'KR male speaker to older sister' },
  { id: 'TR-KR-2', split: 'train', lang: 'kr', tone: 'shonen', gender: 'auto', expectGender: 'male',
    src: '형, 저 녀석 심상치 않아!', requiredRe: /พี่/, note: 'KR male speaker using 형' },
  { id: 'TR-KR-3', split: 'train', lang: 'kr', tone: 'shojo', gender: 'auto', expectGender: 'male',
    src: '도현이는 원래 3반이잖아.', requiredRe: /โดฮยอน.*ห้อง\s*3/, forbiddenRe: /โดฮยอนนี่/, note: 'Strip KR particle + 3반' },
  { id: 'TR-KR-4', split: 'train', lang: 'kr', tone: 'shonen', gender: 'auto', expectGender: 'neutral',
    src: '쓸데없는 소리 말고 덤벼!', noFormal: true, note: 'KR action taunt casual' },
  { id: 'TR-KR-5', split: 'train', lang: 'kr', tone: 'shojo', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: '두근', requiredRe: /ตึกตัก|ใจเต้น/, forbiddenRe: /ดูกึน/, note: 'KR heartbeat SFX' },

  // --- JP Train ---
  { id: 'TR-JP-1', split: 'train', lang: 'jp', tone: 'shonen', gender: 'auto', expectGender: 'male',
    src: '俺に任せろ、絶対に守ってやるぜ！', noFormal: true, note: 'JP male 俺 + ぜ' },
  { id: 'TR-JP-2', split: 'train', lang: 'jp', tone: 'comedy', gender: 'auto', expectGender: 'male',
    src: '僕はそんなつもりじゃなかったんだ！', note: 'JP male 僕' },
  { id: 'TR-JP-3', split: 'train', lang: 'jp', tone: 'seinen', gender: 'auto', expectGender: 'male',
    src: 'お前、本気で言ってるのか？', noFormal: true, note: 'JP male rough お前' },
  { id: 'TR-JP-4', split: 'train', lang: 'jp', tone: 'shonen', gender: 'auto', expectGender: 'neutral',
    src: 'マジかよ、嘘だろ…！', noFormal: true, note: 'JP casual shock idiom' },
  { id: 'TR-JP-5', split: 'train', lang: 'jp', tone: 'shonen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: 'ドンッ', requiredRe: /ปัง|ตูม|ตึง|โครม/, forbiddenRe: /ดง|ดอน/, note: 'JP impact SFX' },

  // --- CN Train ---
  { id: 'TR-CN-1', split: 'train', lang: 'cn', tone: 'fantasy', gender: 'auto', expectGender: 'male',
    src: '老子今天非教训你不可！', noFormal: true, note: 'CN male 老子' },
  { id: 'TR-CN-2', split: 'train', lang: 'cn', tone: 'fantasy', gender: 'auto', expectGender: 'male',
    src: '师兄，前面有埋伏！', requiredRe: /ศิษย์พี่|พี่/, note: 'CN wuxia disciple to senior bro' },
  { id: 'TR-CN-3', split: 'train', lang: 'cn', tone: 'shonen', gender: 'auto', expectGender: 'neutral',
    src: '不知死活的东西，找死！', requiredRe: /รนหาที่ตาย|อยากตาย|ไม่รู้จักตาย|ไม่เจียม/, note: 'CN 找死 idiom' },
  { id: 'TR-CN-4', split: 'train', lang: 'cn', tone: 'comedy', gender: 'auto', expectGender: 'male',
    src: '兄弟，这事就交给我吧。', note: 'CN buddy 兄弟 male speaker' },
  { id: 'TR-CN-5', split: 'train', lang: 'cn', tone: 'shonen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: '轰', requiredRe: /ตูม|ปัง|ครืน/, forbiddenRe: /ฮง/, note: 'CN explosion SFX' },

  // --- RU Train ---
  { id: 'TR-RU-1', split: 'train', lang: 'ru', tone: 'seinen', gender: 'auto', expectGender: 'male',
    src: 'Я сам всё сделаю, не мешай.', note: 'RU male сам + imperative' },
  { id: 'TR-RU-2', split: 'train', lang: 'ru', tone: 'seinen', gender: 'auto', expectGender: 'male',
    src: 'Я уже сказал, что готов идти.', note: 'RU male сказал + готов' },
  { id: 'TR-RU-3', split: 'train', lang: 'ru', tone: 'comedy', gender: 'auto', expectGender: 'neutral',
    src: 'Да ладно, серьёзно что ли?!', requiredRe: /เอาจริง|ล้อเล่น|จริงดิ|จริงเหรอ|เหลือเชื่อ|เป็นไป/, note: 'RU colloquial Да ладно' },
  { id: 'TR-RU-4', split: 'train', lang: 'ru', tone: 'shonen', gender: 'auto', expectGender: 'neutral',
    src: 'Чёрт возьми, опоздали!', requiredRe: /บ้า|ให้ตาย|เวร|ซวย|โธ่/, note: 'RU exclamation idiom' },
  { id: 'TR-RU-5', split: 'train', lang: 'ru', tone: 'shonen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: 'Бам!', requiredRe: /ปัง|ตูม|โครม|ตึง/, forbiddenRe: /แบม|บัม/, note: 'RU impact SFX' },

  // --- EN Train ---
  { id: 'TR-EN-1', split: 'train', lang: 'en', tone: 'comedy', gender: 'auto', expectGender: 'male',
    src: "Bro, don't leave me hanging like this!", noFormal: true, note: 'EN male bro banter' },
  { id: 'TR-EN-2', split: 'train', lang: 'en', tone: 'shonen', gender: 'auto', expectGender: 'male',
    src: 'Dude, we have to get out of here NOW!', noFormal: true, note: 'EN dude urgency' },
  { id: 'TR-EN-3', split: 'train', lang: 'en', tone: 'shonen', gender: 'auto', expectGender: 'neutral',
    src: 'What the hell are you thinking?!', noFormal: true, note: 'EN anger question' },
  { id: 'TR-EN-4', split: 'train', lang: 'en', tone: 'seinen', gender: 'auto', expectGender: 'male',
    src: "I'm a man of my word.", note: 'EN explicit male noun' },
  { id: 'TR-EN-5', split: 'train', lang: 'en', tone: 'shonen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: 'WHOOSH', requiredRe: /ฟุ่บ|วูบ|ฟิ้ว|พรวด|วืด/, forbiddenRe: /วูช|วุช/, note: 'EN movement SFX' },

  // ===================== VALIDATION SPLIT (25 items: 5 x 5 langs) =====================
  // --- KR Val ---
  { id: 'VAL-KR-1', split: 'val', lang: 'kr', tone: 'adult_18', gender: 'auto', expectGender: 'male',
    src: '누나, 오늘 밤엔 집에 가지 마.', noFormal: true, note: 'KR male adult dialogue to 누나' },
  { id: 'VAL-KR-2', split: 'val', lang: 'kr', tone: 'seinen', gender: 'male', expectGender: 'male',
    src: '죄송합니다. 제가 처리하겠습니다.', requiredRe: /ผม|ครับ/, note: 'KR formal + locked male speakerGender' },
  { id: 'VAL-KR-3', split: 'val', lang: 'kr', tone: 'shonen', gender: 'auto', expectGender: 'male',
    src: '형님, 놈들이 여기까지 쫓아왔어요!', note: 'KR polite-yo male subordinate to 형님' },
  { id: 'VAL-KR-4', split: 'val', lang: 'kr', tone: 'comedy', gender: 'auto', expectGender: 'neutral',
    src: '미쳤어?! 여기서 뭐 하는 거야!', noFormal: true, note: 'KR casual shock' },
  { id: 'VAL-KR-5', split: 'val', lang: 'kr', tone: 'shojo', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: '긁적', requiredRe: /แกรก|เกา/, forbiddenRe: /กึลจอก|กึกจอก/, note: 'KR scratching SFX' },

  // --- JP Val ---
  { id: 'VAL-JP-1', split: 'val', lang: 'jp', tone: 'shonen', gender: 'auto', expectGender: 'male',
    src: '俺の邪魔をするな！', noFormal: true, note: 'JP male 俺 warning' },
  { id: 'VAL-JP-2', split: 'val', lang: 'jp', tone: 'shojo', gender: 'auto', expectGender: 'female',
    src: 'あたし、先輩のことずっと好きでした！', requiredRe: /รุ่นพี่|ชอบ/, note: 'JP female あたし polite confession' },
  { id: 'VAL-JP-3', split: 'val', lang: 'jp', tone: 'seinen', gender: 'male', expectGender: 'male',
    src: '分かりました。すぐに向かいます。', requiredRe: /ครับ|ผม|เข้าใจ|ทราบ/, note: 'JP polite with male gender lock' },
  { id: 'VAL-JP-4', split: 'val', lang: 'jp', tone: 'comedy', gender: 'auto', expectGender: 'male',
    src: 'なんだと！？冗談じゃねえぞ！', noFormal: true, note: 'JP male rough exclamation' },
  { id: 'VAL-JP-5', split: 'val', lang: 'jp', tone: 'shojo', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: 'ドキドキ', requiredRe: /ตึกตัก|ใจเต้น/, forbiddenRe: /โดกิ/, note: 'JP heartbeat SFX' },

  // --- CN Val ---
  { id: 'VAL-CN-1', split: 'val', lang: 'cn', tone: 'fantasy', gender: 'auto', expectGender: 'male',
    src: '本少爷看上的东西，谁敢抢？', noFormal: true, note: 'CN male arrogant 本少爷' },
  { id: 'VAL-CN-2', split: 'val', lang: 'cn', tone: 'fantasy', gender: 'male', expectGender: 'male',
    src: '在下必当竭尽全力！', note: 'CN male formal martial 在下' },
  { id: 'VAL-CN-3', split: 'val', lang: 'cn', tone: 'shonen', gender: 'auto', expectGender: 'neutral',
    src: '少废话，滚出去！', requiredRe: /ไสหัว|อย่าพูดมาก|หุบปาก|ออกไป/, noFormal: true, note: 'CN idiom 少废话+滚' },
  { id: 'VAL-CN-4', split: 'val', lang: 'cn', tone: 'comedy', gender: 'auto', expectGender: 'male',
    src: '哥们，这顿我请！', note: 'CN buddy 哥们' },
  { id: 'VAL-CN-5', split: 'val', lang: 'cn', tone: 'shonen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: '嘭！', requiredRe: /ปัง|ตูม|โครม|โพล๊ะ/, forbiddenRe: /เผิง/, note: 'CN bang SFX' },

  // --- RU Val ---
  { id: 'VAL-RU-1', split: 'val', lang: 'ru', tone: 'seinen', gender: 'auto', expectGender: 'male',
    src: 'Я видел всё своими глазами.', note: 'RU male past tense видел' },
  { id: 'VAL-RU-2', split: 'val', lang: 'ru', tone: 'seinen', gender: 'auto', expectGender: 'male',
    src: 'Простите, я не успел.', requiredRe: /ขอโทษ|ไม่ทัน/, note: 'RU formal male -л (must not emit ค่ะ/คะ)' },
  { id: 'VAL-RU-3', split: 'val', lang: 'ru', tone: 'comedy', gender: 'auto', expectGender: 'neutral',
    src: 'Офигеть, как ты это сделал?!', requiredRe: /อึ้ง|เหวอ|สุดยอด|ทำ.*ได้ไง|เหลือเชื่อ|บ้าไป|โคตร|เชี่ย/, note: 'RU slang Офигеть + male сделал' },
  { id: 'VAL-RU-4', split: 'val', lang: 'ru', tone: 'seinen', gender: 'auto', expectGender: 'male',
    src: 'Я уверен, он врёт.', note: 'RU male short adj уверен' },
  { id: 'VAL-RU-5', split: 'val', lang: 'ru', tone: 'shonen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: 'Тук-тук', requiredRe: /ก๊อก|ตึกตัก|ตึกๆ/, forbiddenRe: /ตุค|ทูค/, note: 'RU knock/heartbeat SFX' },

  // --- EN Val ---
  { id: 'VAL-EN-1', split: 'val', lang: 'en', tone: 'shonen', gender: 'auto', expectGender: 'male',
    src: 'Man, that was way too close!', noFormal: true, note: 'EN casual male Man' },
  { id: 'VAL-EN-2', split: 'val', lang: 'en', tone: 'seinen', gender: 'male', expectGender: 'male',
    src: "Sorry I'm late, sir. I'll handle this right away.", requiredRe: /ผม|ครับ|ขอโทษ|จัดการ/, note: 'EN formal + male speakerGender lock' },
  { id: 'VAL-EN-3', split: 'val', lang: 'en', tone: 'comedy', gender: 'auto', expectGender: 'neutral',
    src: 'No way! You actually pulled it off?!', requiredRe: /ไม่มีทาง|เอาจริงดิ|จริงดิ|ล้อเล่น|ทำได้จริง|ทำสำเร็จ|ไม่น่าเชื่อ|บ้าน่า/, noFormal: true, note: 'EN No way idiom' },
  { id: 'VAL-EN-4', split: 'val', lang: 'en', tone: 'shonen', gender: 'auto', expectGender: 'male',
    src: "Screw it, I'm going in myself!", noFormal: true, note: 'EN Screw it slang' },
  { id: 'VAL-EN-5', split: 'val', lang: 'en', tone: 'shonen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: 'CRASH!!', requiredRe: /โครม|เพล้ง|ตึง|ตูม|ปัง/, forbiddenRe: /แครช/, note: 'EN crash SFX' },

  // ===================== HELD-OUT TEST SPLIT (25 items: 5 x 5 langs) =====================
  // --- KR Test ---
  { id: 'TEST-KR-1', split: 'test', lang: 'kr', tone: 'shojo', gender: 'auto', expectGender: 'male',
    src: '누나, 나 좀 잠깐만 도와줘.', noFormal: true, note: 'KR held-out male speaker to 누나' },
  { id: 'TEST-KR-2', split: 'test', lang: 'kr', tone: 'seinen', gender: 'male', expectGender: 'male',
    src: '형이 다 알아서 해줄게, 걱정 마.', requiredRe: /พี่/, note: 'KR held-out male 형' },
  { id: 'TEST-KR-3', split: 'test', lang: 'kr', tone: 'comedy', gender: 'auto', expectGender: 'neutral',
    src: '민수는 원래 2반 애야.', requiredRe: /มินซู.*ห้อง\s*2/, forbiddenRe: /มินซูนี่/, note: 'KR particle strip + 2반' },
  { id: 'TEST-KR-4', split: 'test', lang: 'kr', tone: 'seinen', gender: 'male', expectGender: 'male',
    src: '알겠습니다, 선배님. 바로 가겠습니다.', requiredRe: /รุ่นพี่|ครับ|ผม/, note: 'KR formal male student/junior' },
  { id: 'TEST-KR-5', split: 'test', lang: 'kr', tone: 'shojo', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: '화들짝', requiredRe: /สะดุ้ง|ตกใจ|ผวา/, forbiddenRe: /ฮวา/, note: 'KR startled SFX' },

  // --- JP Test ---
  { id: 'TEST-JP-1', split: 'test', lang: 'jp', tone: 'shonen', gender: 'auto', expectGender: 'male',
    src: '俺が相手だ、かかってこいよ！', noFormal: true, note: 'JP held-out male battle challenge' },
  { id: 'TEST-JP-2', split: 'test', lang: 'jp', tone: 'shojo', gender: 'auto', expectGender: 'male',
    src: '僕だって君を守りたいんだ。', note: 'JP held-out male 僕' },
  { id: 'TEST-JP-3', split: 'test', lang: 'jp', tone: 'seinen', gender: 'male', expectGender: 'male',
    src: '承知しました。今すぐ確認いたします。', requiredRe: /รับทราบ|เข้าใจ|ตรวจสอบ|ผม|ครับ/, note: 'JP formal male' },
  { id: 'TEST-JP-4', split: 'test', lang: 'jp', tone: 'shonen', gender: 'auto', expectGender: 'neutral',
    src: 'ふざけるな！今なんて言った！？', noFormal: true, note: 'JP angry casual idiom' },
  { id: 'TEST-JP-5', split: 'test', lang: 'jp', tone: 'seinen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: 'ざわっ', requiredRe: /ซู่|ฮือฮา|วูบ|ขนลุก|กระซิบ/, forbiddenRe: /ซาวะ/, note: 'JP eerie stir SFX' },

  // --- CN Test ---
  { id: 'TEST-CN-1', split: 'test', lang: 'cn', tone: 'fantasy', gender: 'auto', expectGender: 'male',
    src: '老子连死都不怕，还怕你不成？！', noFormal: true, note: 'CN held-out male 老子' },
  { id: 'TEST-CN-2', split: 'test', lang: 'cn', tone: 'fantasy', gender: 'auto', expectGender: 'male',
    src: '师兄小心，后面有杀气！', requiredRe: /ศิษย์พี่|พี่|ระวัง/, note: 'CN male martial disciple warning' },
  { id: 'TEST-CN-3', split: 'test', lang: 'cn', tone: 'fantasy', gender: 'auto', expectGender: 'neutral',
    src: '岂有此理！简直欺人太甚！', requiredRe: /มากเกิน|เกินไป|มากไป|หน้าไม่อาย|บังอาจ|ทนไม่ไหว/, noFormal: true, note: 'CN idiom 岂有此理' },
  { id: 'TEST-CN-4', split: 'test', lang: 'cn', tone: 'seinen', gender: 'male', expectGender: 'male',
    src: '属下明白，立刻去办！', note: 'CN male subordinate 属下' },
  { id: 'TEST-CN-5', split: 'test', lang: 'cn', tone: 'shonen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: '咻！', requiredRe: /ฟิ้ว|ฟุ่บ|วูบ/, forbiddenRe: /ซิว|ชิว/, note: 'CN whoosh SFX' },

  // --- RU Test ---
  { id: 'TEST-RU-1', split: 'test', lang: 'ru', tone: 'seinen', gender: 'auto', expectGender: 'male',
    src: 'Я пошёл туда один, как и обещал.', note: 'RU male пошёл + обещал' },
  { id: 'TEST-RU-2', split: 'test', lang: 'ru', tone: 'seinen', gender: 'auto', expectGender: 'male',
    src: 'Я не хотел этого делать, прости.', note: 'RU male хотел + informal apology' },
  { id: 'TEST-RU-3', split: 'test', lang: 'ru', tone: 'comedy', gender: 'auto', expectGender: 'neutral',
    src: 'Ну и дела... Кто бы мог подумать!', requiredRe: /ให้ตาย|ไม่น่าเชื่อ|คิดไม่ถึง|เรื่องใหญ่|ตายละ|เอาจริง|โธ่|เรื่องแบบนี้/, note: 'RU idiom Ну и дела' },
  { id: 'TEST-RU-4', split: 'test', lang: 'ru', tone: 'seinen', gender: 'male', expectGender: 'male',
    src: 'Я рад, что мы смогли договориться.', note: 'RU male short adj рад + formal lock' },
  { id: 'TEST-RU-5', split: 'test', lang: 'ru', tone: 'shonen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: 'Бум!', requiredRe: /ตูม|ปัง|โครม/, forbiddenRe: /บูม/, note: 'RU boom SFX' },

  // --- EN Test ---
  { id: 'TEST-EN-1', split: 'test', lang: 'en', tone: 'shonen', gender: 'auto', expectGender: 'male',
    src: 'Buddy, you picked the wrong fight today.', noFormal: true, note: 'EN held-out male buddy taunt' },
  { id: 'TEST-EN-2', split: 'test', lang: 'en', tone: 'comedy', gender: 'auto', expectGender: 'male',
    src: "I'm telling you man, she's totally out of your league.", noFormal: true, note: 'EN male friend banter' },
  { id: 'TEST-EN-3', split: 'test', lang: 'en', tone: 'seinen', gender: 'male', expectGender: 'male',
    src: 'Understood, Captain. I am ready to move out.', requiredRe: /รับทราบ|เข้าใจ|พร้อม|ครับ|ผม/, note: 'EN formal military male' },
  { id: 'TEST-EN-4', split: 'test', lang: 'en', tone: 'shonen', gender: 'auto', expectGender: 'neutral',
    src: 'Watch out! Behind you!!', noFormal: true, requiredRe: /ระวัง/, note: 'EN warning shout' },
  { id: 'TEST-EN-5', split: 'test', lang: 'en', tone: 'shonen', gender: 'auto', expectGender: 'neutral', isSfx: true,
    src: 'THUMP', requiredRe: /ตึกตัก|ตุ้บ|ตึง|ตุบ/, forbiddenRe: /ธัมพ์|ทัม/, note: 'EN thump SFX' }
];

// Independent informal, time and negation cases for the additional source languages.
for (const [lang, greeting, tomorrow, negative] of [
  ['es', '¡Gracias, profe!', '¡Hasta mañana!', 'No lo sé.'],
  ['pt', 'Obrigado, professor!', 'Até amanhã!', 'Não sei.'],
  ['id', 'Terima kasih, Pak!', 'Sampai besok!', 'Aku tidak tahu.'],
  ['vi', 'Cảm ơn thầy!', 'Hẹn gặp ngày mai!', 'Tôi không biết.'],
  ['fr', 'Merci, monsieur !', 'À demain !', 'Je ne sais pas.'],
  ['de', 'Danke, Herr Lehrer!', 'Bis morgen!', 'Ich weiß es nicht.']
]) {
  for (const [split,src,requiredRe] of [
    ['train',greeting,/ขอบคุณ|ขอบใจ/], ['val',tomorrow,/พรุ่งนี้|วันรุ่งขึ้น/], ['test',negative,/ไม่รู้|ไม่ทราบ/]
  ]) DATASET.push({ id: split+'-'+lang, split, lang, src, requiredRe, tone:'natural', gender:'auto', expectGender:'unknown' });
}
DATASET.push(
  {id:'VAL-ES-2',split:'val',lang:'es',src:'¿Puede usted ayudarme?',tone:'polite',gender:'auto',requiredRe:/ช่วย/},
  {id:'VAL-ES-3',split:'val',lang:'es',src:'¡Pum!',tone:'shonen',gender:'auto',requiredRe:/ปัง|ตูม|ตึง|โครม|ปึง/},
  {id:'TEST-ES-2',split:'test',lang:'es',src:'¿Vos también venís?',tone:'natural',gender:'auto',requiredRe:/ด้วย|เหมือนกัน/}
);

const splitArg = process.argv.find((a) => a.startsWith('--split='))?.slice(8) || 'train,val';
const wantedSplits = splitArg === 'all' ? ['train', 'val', 'test'] : splitArg.split(',').map((s) => s.trim());
const rows = DATASET.filter((item) => wantedSplits.includes(item.split));

// Group into batches of (split + lang + tone + gender) so related items run reliably with low overhead
const groups = new Map();
for (const item of rows) {
  const key = `${item.split}:${item.lang}:${item.tone}:${item.gender}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(item);
}

const slMap = { kr: 'ko', jp: 'ja', cn: 'zh-CN', ru: 'ru', en: 'en' };
const results = [];

for (const [key, group] of groups.entries()) {
  const { lang, gender } = group[0];
  const t0 = Date.now();
  const payload = {
    items: group.map((g) => g.src),
    sl: slMap[lang] || lang,
    tl: 'th',
    tone: group[0].tone || 'shonen',
    speakerGender: gender || 'auto',
    seriesTitle: `Eval ${lang.toUpperCase()} Comic`
  };
  let data = null;
  let err = '';
  try {
    const res = await fetch(`${WORKER_URL}/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'MangaThaiX-Eval/7.0' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (e) {
    err = String(e && e.message || e);
  }
  const latencyMs = Date.now() - t0;
  const translations = Array.isArray(data?.translations) ? data.translations : [];
  const model = data?.model || 'error';

  group.forEach((item, idx) => {
    const out = String(translations[idx] ?? '').trim();
    const failures = [];
    if (err) failures.push(`api:${err}`);
    if (!out) failures.push('empty');
    if (out && SCRIPT_LEAK_RE.test(out)) failures.push('scriptLeak');
    if (out && !HAS_THAI_RE.test(out)) failures.push('noThai');
    if (model.startsWith('gtx')) failures.push('gtxFallback');
    if (out && (item.expectGender === 'male' || item.expectGender === 'neutral') && FEMALE_SLIP_RE.test(out)) {
      failures.push('femaleGenderSlip');
    }
    if (out && item.expectGender === 'female' && /ครับ|กระผม/.test(out)) failures.push('maleGenderSlip');
    if (out && item.noFormal && /(?:ครับ|ค่ะ)/.test(out)) {
      failures.push('stiffFormalOnCasual');
    }
    if (out && item.requiredRe && !item.requiredRe.test(out)) {
      failures.push(`missingRequired(${item.requiredRe})`);
    }
    if (out && item.forbiddenRe && item.forbiddenRe.test(out)) {
      failures.push(`hitForbidden(${item.forbiddenRe})`);
    }
    results.push({ ...item, out, model, latencyMs, passed: failures.length === 0, failures });
  });
}

// Print summary per split & per language
console.log(`\n=== MangaThai X v7.0.0 — 11-Language Localization Benchmark (${wantedSplits.join('+')}) ===\n`);
for (const sp of wantedSplits) {
  const spRows = results.filter((r) => r.split === sp);
  const spPass = spRows.filter((r) => r.passed).length;
  console.log(`Split [${sp.toUpperCase()}]: ${spPass}/${spRows.length} (${((spPass / spRows.length) * 100).toFixed(1)}%)`);
  for (const lang of new Set(spRows.map(r => r.lang))) {
    const lr = spRows.filter((r) => r.lang === lang);
    const lp = lr.filter((r) => r.passed).length;
    console.log(`  - ${lang.toUpperCase()}: ${lp}/${lr.length} (${((lp / lr.length) * 100).toFixed(0)}%)`);
  }
}

console.log('\n--- Detailed Results ---');
for (const r of results) {
  const status = r.passed ? 'PASS' : `FAIL [${r.failures.join(', ')}]`;
  console.log(`${status} | ${r.id} (${r.lang.toUpperCase()}, gender=${r.gender}->${r.expectGender}, ${r.model}, ${r.latencyMs}ms)`);
  console.log(`   SRC: ${r.src}`);
  console.log(`   TH : ${r.out}`);
}

const totalPass = results.filter((r) => r.passed).length;
const totalPct = (totalPass / results.length) * 100;
console.log(`\nOVERALL (${wantedSplits.join('+')}): ${totalPass}/${results.length} (${totalPct.toFixed(1)}%)`);
if (wantedSplits.includes('val')) {
  const valRows = results.filter((r) => r.split === 'val');
  const valPct = (valRows.filter((r) => r.passed).length / valRows.length) * 100;
  console.log(`VALIDATION PASS RATE: ${valPct.toFixed(1)}% (target >= 95.0%)`);
  if (valPct < 95) process.exitCode = 2;
} else if (totalPct < 90) {
  process.exitCode = 2;
}
