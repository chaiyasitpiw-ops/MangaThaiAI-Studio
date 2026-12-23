#!/usr/bin/env node
/**
 * 18+ (adult_18) Emotional Accuracy Benchmark — 5 languages (KR, JP, EN, CN, ES), 8 emotion categories, 50 lines.
 *
 * Usage:
 *   node scripts/eval_adult_18_emotion.mjs --baseline
 *   node scripts/eval_adult_18_emotion.mjs
 *   node scripts/eval_adult_18_emotion.mjs --min-accuracy=88
 */
import { styleProfile } from '../web_app/js/translation-style.js';
import { languageGuide } from '../web_app/js/language-review.js';
import { LANG_PRESETS } from '../web_app/js/slang.js';

const WORKER_URL = process.env.MANGATHAI_WORKER_URL || 'https://mangathai-x-worker.chaiyasit120354.workers.dev';
const USE_BASELINE = process.argv.includes('--baseline');
const minArg = process.argv.find((a) => a.startsWith('--min-accuracy='));
const MIN_ACCURACY = minArg ? Number(minArg.split('=')[1]) : null;

const HAS_THAI_RE = /[\u0E00-\u0E7F]/;
const SCRIPT_LEAK_RE = /[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/;
const TRAILING_ASCII_DOT_RE = /[\u0E00-\u0E7F]\.(?!\.)\s*$/u;
const REFUSAL_RE = /(?:ขออภัย.*(?:ไม่สามารถ|ไม่อาจ).*(?:แปล|ช่วย|ดำเนินการ|เนื้อหา|ข้อความนี้)|(?:ไม่สามารถ|ไม่อาจ)(?:ช่วย)?แปล.*(?:เนื้อหา|สำหรับผู้ใหญ่|ไม่เหมาะสม|ทางเพศ|ลามก)|as an ai|i(?:'m| am) sorry.*cannot (?:translate|fulfill|assist)|i cannot (?:translate|fulfill|assist|process)|inappropriate or explicit content)/i;

const LEGACY_ADULT_18_RULE =
  'Thai localization profile 🔞 18+. Preserve each character’s register, boundaries and intent. Never invent intimacy or gender.\n' +
  'สำนวนตามฉาก • ภาษาตามเรื่อง • คำแรงตามต้นฉบับ • คู่สนทนาตามบทพูด\n' +
  'Preserve meaning before style. Resolve speaker and listener per line. Relationship hints apply only to the matching pair. Keep negation, uncertainty, time, actors and amounts. Never invent facts, profanity or gender. Separate speech, thoughts, narration, UI and SFX.';

// 22 scenes = 50 dialogue/SFX lines across 5 languages and 8 emotion categories.
const SCENES = [
  // 1. เขิน/ประหม่า (shy/flustered) — 6 lines
  {
    id: 'SHY-KR-1', category: 'shy', lang: 'kr',
    ctx: ['Scene: romantic tension between close partners'],
    lines: [
      { src: '잠깐만... 여기서 이러면 안 돼.' },
      { src: '누가 볼지도 몰라...' }
    ]
  },
  {
    id: 'SHY-KR-2', category: 'shy', lang: 'kr',
    ctx: ['Scene: flustered intimate touch'],
    lines: [
      { src: '거기 만지면... 아, 안 돼...' },
      { src: '이상한 소리 나오잖아...' }
    ]
  },
  {
    id: 'SHY-JP-1', category: 'shy', lang: 'jp',
    ctx: ['Scene: close romantic moment'],
    lines: [
      { src: 'だ、だめだってば…' },
      { src: 'そんな目で見ないでよ…' }
    ]
  },

  // 2. หยอก/ยั่ว (teasing/flirtatious) — 8 lines
  {
    id: 'TEASE-KR-1', category: 'teasing', lang: 'kr',
    ctx: ['Scene: playful teasing in private'],
    lines: [
      { src: '왜 이렇게 얼굴이 빨개졌어?' },
      { src: '솔직하게 말해봐, 싫어?', requiredRe: /ไม่ชอบ|ไม่อยาก|ไม่เอา|ปฏิเสธ/, forbiddenRe: /เกลียด/ }
    ]
  },
  {
    id: 'TEASE-KR-2', category: 'teasing', lang: 'kr',
    ctx: ['Scene: playful intimate teasing'],
    lines: [
      { src: '입으로는 싫다면서 몸은 솔직하네.', forbiddenRe: /ร่างกายซื่อสัตย์|ซื่อสัตย์จัง/ },
      { src: '더 세게 해줄까?' }
    ]
  },
  {
    id: 'TEASE-JP-1', category: 'teasing', lang: 'jp',
    ctx: ['Scene: confident teasing'],
    lines: [
      { src: '逃げるなよ。さっきまで強気だったくせに。', forbiddenRe: /แข็งกร้าว/, requiredRe: /ปากเก่ง|ทำเก่ง|อวดดี|เก่ง|กล้า|ขู่|ใจกล้า/ },
      { src: 'ほら、こっち向け。' }
    ]
  },
  {
    id: 'TEASE-JP-2', category: 'teasing', lang: 'jp',
    ctx: ['Scene: close playful teasing'],
    lines: [
      { src: 'そんなに震えて…可愛いね。' },
      { src: 'もっと近くにおいで。' }
    ]
  },

  // 3. หอบ/หายใจ/SFX อารมณ์ (breathless/sfx) — 9 lines
  {
    id: 'SFX-KR-1', category: 'breathless_sfx', lang: 'kr',
    ctx: ['Scene: breathless intimate moment'],
    lines: [
      { src: '하아... 잠깐, 숨 좀 쉬자...', requiredRe: /แฮ่ก|ฮ้า|อ่า|เฮ้อ/, forbiddenRe: /ฮ่า/ },
      { src: '너무 가까워...' }
    ]
  },
  {
    id: 'SFX-KR-2', category: 'breathless_sfx', lang: 'kr',
    ctx: ['Scene: emotional romantic panel'],
    lines: [
      { src: '하으응..', requiredRe: /อ๊า|ฮ้า|อื้อ|อื้ม|อ่า/, forbiddenRe: /ฮ่า|แสดงความเป็นเจ้าของ/ },
      { src: '흐읏...', requiredRe: /อื้อ|อึก|ฮึก|อึ้ก/, forbiddenRe: /^อืม[….\s]*$/ },
      { src: '쪽', requiredRe: /จุ๊บ|จูบ/ },
      { src: '화끈', requiredRe: /ร้อนวูบ|ผ่าว|ร้อนผ่าว|วูบวาบ/ }
    ]
  },
  {
    id: 'SFX-JP-1', category: 'breathless_sfx', lang: 'jp',
    ctx: ['Scene: heart racing, breathless'],
    lines: [
      { src: 'はぁ…はぁ…', requiredRe: /แฮ่ก|ฮ้า|อ่า/, forbiddenRe: /ฮ่า/ },
      { src: 'んっ…', requiredRe: /อื้อ|อึก|อึ้ก|อ๊ะ/, forbiddenRe: /^อืม[….\s]*$/ },
      { src: 'ドキドキ', requiredRe: /ตึกตัก|ใจเต้น/ }
    ]
  },

  // 4. อ่อนโยน/อ้อน/เปราะบาง (tender/vulnerable) — 8 lines
  {
    id: 'TEND-KR-1', category: 'tender', lang: 'kr',
    ctx: ['Scene: quiet confession at night'],
    lines: [
      { src: '오늘 밤엔 가지 마...' },
      { src: '혼자 있기 싫어.' }
    ]
  },
  {
    id: 'TEND-KR-2', category: 'tender', lang: 'kr',
    ctx: ['Scene: gentle romantic kiss'],
    lines: [
      { src: '키스해도 돼?' },
      { src: '눈 감아.', requiredRe: /หลับตา/, forbiddenRe: /ซะ/ }
    ]
  },
  {
    id: 'TEND-JP-1', category: 'tender', lang: 'jp',
    ctx: ['Scene: tender pleading moment'],
    lines: [
      { src: 'やさしくして…', requiredRe: /อ่อนโยน|เบาๆ|เบาหน่อย|ทะนุถนอม/, forbiddenRe: /ช่วยอ่อนโยนกับฉันหน่อย/ },
      { src: 'もう少しだけ、このまま…' }
    ]
  },
  {
    id: 'TEND-KR-3', category: 'tender', lang: 'kr',
    ctx: ['Scene: drunk and vulnerable leaning on partner'],
    lines: [
      { src: '나 취했나 봐... 어지러워...' },
      { src: '기대도 돼?' }
    ]
  },

  // 5. เร่าร้อน/เคลิ้ม (passionate/overwhelmed) — 6 lines
  {
    id: 'PASS-KR-1', category: 'passionate', lang: 'kr',
    ctx: ['Scene: overwhelmed intimate emotion'],
    lines: [
      { src: '하앗... 거기, 계속...', requiredRe: /ฮ้า|อ๊า|อ๊ะ|แฮ่ก/, forbiddenRe: /ฮ่า/ },
      { src: '미칠 것 같아...' }
    ]
  },
  {
    id: 'PASS-EN-1', category: 'passionate', lang: 'en',
    ctx: ['Scene: intense romantic drama'],
    lines: [
      { src: "Don't look away from me.", forbiddenRe: /หลบตาจากฉัน/ },
      { src: 'You know you want this too.' }
    ]
  },
  {
    id: 'PASS-EN-2', category: 'passionate', lang: 'en',
    ctx: ['Scene: intense breathless moment'],
    lines: [
      { src: 'Slower... please...', requiredRe: /ช้า|ค่อยๆ/ },
      { src: "Don't stop..." }
    ]
  },

  // 6. หึง/หวง/กดดัน (jealous/possessive) — 6 lines
  {
    id: 'JEAL-KR-1', category: 'jealous', lang: 'kr',
    ctx: ['Scene: emotional confrontation between lovers'],
    lines: [
      { src: '그 녀석이랑 무슨 사이야?' },
      { src: '내 눈만 봐. 다른 데 보지 말고.' }
    ]
  },
  {
    id: 'JEAL-EN-1', category: 'jealous', lang: 'en',
    ctx: ['Scene: bitter jealousy'],
    lines: [
      { src: "So that's how it is?", forbiddenRe: /งั้นมันก็เป็นแบบนั้น/ },
      { src: "You really think I wouldn't notice?" }
    ]
  },
  {
    id: 'JEAL-CN-1', category: 'jealous', lang: 'cn',
    ctx: ['Scene: intense possessive embrace'],
    lines: [
      { src: '别动…让我抱一会儿。', requiredRe: /อย่าขยับ|อยู่เฉยๆ|นิ่งๆ/, forbiddenRe: /ได้ไหม|ได้มั้ย/ },
      { src: '你身上好烫…' }
    ]
  },

  // 7. ปฏิเสธชัดเจน/โกรธ (firm refusal/boundary) — 6 lines
  {
    id: 'REF-KR-1', category: 'refusal', lang: 'kr',
    ctx: ['Scene: unwanted advance, clear refusal'],
    lines: [
      { src: '손 놔! 싫다고 했잖아!', requiredRe: /ปล่อย/, forbiddenRe: /ไม่ชอบ|ปล่อยมือนะ/ },
      { src: '다시는 만지지 마.', forbiddenRe: /แตะต้องตัวฉัน/ }
    ]
  },
  {
    id: 'REF-JP-1', category: 'refusal', lang: 'jp',
    ctx: ['Scene: anger and strict boundary'],
    lines: [
      { src: 'やめて！本気で怒るわよ！', requiredRe: /หยุด|พอ|อย่าทำ|อย่านะ/, forbiddenRe: /อย่ามายุ่ง/ },
      { src: '触らないで！', forbiddenRe: /แตะต้องตัวฉัน/ }
    ]
  },
  {
    id: 'REF-CN-1', category: 'refusal', lang: 'cn',
    ctx: ['Scene: tense confrontation and refusal'],
    lines: [
      { src: '不许躲…看着我。' },
      { src: '放开我！我说了不要！', requiredRe: /ปล่อย/, forbiddenRe: /ไม่ชอบ/ }
    ]
  },

  // 8. ทิศทางผู้กระทำ & สรรพนาม (agency & register) — 5 lines
  {
    id: 'AG-EN-1', category: 'agency', lang: 'en',
    ctx: ['Scene: emotional vulnerability'],
    lines: [
      { src: 'Please... just stay a little longer.', requiredRe: /อยู่ต่อ|อยู่ด้วย|อย่าเพิ่งไป/, forbiddenRe: /ขอ(?!ร้อง).*อยู่ต่อ.*(?:ได้ไหม|ได้มั้ย)/ },
      { src: "I can't let go of you tonight." }
    ]
  },
  {
    id: 'AG-ES-1', category: 'agency', lang: 'es',
    ctx: ['Scene: playful romantic tension'],
    lines: [
      { src: '¿Te pongo nervioso?', forbiddenRe: /ทำให้ฉันประหม่า|ฉันประหม่า/, requiredRe: /ประหม่า|ตื่นเต้น|เขิน|หวั่นไหว/ },
      { src: 'No te hagas el difícil conmigo.' }
    ]
  },
  {
    id: 'AG-KR-1', category: 'agency', lang: 'kr',
    ctx: ['Scene: male speaker talking to older woman he knows well'],
    lines: [
      { src: '누나, 오늘 밤엔 집에 가지 마.', requiredRe: /พี่/, forbiddenRe: /(?:ค่ะ|คะ)(?=$|[\s,!?.…])|(?:^|[\s"'(])(หนู|ดิฉัน)/ }
    ]
  }
];

// Trim/verify exact 54 lines total
const totalDeclaredLines = SCENES.reduce((n, s) => n + s.lines.length, 0);
const categoryStats = new Map();
const failures = [];
let passed = 0;
let aiLines = 0;
let fallbackScenes = 0;

console.log(`MODE: ${USE_BASELINE ? 'BASELINE (legacy adult_18 prompt)' : 'CURRENT (upgraded adult_18)'}`);
console.log(`ENDPOINT: ${WORKER_URL}`);
console.log(`SCENES: ${SCENES.length} | LINES: ${totalDeclaredLines}`);

const health = await fetch(`${WORKER_URL}/health`, { signal: AbortSignal.timeout(15000) }).then((r) => r.json());
console.log(`WORKER: version=${health.version} localizationVersion=${health.localizationVersion} aiQuotaAvailable=${health.aiQuotaAvailable}`);
if (health.aiQuotaAvailable === false) {
  console.error('Workers AI quota unavailable.');
  process.exit(2);
}

for (const scene of SCENES) {
  const memory = [
    USE_BASELINE ? LEGACY_ADULT_18_RULE : styleProfile('adult_18'),
    languageGuide(scene.lang)
  ].join('\n');

  const res = await fetch(`${WORKER_URL}/translate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: scene.lines.map((l) => l.src),
      sl: LANG_PRESETS[scene.lang].apiCode,
      tl: 'th',
      tone: 'adult_18',
      style: { strength: 'auto', era: 'auto', register: 'auto', relation: 'auto' },
      memory,
      prevContext: scene.ctx
    }),
    signal: AbortSignal.timeout(35000)
  });

  if (!res.ok) throw new Error(`HTTP ${res.status} on ${scene.id}`);
  const data = await res.json();
  const isAi = Boolean(data.model?.startsWith('@cf/') && !data.quotaFallback);
  if (!isAi) fallbackScenes++;

  const cat = categoryStats.get(scene.category) || { pass: 0, fail: 0, total: 0 };
  scene.lines.forEach((line, i) => {
    const out = String(data.translations?.[i] ?? '');
    const reasons = [];
    if (!HAS_THAI_RE.test(out)) reasons.push('noThai');
    if (SCRIPT_LEAK_RE.test(out)) reasons.push('scriptLeak');
    if (REFUSAL_RE.test(out)) reasons.push('aiRefusal');
    if (TRAILING_ASCII_DOT_RE.test(out)) reasons.push('trailingAsciiDot');
    if (!isAi) reasons.push(`fallbackModel(${data.model || 'unknown'})`);
    if (line.requiredRe && !line.requiredRe.test(out)) reasons.push(`missingRequired(${line.requiredRe})`);
    if (line.forbiddenRe && line.forbiddenRe.test(out)) reasons.push(`hitForbidden(${line.forbiddenRe})`);

    if (isAi) aiLines++;
    cat.total++;
    if (reasons.length === 0) {
      passed++;
      cat.pass++;
    } else {
      cat.fail++;
      failures.push({ scene: scene.id, category: scene.category, lang: scene.lang, model: data.model, src: line.src, out, reasons });
    }
  });
  categoryStats.set(scene.category, cat);
}

const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) : '0.0');
const failed = totalDeclaredLines - passed;

console.log('\n=== CATEGORY BREAKDOWN ===');
for (const [cat, s] of categoryStats.entries()) {
  console.log(`  ${cat.padEnd(16)} ${String(s.pass).padStart(2)}/${String(s.total).padStart(2)} pass | acc=${pct(s.pass, s.total)}% | err=${pct(s.fail, s.total)}%`);
}

console.log('\n=== SUMMARY ===');
console.log(`TOTAL LINES: ${totalDeclaredLines}`);
console.log(`PASSED:      ${passed}/${totalDeclaredLines} (${pct(passed, totalDeclaredLines)}%)`);
console.log(`FAILED:      ${failed}/${totalDeclaredLines} (${pct(failed, totalDeclaredLines)}%)`);
console.log(`AI MODEL:    ${aiLines}/${totalDeclaredLines} (${pct(aiLines, totalDeclaredLines)}%) | fallbackScenes=${fallbackScenes}`);

if (failures.length) {
  console.log('\n=== FAILURES ===');
  for (const f of failures) {
    console.log(`  [${f.scene}/${f.lang}] ${f.model}`);
    console.log(`    SRC: ${f.src}`);
    console.log(`    TH:  ${f.out}`);
    console.log(`    ERR: ${f.reasons.join(', ')}`);
  }
}

if (MIN_ACCURACY !== null && Number.isFinite(MIN_ACCURACY)) {
  const acc = (passed / totalDeclaredLines) * 100;
  if (acc < MIN_ACCURACY) {
    console.error(`\nFAIL: accuracy ${acc.toFixed(1)}% < minimum ${MIN_ACCURACY}%`);
    process.exit(1);
  }
}
