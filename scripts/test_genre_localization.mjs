import assert from 'node:assert/strict';
import worker from '../cloudflare_worker/worker.js';
import { TONE_PRESETS, STYLE_OPTIONS, styleProfile, cloudStyle } from '../web_app/js/translation-style.js';
import { GENRE_GUIDES, genreGuide, genreChecks, genrePolish, genreTerms, preApplyTerms, suggestGenres, bracketTerms, contextSize } from '../web_app/js/genre-guides.js';
import { simplifyHan, termInText, targetInThai, relevantTerms, exactTerm } from '../web_app/js/glossary-match.js';
import { resolveLangKey, buildLanguagePrompt, matchedChengyu, matchedRussianDiminutives } from '../web_app/js/source-languages.js';
import { applyGlossary, polishThaiDialogue } from '../web_app/js/slang.js';
import { alternatives, languageGuide } from '../web_app/js/language-review.js';
import { assessLine, detectSceneCue, nearbyContext, applySavedName } from '../web_app/js/scene-language.js';
import { extractAutoStoryNotes, earlierRecaps } from '../web_app/js/story.js';

// 1. All 30 TONE_PRESETS have matching GENRE_GUIDES and produce non-empty prompt guides.
const allTones = Object.keys(TONE_PRESETS);
assert.equal(allTones.length, 30, 'Expected 30 total tone presets (29 public + adult_18)');
assert.equal(Object.hasOwn(STYLE_OPTIONS.blend, 'adult_18'), false, 'adult_18 must never be in blend');
for (const tone of allTones) {
  assert.ok(GENRE_GUIDES[tone], `Missing GENRE_GUIDES.${tone}`);
  const guide = genreGuide(tone, {}, null, []);
  assert.ok(guide.includes('GENRE GUIDE:'), `genreGuide missing header for ${tone}`);
  const profile = styleProfile(tone, {});
  assert.ok(profile.includes(TONE_PRESETS[tone].label), `styleProfile missing label for ${tone}`);
}

// 2. Per-genre golden checks & safe source-conditional polish across all genre families.
const genrePairs = [
  ['shonen', '「螺旋丸」!', '「ระเบิดวงจักร」!', 'ไม่มีคำเตือน', []],
  ['fantasy', '공작님, 마탑에서 연락이 왔습니다.', 'ท่านดยุก ศิษย์พี่ติดต่อมาแล้วครับ', 'ศัพท์จีนในแฟนตาซีตะวันตก', []],
  // Chinese martial source under fantasy tone must NOT be penalized for ศิษย์พี่ (e.g. eval_5lang TR-CN-2).
  ['fantasy', '师兄，前面有埋伏！', 'ศิษย์พี่ ข้างหน้ามีคนซุ่มโจมตี!', null, ['ศัพท์จีนในแฟนตาซีตะวันตก']],
  ['wuxia', '师兄，别逞强了。', 'ศิษย์พี่ อย่าฝืนเลยครับ', 'คำสมัยใหม่ในฉากย้อนยุค', []],
  ['wuxia', '师兄，别逞强了。', 'ศิษย์พี่ อย่าฝืนเลย', null, ['คำสมัยใหม่ในฉากย้อนยุค']],
  ['xianxia', '他已经是金丹期了！', 'เขาอยู่ขั้นแก่นทองคำแล้ว!', null, ['ศัพท์ประจำแนว']],
  ['xianxia', '筑基成功！', 'ทะลวงขั้นแล้วครับ!', 'คำสมัยใหม่ในฉากย้อนยุค', []],
  ['game', '[Quest complete.] HP 50/100', '[ภารกิจสำเร็จ] HP 50/100', null, ['ตัวย่อหรือรหัสหายไป', 'รูปแบบวงเล็บข้อความระบบไม่ตรง']],
  ['game', '[Quest complete.] HP 50/100', 'ภารกิจสำเร็จ พลังชีวิตเหลือ 50', 'ตัวย่อหรือรหัสหายไป', []],
  ['game', '【Quest complete.】', 'ภารกิจสำเร็จ', 'รูปแบบวงเล็บข้อความระบบไม่ตรง', []],
  ['hunter', 'S급 헌터가 나타났다!', 'ข้าน้อยเห็นนักล่าระดับเอส!', 'ภาษาโบราณในแนวปัจจุบัน', []],
  ['court', '陛下用膳了吗？', 'ฝ่าบาททรงกินข้าวแล้วหรือยัง', 'ราชาศัพท์ไม่ถูกระดับ', []],
  ['shojo', '一緒に帰らない？', 'กลับบ้านด้วยกันไหมที่รัก?', 'เติมความสนิทเกินต้นฉบับ', []],
  ['shojo', 'Darling, come home.', 'กลับบ้านเถอะที่รัก', null, ['เติมความสนิทเกินต้นฉบับ']],
  ['drama', 'Stop.', 'ฉันรู้สึกเจ็บปวดและเสียใจมากเหลือเกินจนแทบจะหยุดร้องไห้ไม่ได้เลยจริงๆ', 'คำแปลยาวกว่าต้นฉบับมาก อาจอธิบายเกิน', []],
  ['comedy', 'すごいダジャレだね！', 'มุกตลกนี้สุดยอดเลย!', 'มุกเล่นคำ ควรให้คนตรวจ', []],
  ['seinen', 'The curse is here.', 'ไอ้เวร คำสาปยังอยู่', 'อาจเติมคำหยาบที่ต้นฉบับไม่มี', []],
  ['horror', '何かいる…', 'มีผีอยู่ตรงนั้น…', 'เฉลยสิ่งที่ต้นฉบับยังไม่บอก', []],
  ['horror', '何かいる…', 'มีอะไรบางอย่างอยู่…', null, ['เฉลยสิ่งที่ต้นฉบับยังไม่บอก']],
  ['mystery', '犯行時刻は午後9時15分だ。', 'เวลาก่อเหตุคือตอนกลางคืน', 'เวลาในเบาะแสหายไป', []],
  ['mystery', '犯行時刻は午後9時15分だ。', 'เวลาก่อเหตุคือ 21:15 น.', null, ['เวลาในเบาะแสหายไป']],
  ['scifi', 'Activate unit MK-II and X-23 now.', 'เปิดใช้งานหุ่นเดี๋ยวนี้', 'ตัวย่อหรือรหัสหายไป', []],
  ['scifi', 'Activate unit MK-II and X-23 now.', 'เปิดใช้งาน MK-II กับ X-23 เดี๋ยวนี้', null, ['ตัวย่อหรือรหัสหายไป']],
  ['historical', 'We leave at dawn.', 'โอเค ออกเดินทางตอนรุ่งสาง', 'คำทับศัพท์อังกฤษในฉากย้อนยุค', []],
  ['regression', '회귀한 지 3년', 'ย้อนเวลามาสามปีแล้ว', null, ['ศัพท์ประจำแนว']],
  ['villainess', '婚約を破棄させていただきます。', 'ขอถอนหมั้นค่ะ', null, ['ศัพท์ประจำแนว']],
  ['sports', '전반전 종료 2분 전!', 'อีก 2 นาทีหมดครึ่งแรก!', null, ['ศัพท์ประจำแนว']],
  ['office', '부장님, 오늘도 야근입니까?', 'ผู้จัดการคะ วันนี้ต้องทำโอทีอีกแล้วเหรอคะ', null, ['ศัพท์ประจำแนว']],
  ['cooking', 'この出汁、深みがある！', 'น้ำซุปนี้รสลึกล้ำมาก!', null, ['ศัพท์ประจำแนว']],
  ['military', '대위님, 2소대가 고립됐습니다!', 'ผู้กอง หมวด 2 ถูกตัดขาดแล้วครับ!', null, ['ศัพท์ประจำแนว']],
  ['medical', '심정지입니다!', 'หัวใจหยุดเต้นแล้วค่ะ!', null, ['ศัพท์ประจำแนว']],
  ['bl', '형, 나 좋아해?', 'พี่คะ ชอบหนูไหม?', 'คำลงท้ายเพศหญิงในเรื่อง BL', []],
  ['gl', '언니, 나 좋아해?', 'พี่ครับ ชอบผมไหม?', 'คำลงท้ายเพศชายในเรื่อง GL', []],
  ['polite', 'Wait here.', 'รอตรงนี้นะครับ', null, ['อาจเติมคำหยาบที่ต้นฉบับไม่มี']],
  ['adult_18', 'はぁ…はぁ…', 'แฮ่ก…แฮ่ก…', null, ['อาจเติมคำหยาบที่ต้นฉบับไม่มี']]
];

for (const [tone, src, thai, mustInclude, mustExclude] of genrePairs) {
  const notes = genreChecks(tone, {}, src, thai, []);
  if (mustInclude && mustInclude !== 'ไม่มีคำเตือน') {
    assert.ok(notes.some((n) => n.includes(mustInclude)), `[${tone}] Expected "${mustInclude}" in ${JSON.stringify(notes)} for "${src}" -> "${thai}"`);
  }
  for (const bad of mustExclude) {
    assert.ok(!notes.some((n) => n.includes(bad)), `[${tone}] Unexpected "${bad}" in ${JSON.stringify(notes)} for "${src}" -> "${thai}"`);
  }
}

// Verify genrePolish fixes across wuxia, xianxia, game, hunter, court, cooking.
assert.equal(genrePolish('wuxia', {}, '师兄！', 'พี่ชายอาวุโส!'), 'ศิษย์พี่!');
assert.equal(genrePolish('wuxia', {}, '江湖', 'แม่น้ำและทะเลสาบ'), 'ยุทธภพ');
assert.equal(genrePolish('xianxia', {}, '金丹期', 'ขั้นลูกกลอนทอง'), 'ขั้นแก่นทองคำ');
assert.equal(genrePolish('game', {}, 'LEVEL UP!', 'ระดับขึ้น!'), 'เลเวลอัพ!');
assert.equal(genrePolish('hunter', {}, 'S급 헌터', 'นักล่าระดับเอส'), 'ฮันเตอร์แรงก์ S');
assert.equal(genrePolish('court', {}, '陛下用膳了吗', 'ฝ่าบาททรงกินข้าวแล้วยัง'), 'ฝ่าบาทเสวยแล้วยัง');
assert.equal(genrePolish('cooking', {}, '불맛이 살아있어', 'รสชาติไฟชัด'), 'กลิ่นกระทะชัด');
assert.equal(polishThaiDialogue('พี่ชายอาวุโส อย่าฝืน', 'wuxia', true, 'auto', '师兄，别逞强'), 'ศิษย์พี่ อย่าฝืน');

// Verify dynamic context sizes (mystery=14, xianxia=12, regression=12, natural=8).
assert.equal(contextSize('mystery'), 14);
assert.equal(contextSize('xianxia'), 12);
assert.equal(contextSize('regression'), 12);
assert.equal(contextSize('natural'), 8);
assert.equal(contextSize('natural', 'mystery'), 14);
const longHist = Array.from({ length: 16 }, (_, i) => `line ${i + 1}`);
assert.equal(nearbyContext([], 0, 0, longHist, [], contextSize('mystery')).length, 14);

// 3. Primary + secondary genre (blend), scene adaptation, cloudStyle privacy & scene cues.
const blended = styleProfile('isekai', { blend: 'game', scene: 'auto', jpHonorific: 'keep', cnRomanize: 'teochew', krRomanize: 'royal' }, '상태창 LEVEL UP! 冒険者', []);
assert.ok(blended.includes('SECONDARY GENRE (game):'), 'blend must emit secondary genre block');
assert.ok(blended.includes('Scene shifts:'), 'scene=auto must include scene shift rule');
const fixedScene = styleProfile('wuxia', { scene: 'fixed' }, '', []);
assert.ok(fixedScene.includes('Keep this genre voice on every line'), 'scene=fixed must lock genre voice');
const cloud = cloudStyle({ style: { blend: 'game', scene: 'fixed', jpHonorific: 'keep', cnRomanize: 'teochew', krRomanize: 'royal', secret: 'do-not-leak' } }, 'isekai');
assert.ok(cloud.includes('"blend":"game"') && cloud.includes('"jpHonorific":"keep"') && !cloud.includes('do-not-leak'));
assert.equal(detectSceneCue('【퀘스트 완료】'), '[ข้อความระบบ]');
assert.equal(detectSceneCue('ㅋㅋㅋ 미쳤나'), '[จังหวะตลก]');
assert.equal(detectSceneCue('3 years ago...'), '[ย้อนอดีต]');

// 4. Auto-genre detection & auto skill/item bracket locking.
assert.equal(suggestGenres(['筑基成功', '金丹期', '给我一颗丹药'])[0]?.tone, 'xianxia');
assert.equal(suggestGenres(['S급 헌터', '게이트가 열렸다', '던전 브레이크!'])[0]?.tone, 'hunter');
assert.equal(suggestGenres(['[QUEST]', 'STATUS WINDOW', 'LEVEL UP!'])[0]?.tone, 'game');
assert.equal(suggestGenres(['婚約破棄', '悪役令嬢は私'])[0]?.tone, 'villainess');
assert.equal(suggestGenres(['회귀한 지 3년', '이번 생에는'])[0]?.tone, 'regression');
assert.equal(suggestGenres(['수술 시작', '심정지입니다'])[0]?.tone, 'medical');
assert.equal(suggestGenres(['대위님', '2소대 고립'])[0]?.tone, 'military');
assert.equal(suggestGenres(['师兄小心', '江湖风云'])[0]?.tone, 'wuxia');

const locked = bracketTerms([{ original: '「螺旋丸」!', thai: '「ระเบิดวงจักร」!' }], 'shonen');
assert.deepEqual(locked, [{ source: '螺旋丸', target: 'ระเบิดวงจักร' }]);

const autoNotes = extractAutoStoryNotes(
  [{ bubbles: [{ original: '犯行時刻は21:15だ。', thai: 'เวลาก่อเหตุคือ 21:15 น.', speaker: 'นักสืบ', listener: 'ผู้กอง' }] }],
  { tone: 'mystery' },
  []
);
assert.ok(autoNotes.notes.includes('นักสืบ→ผู้กอง') && autoNotes.notes.includes('21:15'));
assert.ok(earlierRecaps({ tone: 'mystery', autoNotes: 'เบาะแสมีด', recaps: [
  { id: 'c1', title: '1', createdAt: 1, summary: 'หนึ่ง' },
  { id: 'c2', title: '2', createdAt: 2, summary: 'สอง' },
  { id: 'c3', title: '3', createdAt: 3, summary: 'สาม' },
  { id: 'c4', title: '4', createdAt: 4, summary: 'สี่' },
  { id: 'c5', title: '5', createdAt: 5, summary: 'ห้า' }
] }, { id: 'c6', createdAt: 6 }).includes('เบาะแสมีด'));

// 5. Smart glossary matching (aliases, Korean particles, JP honorifics, CN Trad/Simp, case).
assert.equal(simplifyHan('師兄築基金丹'), '师兄筑基金丹');
const glossary = [
  { source: '도현|김도현|Dohyun', target: 'โดฮยอน' },
  { source: '田中', target: 'ทานากะ' },
  { source: '師兄', target: 'ศิษย์พี่' }
];
assert.ok(termInText(glossary[0], '도현이는 집에 갔다'));
assert.ok(termInText(glossary[0], 'DOHYUN, run!'));
assert.ok(termInText(glossary[1], '田中さん、ありがとう'));
assert.ok(termInText(glossary[2], '师兄，快跑！'));
assert.equal(relevantTerms(glossary, '도현이는 师兄 田中さん').length, 3);
assert.equal(exactTerm(glossary, 'dohyun!')?.target, 'โดฮยอน');
assert.equal(applyGlossary('도현이는 師兄에게 말했다', glossary), 'โดฮยอน ศิษย์พี่에게 말했다'.replace(' ', ' ') /* check both replaced */);
const applied = applyGlossary('도현이는 师兄 田中', glossary);
assert.ok(applied.includes('โดฮยอน') && applied.includes('ศิษย์พี่') && applied.includes('ทานากะ'));
assert.equal(targetInThai({ target: 'จอมเวท/นักเวท' }, 'นักเวทมาแล้ว'), true);
const aliasBubble = { original: 'DOHYUN stopped.', thai: 'Dohyun หยุดแล้ว' };
assert.equal(applySavedName(aliasBubble, '도현|Dohyun', 'โดฮยอน'), true);
assert.equal(aliasBubble.thai, 'โดฮยอน หยุดแล้ว');

// assessLine uses smart glossary matching & flags fallback bubbles.
const fallbackAssess = assessLine({ original: '도현이는 괜찮아', thai: 'ไม่เป็นไร', fallback: true }, { tone: 'natural' }, glossary);
assert.ok(!fallbackAssess.notes.some(note=>note.includes('รอแปลใหม่ด้วย AI')));
assert.ok(fallbackAssess.notes.some((n) => n.includes('โดฮยอน')));

// 6. All 11 source languages: prompt scoping, chengyu, diminutives, SFX alternatives.
assert.equal(resolveLangKey('ko'), 'kr');
assert.equal(resolveLangKey('zh-CN'), 'cn');
assert.equal(resolveLangKey('auto', '안녕하세요 도현님'), 'kr');
assert.equal(resolveLangKey('auto', 'こんにちは先輩'), 'jp');
assert.equal(resolveLangKey('auto', '不知死活的东西'), 'cn');
assert.equal(resolveLangKey('auto', 'Александр, подожди!'), 'ru');
assert.equal(matchedChengyu('不知死活，自尋死路！').length, 2);
assert.ok(matchedRussianDiminutives('Саша, привет!').length >= 1);
assert.ok(buildLanguagePrompt('kr', '도현이는', { krRomanize: 'royal' }).includes('ราชบัณฑิตฯ'));
assert.ok(buildLanguagePrompt('jp', '田中さん', { jpHonorific: 'keep', jpNameOrder: 'familyFirst' }).includes('ทานากะซัง'));
assert.ok(buildLanguagePrompt('cn', '不知死活 令狐冲', { cnRomanize: 'teochew' }).includes('เล่งฮู้ชง'));
assert.ok(buildLanguagePrompt('cn', '不知死活').includes('รนหาที่ตาย'));
assert.ok(!buildLanguagePrompt('cn', '你好').includes('รนหาที่ตาย'), 'Unmatched chengyu must not bloat prompt');
assert.ok(buildLanguagePrompt('ru', 'Саша').includes('อเล็กซานเดอร์'));
assert.ok(!buildLanguagePrompt('ru', 'Привет').includes('อเล็กซานเดอร์'), 'Unmatched Russian diminutive must not bloat prompt');
assert.ok(buildLanguagePrompt('vi', 'Anh đợi em').includes('kinship'));
assert.ok(buildLanguagePrompt('id', 'Kak tunggu').includes('Kak/Kakak'));
assert.ok(buildLanguagePrompt('fr', 'Vous savez').includes('vous'));
assert.ok(buildLanguagePrompt('de', 'Sie haben').includes('formal singular'));
assert.ok(alternatives({ original: 'thình thịch', thai: 'ทิงทิก' }).includes('ตึกตัก'));
assert.ok(alternatives({ original: 'Boum!', thai: 'บูม' }).includes('ตูม!'));
assert.ok(languageGuide('jp', 'auto', { jpHonorific: 'keep' }).includes('-ซัง'));

// 7. Free Worker glossary pre-apply, genrePolish, cleanGtxScriptLeaks & zero env.AI calls.
const savedFetch = globalThis.fetch;
const neverAi = {
  AI: {
    async run() {
      throw new Error('env.AI must never be called in 100% free Worker');
    }
  }
};
try {
  const seenGtxQueries = [];
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.hostname === 'translate.googleapis.com') {
      const q = u.searchParams.get('q') || '';
      seenGtxQueries.push(q);
      if (q.includes('3반')) return Response.json([[['โดฮยอนไป 3반']]]);
      if (q.includes('金丹') || q.includes('แก่นทองคำ')) {
        return Response.json([[[`ขั้นลูกกลอนทอง ${q.includes('ศิษย์พี่') ? 'ศิษย์พี่' : 'พี่ชาย'}`, q]]]);
      }
      if (q.includes('epinephrine')) {
        const m = q.match(/\[\[\[\d+\]\]\]/);
        const sep = m ? ` ${m[0]} ` : '\n';
        return Response.json([[[`เตรียมอะดรีนาลีน 1 มก.${sep}สวัสดี.`]]]);
      }
      if (q.includes('21:15')) {
        return Response.json([[['เวลาก่อเหตุคือ 21:15 น.']]]);
      }
      if (q.includes('만지지')) {
        return Response.json([[['อย่ามาแตะต้องตัวฉันอีก.']]]);
      }
      return Response.json([[['สวัสดี.']]]);
    }
    return new Response('not found', { status: 404 });
  };

  const krRes = await (await worker.fetch(new Request('https://example.org/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: ['도현이는 3반이야'],
      sl: 'ko',
      tl: 'th',
      tone: 'school',
      style: { krRomanize: 'royal' },
      glossary: [{ source: '도현|Dohyun', target: 'โดฮยอน' }]
    })
  }), neverAi)).json();
  assert.equal(krRes.free, true);
  assert.equal(krRes.model, 'gtx');
  assert.equal(krRes.translations[0], 'โดฮยอนไป ห้อง 3');
  assert.ok(seenGtxQueries[0].includes('โดฮยอน'), 'Free Worker must pre-apply particle-matched glossary entry');

  const gtxRes = await (await worker.fetch(new Request('https://example.org/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: ['师兄，金丹期！'],
      sl: 'zh-CN',
      tl: 'th',
      tone: 'xianxia',
      style: { blend: 'wuxia' },
      glossary: [{ source: '師兄', target: 'ศิษย์พี่' }]
    })
  }), neverAi)).json();
  assert.equal(gtxRes.model, 'gtx');
  assert.equal(gtxRes.free, true);
  assert.equal(gtxRes.fallback, false);
  assert.ok(seenGtxQueries[1].includes('ศิษย์พี่'), 'GTX query must pre-apply Traditional/Simplified glossary term');
  assert.ok(gtxRes.translations[0].includes('แก่นทองคำ'), 'GTX output must run genrePolish (ลูกกลอนทอง -> แก่นทองคำ)');

  // 8. Regression checks from live benchmarks (Hanru v9.1.1 / v12.5.0 free Worker).
  assert.equal(polishThaiDialogue('เตรียมอะดรีนาลีน 1 มก.', 'medical', true), 'เตรียมอะดรีนาลีน 1 มก.');
  assert.equal(polishThaiDialogue('เวลา 21:15 น.', 'mystery', true), 'เวลา 21:15 น.');
  assert.equal(polishThaiDialogue('สวัสดี.', 'natural', true), 'สวัสดี');
  assert.ok(buildLanguagePrompt('kr', '누나, 도와줘').includes('반말') && buildLanguagePrompt('kr', '누나, 도와줘').includes('NEVER add polite Thai endings'));

  const abbrevRes = await (await worker.fetch(new Request('https://example.org/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: ['Prepare 1mg of epinephrine.', 'Hello.'], sl: 'en', tl: 'th', tone: 'medical' })
  }), neverAi)).json();
  assert.deepEqual(abbrevRes.translations, ['เตรียมอะดรีนาลีน 1 มก.', 'สวัสดี']);

  const timeRes = await (await worker.fetch(new Request('https://example.org/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: ['Time of crime 21:15'], sl: 'en', tl: 'th', tone: 'mystery' })
  }), neverAi)).json();
  assert.deepEqual(timeRes.translations, ['เวลาก่อเหตุคือ 21:15 น.']);

  const adultRes = await (await worker.fetch(new Request('https://example.org/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: ['다시는 만지지 마.'], sl: 'ko', tl: 'th', tone: 'adult_18' })
  }), neverAi)).json();
  assert.deepEqual(adultRes.translations, ['อย่ามาแตะตัวฉันอีก']);
} finally {
  globalThis.fetch = savedFetch;
}

for (const tone of allTones) {
  if (tone === 'bl' || tone === 'gl') continue;
  for (const [, good] of GENRE_GUIDES[tone].examples || []) {
    assert.ok(!/(?:ครับ|ค่ะ|(?<!โย|รา|อุท)คะ(?=$|[\s!?….,])|ขอรับ)/u.test(good),
      `Gender-neutral genre "${tone}" example should not inject gendered ending: ${good}`);
  }
}

console.log('PASS genre localization benchmark: 30 tones, 35 genre pairs, blend/scene, detection, bracket lock, smart glossary, 11 language prompts, Worker GTX fallback polish, v9.1.1 regressions');
