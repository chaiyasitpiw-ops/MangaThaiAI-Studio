import './test_language_review.mjs';
import './test_gender_and_watermark.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  uniqueChapterImageUrls,
  mapLimited,
  splitTranslationBatches,
  retryableTranslationError,
  isValidTranslatedBubble,
  isCompleteImageTranslation,
  isCorruptedLegacyFallbackBubble,
  createCloudPagePlan,
  getChapterTranslationStatus,
  getSeriesTranslationSummary,
  buildLibraryArchiveSnapshot,
  filterArchiveItems,
  summarizeChapterPages,
  formatMissingPagesTh
} from '../web_app/js/translation-reliability.js';
import { isEmptyOcrText, inferLangFromUrl, cleanAndValidateOcrText, extractTesseractRegionHit, translatePageOffline } from '../web_app/js/translator-offline.js';
import { mergeOcrReview, recoverMissingRegions } from '../web_app/js/chapter-queue.js';
import { normalizePageGroups, filterOcrLines, groupOcrLinesIntoBubbles, resolveBubbleCollisions, extractWatermarkRegions, mergeSplitDetBoxes, findCleanGutterCut } from '../web_app/js/ocr-paddle.js';
import { splitLongToken, wrapTextLinesWithInfo, balanceWrappedLines, drawBubbleOnCanvas } from '../web_app/js/canvas-renderer.js';
import { TONE_PRESETS, koreanEffect, normalizeKoreanOcrText, polishThaiDialogue } from '../web_app/js/slang.js';
import { classifyOmniboxInput, parseSearchEngineNavUrl } from '../web_app/js/browser-tabs.js';
import {
  getImageFetchCandidates,
  markImageHostRouteFailed,
  markImageHostRouteSuccess,
  resetImageHostRoutes
} from '../web_app/js/url-fetcher.js';
import worker from '../cloudflare_worker/worker.js';

{
  const [caption] = normalizePageGroups([
    { x0: 50, x1: 150, y0: 19960, y1: 19990, text: 'Wait!' },
    { x0: 50, x1: 150, y0: 200, y1: 201, text: 'noise' }
  ], 1000, 20000);
  assert.equal(caption.ymin, 998);
  assert.equal(caption.ymax, 999.5);

  const original = { ...caption, id: 'first', thai: 'รอ', confidence: 0.61 };
  const extra = { ...original, ymin: 450, ymax: 500, original: 'Go!', thai: 'ไปเลย', confidence: 0.92 };
  const primary = { bubbles: [original], resumeVersion: 'primary', watermarks: [{...extra, ymin: 60, ymax: 70}] };
  mergeOcrReview(primary, {
    bubbles: [
      {...original, confidence: 0.91, thai: 'รอก่อน'},
      extra, {...extra, ymin: 470}, {...extra, ymin: 60, ymax: 70},
      {...extra, ymin: 120, ymax: 140, confidence: 0.55}
    ],
    draft: {missing: [{...extra, ymin: 650, ymax: 680, original: 'Stop!', thai: ''}]}
  });
  assert.deepEqual(primary.bubbles.map(b => b.thai), ['ไปเลย', 'รอก่อน']);
  assert.equal(primary.draft.missing.length, 1);
  assert.equal(primary.draft.version, 'primary');
  assert.equal(new Set([...primary.bubbles, ...primary.draft.missing].map(b => b.id)).size, 3);
  assert.equal(isCompleteImageTranslation(primary), false);
  const retry = structuredClone(primary);
  const lost = retry.draft.missing[0];
  recoverMissingRegions(retry,{bubbles:[{...lost,thai:'หยุด',confidence:.3},extra]});
  assert.equal(retry.draft.missing.length,1);
  recoverMissingRegions(retry,{bubbles:[{...lost,thai:'หยุด',confidence:.94}]});
  assert.equal(retry.draft,null);
  assert.deepEqual(retry.bubbles.map(b=>b.thai),['ไปเลย','หยุด','รอก่อน']);
  const blankReply = {pages: [0,1,2].map(index => ({index, ok:true, verifiedBlank:true, bubbles:[]}))};
  const blankPlan = createCloudPagePlan([{}, {bubbles:[extra]}, {translationDraft:{missing:[extra]}}], blankReply);
  assert.deepEqual(blankPlan.map(p=>p.bubbles), [[],null,null]);
  assert.equal(isCompleteImageTranslation({bubbles: []}), false);
  assert.equal(isCompleteImageTranslation({bubbles: [], verifiedBlank:true}), true);
  assert.equal(isCompleteImageTranslation({bubbles: [], verifiedBlank:true, missing:[extra]}), false);
  assert.equal(isCompleteImageTranslation({bubbles: [], verifiedBlank:true, draft:{missing:[extra]}}), false);
  assert.equal(isCompleteImageTranslation({bubbles: [extra, {...extra, thai:'Go!'}]}), false);
  assert.equal(isCompleteImageTranslation({bubbles: primary.bubbles}), true);
}

for (const empty of ['EMPTY', '*no text*', '**Empty**', '"No visible text in the image."', '```text\nEMPTY\n```']) {
  assert.equal(isEmptyOcrText(empty), true, empty);
}
for (const dialogue of ['I have no text messages', 'None of us knows', 'Empty your pockets']) {
  assert.equal(isEmptyOcrText(dialogue), false, dialogue);
}

const base = 'https://cdn.example.org/chap/343/';
assert.deepEqual(uniqueChapterImageUrls([
  base + 'a.webp?v=5', base + 'b.webp?v=5', base + 'a.webp?v=5&quot;],&quot;width&quot;:[0,1532]',
  base + 'a.webp?v=6', base + 'b.webp?v=5#page', 'javascript:alert(1)', 'https://user:pw@example.org/x.png'
]), [base + 'a.webp?v=5', base + 'b.webp?v=5', base + 'a.webp?v=6']);
assert.equal(splitTranslationBatches(Array(19).fill('dialogue')).length, 4);
let running = 0;
let peak = 0;
const mapped = await mapLimited([30, 2, 4, 3, 2], 3, async (n, i) => {
  peak = Math.max(peak, ++running);
  await new Promise(resolve => setTimeout(resolve, n));
  running--;
  return i;
});
assert.deepEqual(mapped, [0, 1, 2, 3, 4]);
assert.equal(peak, 3);
assert.equal(running, 0);
await assert.rejects(mapLimited([1, 2, 3], 2, n => { if (n === 2) throw new Error('fixture error'); }));
{
  let aiCalls = 0;
  const response = await worker.fetch(new Request('https://example.org/ocr', {
    method: 'POST', body: JSON.stringify({ image: 'AA==', translate: true })
  }), { AI: { run: async () => { aiCalls++; throw new Error('env.AI must never be called'); } } });
  assert.equal(response.status, 410);
  const body = await response.json();
  assert.equal(body.error, 'cloud_ocr_removed');
  assert.equal(aiCalls, 0);
}

// 1. Worker GET /extract on newxtoon5-like HTML fixture
const origFetch = globalThis.fetch;
try {
  globalThis.fetch = async (url) => {
    assert.match(String(url), /newxtoon5\.com\/comics\/17973\/chapters\/1061258/);
    return new Response(`<!doctype html><html><head>
      <title>제1화 · 인간실격 — 뉴엑스툰</title>
      <meta property="og:image" content="https://user281.quicksharefiles.top/comics/covers/c.webp">
    </head><body>
      <img src="https://whos.amung.us/p2/widget/wvxxn3.png">
      <div class="reader-page-frame" data-reader-page><img data-src="https://user281.quicksharefiles.top/pages/001.webp"></div>
      <div class="reader-page-frame" data-reader-page><img src="https://user281.quicksharefiles.top/pages/002.webp"></div>
      <a href="/comics/17973/chapters/1061259">다음화</a>
    </body></html>`, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  };
  const extractRes = await worker.fetch(
    new Request('https://example.org/extract?url=https%3A%2F%2Fnewxtoon5.com%2Fcomics%2F17973%2Fchapters%2F1061258'),
    {}
  );
  const extractBody = await extractRes.json();
  assert.equal(extractBody.status, 'ok');
  assert.equal(extractBody.count, 2);
  assert.equal(extractBody.images.some(u => u.includes('whos.amung.us')), false);
  assert.deepEqual(extractBody.images, [
    'https://user281.quicksharefiles.top/pages/001.webp',
    'https://user281.quicksharefiles.top/pages/002.webp'
  ]);
  assert.equal(extractBody.seriesTitle, '인간실격');
  assert.equal(extractBody.coverUrl, 'https://user281.quicksharefiles.top/comics/covers/c.webp');
  assert.equal(extractBody.nextChapterUrl, 'https://newxtoon5.com/comics/17973/chapters/1061259');
} finally {
  globalThis.fetch = origFetch;
}

// 2. Free Worker POST /translate: zero env.AI calls, 11 source langs, multi-provider failover & watermark suppression
{
  const prevFetch = globalThis.fetch;
  const realNow = Date.now;
  const neverAi = {
    AI: {
      run: async () => { throw new Error('env.AI must never be called in free Worker'); }
    }
  };
  try {
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.hostname === 'translate.googleapis.com') {
        const q = u.searchParams.get('q') || '';
        const marker = q.match(/\[\[\[\d+\]\]\]/)?.[0];
        if (marker) {
          return Response.json([[[`หวัดดี\n${marker}\nขอบคุณ`]]]);
        }
        return Response.json([[['ผมกลับมาแล้ว']]]);
      }
      throw new Error('Unexpected fetch: ' + url);
    };

    const gtxBatchRes = await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      body: JSON.stringify({ items: ['안녕', '고마워'], sl: 'ko', tl: 'th' })
    }), neverAi);
    assert.deepEqual(await gtxBatchRes.json(), {
      translations: ['หวัดดี', 'ขอบคุณ'],
      model: 'gtx',
      free: true,
      fallback: false
    });

    for (const [sl, source] of Object.entries({ ja: 'ただいま', ko: '다녀왔어', en: 'I am back', es: 'Ya volví', pt: 'Voltei', id: 'Aku kembali', fr: 'Je suis de retour', de: 'Ich bin zurück', vi: 'Tôi về rồi', ru: 'Я вернулся', 'zh-CN': '我回来了' })) {
      const response = await worker.fetch(new Request('https://example.org/translate', {
        method: 'POST',
        body: JSON.stringify({ sl, tl: 'th', items: [source], memory: 'จินอูเรียกแม่ว่าแม่', prevContext: ['กลับมานะ'] })
      }), neverAi);
      const data = await response.json();
      assert.equal(data.free, true, `Expected free:true for ${sl}`);
      assert.deepEqual(data.translations, ['ผมกลับมาแล้ว']);
    }

    // Multi-provider free failover: gtx 429 -> edge (native JSON batch + Sara Am normalization) -> client5/yandex/mymemory
    let fakeNow = realNow() - 120000;
    Date.now = () => fakeNow;
    const providerHits = [];
    let edgeShould429 = false;
    let client5Should429 = false;
    let yandexShould429 = false;
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      if (u.hostname === 'translate.googleapis.com') {
        providerHits.push('gtx');
        return new Response('rate limited', { status: 429 });
      }
      if (u.hostname === 'edge.microsoft.com') {
        providerHits.push('edge');
        if (edgeShould429) return new Response('rate limited', { status: 429 });
        const arr = JSON.parse(String(init?.body || '[]'));
        assert.deepEqual(arr, ['Hello', 'Curse']);
        return Response.json([
          { translations: [{ text: 'สวัสดี', to: 'th' }] },
          { translations: [{ text: 'ค\u0E4D\u0E32สาป', to: 'th' }] }
        ]);
      }
      if (u.hostname === 'clients5.google.com') {
        providerHits.push('google-client5');
        if (client5Should429) return new Response('rate limited', { status: 429 });
        const q = u.searchParams.get('q') || '';
        const marker = q.match(/\[\[\[\d+\]\]\]/)?.[0];
        return Response.json(marker ? [`สวัสดี\n${marker}\nขอบคุณนะ`] : ['สวัสดี']);
      }
      if (u.hostname === 'browser.translate.yandex.net') {
        providerHits.push('yandex');
        if (yandexShould429) return new Response('rate limited', { status: 429 });
        const params = new URLSearchParams(String(init?.body || ''));
        const texts = params.getAll('text');
        return Response.json({ code: 200, text: texts.map(() => 'แปลจากยานเดกซ์') });
      }
      if (u.hostname === 'api.mymemory.translated.net') {
        providerHits.push('mymemory');
        return Response.json({ responseStatus: 200, responseData: { translatedText: 'สวัสดีจากมายเมมโมรี' } });
      }
      throw new Error('Unexpected fetch: ' + url);
    };

    const edgeRes = await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      body: JSON.stringify({ items: ['Hello', 'Curse'], sl: 'en', tl: 'th' })
    }), neverAi);
    assert.equal(edgeRes.status, 200);
    assert.deepEqual(await edgeRes.json(), {
      translations: ['สวัสดี', 'คำสาป'],
      model: 'edge',
      free: true,
      fallback: false
    });
    assert.deepEqual(providerHits, ['gtx', 'edge']);

    providerHits.length = 0;
    fakeNow += 25000; // let cooldowns expire so full 5-provider cascade runs
    edgeShould429 = true;
    client5Should429 = true;
    yandexShould429 = true;
    const mmRes = await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      body: JSON.stringify({ items: ['Hello world'], sl: 'en', tl: 'th' })
    }), neverAi);
    assert.equal(mmRes.status, 200);
    assert.deepEqual(await mmRes.json(), {
      translations: ['สวัสดีจากมายเมมโมรี'],
      model: 'mymemory',
      free: true,
      fallback: false
    });
    assert.deepEqual(providerHits, ['gtx', 'edge', 'google-client5', 'yandex', 'mymemory']);

    // Watermark suppression ("") happens in free Worker without upstream calls for the watermark item
    fakeNow += 25000;
    Date.now = realNow;
    let wmUpstreamCalls = 0;
    globalThis.fetch = async (url) => {
      wmUpstreamCalls++;
      assert.ok(!decodeURIComponent(String(url)).includes('로끼'), 'Watermark must not be sent upstream');
      return Response.json([[['อะไรอีกเนี่ย?']]]);
    };
    const wmSuppressedRes = await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      body: JSON.stringify({ items: ['이게 또 뭔데...', '가장빠른 의문 미리보기 로끼'], sl: 'ko', tl: 'th' })
    }), neverAi);
    assert.equal(wmSuppressedRes.status, 200);
    const wmSuppressedBody = await wmSuppressedRes.json();
    assert.equal(wmSuppressedBody.free, true);
    assert.deepEqual(wmSuppressedBody.translations, ['อะไรอีกเนี่ย?', '']);
    assert.equal(wmUpstreamCalls, 1);

    // Pure watermark batch requires ZERO upstream calls
    wmUpstreamCalls = 0;
    const onlyWmRes = await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      body: JSON.stringify({ items: ['가장빠른 의문 미리보기 로끼'], sl: 'ko', tl: 'th' })
    }), neverAi);
    assert.equal(onlyWmRes.status, 200);
    assert.deepEqual((await onlyWmRes.json()).translations, ['']);
    assert.equal(wmUpstreamCalls, 0);
  } finally {
    Date.now = realNow;
    globalThis.fetch = prevFetch;
  }
}

// 3. inferLangFromUrl Hangul titleHint & cleanAndValidateOcrText 1-char Hangul
assert.equal(inferLangFromUrl('https://newxtoon5.com/comics/17973/chapters/1061258', 'auto', '인간실격 1화'), 'kr');
for (const koChar of ['아', '아.', '응', '뭐?']) {
  assert.equal(cleanAndValidateOcrText(koChar), koChar, `should accept 1-char Hangul: ${koChar}`);
}

// Korean effects may be outlined, spaced out, or split into separate glyphs.
{
  const glyph = { x0:100, x1:180, y0:140, y1:230, text:'찰', conf:.92, inBubble:false, bgLum:8 };
  const other = { ...glyph, x0:213, x1:297, text:'칵' };
  const dialogue = { ...glyph, y0:245, y1:275, text:'왜?', inBubble:true };
  const lines = filterOcrLines([other, glyph, dialogue], 720, 1200, 'kr');
  const groups = groupOcrLinesIntoBubbles(lines, {imgW:720, imgH:1200});
  const [sound, speech] = normalizePageGroups(groups, 720, 1200);
  assert.equal(sound.role, 'sfx');
  assert.equal(sound.eraseLines.length, 2);
  const translateSound = glossary => translatePageOffline(null, {
    sourceLang: 'kr', glossary, decodedImage: {naturalWidth:720, naturalHeight:1200},
    resume: {ready:[], missing:[sound]}
  });
  assert.equal((await translateSound([])).bubbles[0].thai, 'แชะ');
  assert.equal((await translateSound([{source:'찰칵',target:'คลิก'}])).bubbles[0].thai, 'คลิก');
  assert.equal(speech.original, '왜?');
  assert.equal(koreanEffect('찰 칵!'), 'แชะ');
  assert.equal(koreanEffect('두근두근'), 'ตึกตัก ตึกตัก');
  assert.equal(koreanEffect('심장이 두근거려'), undefined);
  for (const text of ['찰 칵', '쿵', '와장창']) {
    assert.equal(filterOcrLines([{...glyph, text}], 720, 1200, 'ko')[0]?.koreanSfx, true);
  }
  for (const bad of [{...other, y0:300,y1:390}, {...other,x0:400,x1:485}, {...other,conf:.3}, {...other,inBubble:true}]) {
    assert.ok(!filterOcrLines([glyph,bad],720,1200,'kr').some(l => l.koreanSfx));
  }
  assert.ok(!filterOcrLines([{...glyph,text:'찰칵',inBubble:true}],720,1200,'kr')[0].koreanSfx);
  assert.equal(filterOcrLines([{...glyph,text:'찰칵'}],720,1200,'jp').length,0);
}

// 4. ocr-paddle pure helpers: filterOcrLines, groupOcrLinesIntoBubbles, resolveBubbleCollisions
{
  const filtered = filterOcrLines([
    { x0: 20, y0: 20, x1: 90, y1: 42, text: 'TOON', conf: 0.99, inBubble: false },
    { x0: 22, y0: 46, x1: 92, y1: 66, text: '뉴엑스분', conf: 0.96, inBubble: false },
    { x0: 120, y0: 120, x1: 185, y1: 145, text: 'ATOON', conf: 0.95, inBubble: false },
    { x0: 120, y0: 160, x1: 185, y1: 185, text: 'ETOON', conf: 0.95, inBubble: false },
    { x0: 120, y0: 195, x1: 185, y1: 220, text: 'TRON', conf: 0.94, inBubble: false },
    { x0: 400, y0: 150, x1: 420, y1: 175, text: 'K', conf: 0.95, inBubble: true },
    { x0: 420, y0: 180, x1: 490, y1: 210, text: 'Nunez', conf: 0.95, inBubble: false },
    { x0: 420, y0: 220, x1: 470, y1: 245, text: 'THE', conf: 0.95, inBubble: false },
    { x0: 300, y0: 2, x1: 345, y1: 34, text: '아', conf: 0.80, inBubble: false }, // edge-clipped 1-char dialogue -> keep
    { x0: 100, y0: 200, x1: 180, y1: 310, text: '아', conf: 0.95, inBubble: false }, // tall floating 1-char SFX -> drop
    { x0: 100, y0: 360, x1: 140, y1: 390, text: '아', conf: 0.72, inBubble: false }, // low-conf floating 1-char SFX -> drop
    { x0: 200, y0: 400, x1: 245, y1: 440, text: '아', conf: 0.92, inBubble: true },  // enclosed 1-char bubble -> keep
    { x0: 200, y0: 500, x1: 340, y1: 530, text: '도현아', conf: 0.95, inBubble: true },
    { x0: 210, y0: 536, x1: 335, y1: 566, text: '일어났어?', conf: 0.94, inBubble: true },
    { x0: 80, y0: 1400, x1: 640, y1: 1450, text: '시간이 지날수록 오히려..', conf: 0.64, inBubble: false }, // borderless multi-char narration -> keep
    { x0: 100, y0: 1500, x1: 140, y1: 1530, text: '아', conf: 0.64, inBubble: false } // 1-char low-conf outside -> drop
  ], 720, 2500, 'kr');
  assert.deepEqual(filtered.map(l => l.text), ['아', '아', '도현아', '일어났어?', '시간이 지날수록 오히려..']);

  const grouped = groupOcrLinesIntoBubbles([
    { x0: 200, y0: 500, x1: 340, y1: 530, text: '도현아', conf: 0.95, bgLum: 255 },
    { x0: 210, y0: 536, x1: 335, y1: 566, text: '일어났어?', conf: 0.94, bgLum: 255 },
    { x0: 450, y0: 820, x1: 580, y1: 850, text: '응, 지금', conf: 0.95, bgLum: 255 }
  ], {
    imgW: 720,
    imgH: 2500,
    contours: [{ x0: 185, y0: 485, x1: 355, y1: 580, area: 16150, shape: 'ellipse', bgColor: '#ffffff', textColor: '#111111', isDark: false }]
  });
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].text, '도현아 일어났어?');
  assert.equal(grouped[1].text, '응, 지금');
  assert.equal(grouped[1].shape, 'seamless');

  const resolved = resolveBubbleCollisions([
    { id: 'b1', xmin: 100, ymin: 100, xmax: 300, ymax: 220 },
    { id: 'b2', xmin: 110, ymin: 195, xmax: 290, ymax: 320 }
  ]);
  assert.ok(resolved[0].ymax < resolved[1].ymin, `expected non-overlapping bubbles, got ${resolved[0].ymax} vs ${resolved[1].ymin}`);
}

// 5. slang.js: unbalanced quote cleanup & Hangul normalization fixes
assert.equal(normalizeKoreanOcrText("'도현이는 진짜 착한 것 같아."), '도현이는 진짜 착한 것 같아.');
assert.equal(normalizeKoreanOcrText('에이지원이 그런 애 아니에요.'), '에이... 지원이 그런 애 아니에요.');
assert.equal(polishThaiDialogue("'ฉันคิดว่าโดฮยอนใจดีจริงๆ", 'adult_18'), 'ฉันคิดว่าโดฮยอนใจดีจริงๆ');
assert.equal(polishThaiDialogue('“เธออยากมีเซ็กส์กับพี่สาวคนนั้นด้วยเหรอ?', 'adult_18'), 'เธออยากมีเซ็กส์กับพี่สาวคนนั้นด้วยเหรอ?');

// 6. Free Worker CJK script-leak rejection & /model host allowlist (zero env.AI calls)
{
  const prevFetch = globalThis.fetch;
  const neverAi = {
    AI: {
      run: async () => { throw new Error('env.AI must never be called in free Worker'); }
    }
  };
  const calledProviders = [];
  try {
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.hostname === 'translate.googleapis.com') {
        calledProviders.push('gtx');
        const q = u.searchParams.get('q') || '';
        if (q.includes('우산')) {
          return Response.json([[['เอา 우산ไว้เลย']]]);
        }
        const marker = q.match(/\[\[\[\d+\]\]\]/)?.[0];
        return Response.json([[[marker ? `ATOON\n${marker}\nแล้วฉันก็เคยคิดว่าตัวเองเป็นคนแบบนั้นจริงๆ` : 'ATOON']]]);
      }
      if (u.hostname === 'clients5.google.com') {
        calledProviders.push('google-client5');
        return Response.json(['เอาร่มไปด้วยนะ']);
      }
      throw new Error('Unexpected fetch: ' + url);
    };
    const leakRes = await (await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST', body: JSON.stringify({ items: ['우산 꼭 챙겨.'], sl: 'ko', tl: 'th' })
    }), neverAi)).json();
    assert.deepEqual(calledProviders, ['gtx', 'google-client5'], 'Expected CJK leak from gtx to fail over to google-client5');
    assert.deepEqual(leakRes.translations, ['เอาร่มไปด้วยนะ']);
    assert.equal(leakRes.free, true);
    assert.equal(leakRes.fallback, false);
    assert.equal(leakRes.model, 'google-client5');

    const forbiddenModel = await worker.fetch(new Request('https://example.org/model?url=' + encodeURIComponent('https://evil.example/model.onnx')), {});
    assert.equal(forbiddenModel.status, 403);

    // 6b. Non-word acronyms/logos kept alongside translated dialogue without calling env.AI + filterOcrLines logo removal
    calledProviders.length = 0;
    const atoonRes = await (await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      body: JSON.stringify({ items: ['ATOON', '그리고 나도, 내가 정말 그런 사람인 줄 알았다'], sl: 'ko', tl: 'th' })
    }), neverAi)).json();
    assert.deepEqual(calledProviders, ['gtx']);
    assert.equal(atoonRes.model, 'gtx');
    assert.equal(atoonRes.free, true);
    assert.deepEqual(atoonRes.translations, ['ATOON', 'แล้วฉันก็เคยคิดว่าตัวเองเป็นคนแบบนั้นจริงๆ']);

    const logoFiltered = filterOcrLines([
      { x0: 10, y0: 20, x1: 120, y1: 50, text: 'ATOON', conf: 0.99 },
      { x0: 10, y0: 60, x1: 120, y1: 90, text: 'ETOON', conf: 0.99 },
      { x0: 10, y0: 100, x1: 160, y1: 130, text: 'NEWXTOON5', conf: 0.99 },
      { x0: 200, y0: 400, x1: 380, y1: 440, text: '안녕?', conf: 0.96, inBubble: true }
    ], 720, 2500, 'kr');
    assert.deepEqual(logoFiltered.map((l) => l.text), ['안녕?']);
  } finally {
    globalThis.fetch = prevFetch;
  }
}

// 7. OCR_RETRYABLE check (Worker isolate AI quota cooldown runs at end of suite)
assert.equal(retryableTranslationError({ code: 'OCR_RETRYABLE' }), true);

// 8. v6.0 polishThaiDialogue isLlmOutput, classifyOmniboxInput, /search, /browse & SSRF guard
assert.equal(polishThaiDialogue('ฉันไม่รู้ว่าคุณจะทำยังไงกับนาย 3반', 'shonen', true), 'ฉันไม่รู้ว่าคุณจะทำยังไงกับนาย ห้อง 3');
assert.equal(polishThaiDialogue('ฉันไม่รู้ว่าคุณจะทำยังไงกับนาย 3반', 'shonen', false), 'ฉันไม่รู้ว่าคุณจะทำยังไงกับนาย ห้อง 3');

assert.deepEqual(classifyOmniboxInput('newxtoon solo leveling'), { kind: 'search', query: 'newxtoon solo leveling' });
assert.deepEqual(classifyOmniboxInput('newxtoon5.com'), { kind: 'browse', url: 'https://newxtoon5.com/' });
assert.deepEqual(classifyOmniboxInput('https://newxtoon5.com/comics/17973/chapters/1061258'), {
  kind: 'chapter', url: 'https://newxtoon5.com/comics/17973/chapters/1061258'
});
assert.deepEqual(classifyOmniboxInput('https://mangadex.org/chapter/680a62dc-3dab-494c-8dea-dfa07e3a1d42'), {
  kind: 'chapter', url: 'https://mangadex.org/chapter/680a62dc-3dab-494c-8dea-dfa07e3a1d42'
});
assert.deepEqual(classifyOmniboxInput('https://fixture-chapter.test/chapter/42'), {
  kind: 'chapter', url: 'https://fixture-chapter.test/chapter/42'
});

{
  const ssrfBrowse = await worker.fetch(new Request('https://example.org/browse?url=' + encodeURIComponent('http://127.0.0.1/admin')), {});
  assert.equal(ssrfBrowse.status, 403);
  const ssrfExtract = await worker.fetch(new Request('https://example.org/extract?url=' + encodeURIComponent('http://169.254.169.254/latest/meta-data/')), {});
  assert.equal(ssrfExtract.status, 403);

  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      const s = String(url);
      if (s.includes('lite.duckduckgo.com/lite/')) {
        const bodyText = String(init?.body || '');
        if (bodyText.includes('s=10')) {
          return new Response(
            '<html><body><table><tr><td><a rel="nofollow" href="https://en.wikipedia.org/wiki/Solo_Page_2" class="result-link">Solo Page 2</a></td></tr><tr><td class="result-snippet">Second page general result</td></tr></table></body></html>',
            { status: 200, headers: { 'Content-Type': 'text/html' } }
          );
        }
        return new Response(
          '<html><body><table>' +
            '<tr><td><a rel="nofollow" href="https://duckduckgo.com/y.js?ad_domain=spam.test" class="result-link">Sponsored Ad</a></td></tr>' +
            '<tr><td><a rel="nofollow" href="https://comic.example/manga/solo" class="result-link">Solo Web</a></td></tr><tr><td class="result-snippet">General web result for solo</td></tr>' +
            '<tr><td><a rel="nofollow" href="https://th.wikipedia.org/wiki/Solo" class="result-link">Wikipedia Solo</a></td></tr><tr><td class="result-snippet">Encyclopedia entry</td></tr>' +
          '</table>' +
          '<form class="next_form" action="/lite/" method="post"><input type="hidden" name="q" value="solo"><input type="hidden" name="s" value="10"><input type="hidden" name="dc" value="11"><input type="hidden" name="vqd" value="v123"></form>' +
          '</body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } }
        );
      }
      if (s.includes('suggestqueries.google.com/complete/search')) {
        if (s.includes('q=fallback')) {
          return new Response('err', { status: 503 });
        }
        return new Response(
          JSON.stringify(['solo', ['solo leveling', 'solo travel']]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (s.includes('duckduckgo.com/ac/')) {
        return new Response(
          JSON.stringify(['fallback', ['fallback ddg suggestion']]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (s === 'https://comic.example/single/1') {
        return new Response(
          '<!doctype html><html><head><title>Photo 1</title><link rel="next" href="/single/2"></head><body><main><a href="/single/2"><img src="/img/001.jpg" width="900" height="1200"></a></main></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } }
        );
      }
      if (s === 'https://comic.example/') {
        return new Response(
          '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="frame-ancestors none"><title>Comic Site</title></head><body><a href="/comics/1">Ch 1</a><img data-src="/p1.webp"></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } }
        );
      }
      throw new Error('Unexpected fetch: ' + s);
    };

    const searchData = await (await worker.fetch(new Request('https://example.org/search?q=solo'), {})).json();
    assert.equal(searchData.status, 'ok');
    assert.equal(searchData.results[0].url, 'https://comic.example/manga/solo');
    assert.equal(searchData.results.some((r) => r.url.includes('y.js')), false);
    assert.equal(searchData.results.some((r) => r.source === 'mangadex'), false);
    assert.ok(searchData.nextCursor, 'Expected nextCursor for pagination');

    const searchPage2 = await (await worker.fetch(new Request('https://example.org/search?q=solo&cursor=' + encodeURIComponent(searchData.nextCursor)), {})).json();
    assert.equal(searchPage2.status, 'ok');
    assert.equal(searchPage2.results[0].url, 'https://en.wikipedia.org/wiki/Solo_Page_2');

    const suggestData = await (await worker.fetch(new Request('https://example.org/suggest?q=solo'), {})).json();
    assert.equal(suggestData.query, 'solo');
    assert.ok(Array.isArray(suggestData.suggestions) && suggestData.suggestions[0] === 'solo leveling' && suggestData.suggestions.includes('solo travel'));

    const suggestFallbackData = await (await worker.fetch(new Request('https://example.org/suggest?q=fallback'), {})).json();
    assert.equal(suggestFallbackData.query, 'fallback');
    assert.ok(Array.isArray(suggestFallbackData.suggestions) && suggestFallbackData.suggestions.includes('fallback ddg suggestion'));

    const extractSingle = await (await worker.fetch(new Request('https://example.org/extract?url=' + encodeURIComponent('https://comic.example/single/1')), {})).json();
    assert.equal(extractSingle.images[0], 'https://comic.example/img/001.jpg');
    assert.equal(extractSingle.nextPageUrl, 'https://comic.example/single/2');
    assert.equal(extractSingle.isSingleImagePage, true);

    const browseRes = await worker.fetch(new Request('https://example.org/browse?url=' + encodeURIComponent('https://comic.example/')), {});
    assert.equal(browseRes.status, 200);
    const browseHtml = await browseRes.text();
    assert.ok(browseHtml.includes('<base href="https://comic.example/">'));
    assert.ok(browseHtml.includes('data-mangax-bridge="1"'));
    assert.ok(browseHtml.includes('/image?url=https%3A%2F%2Fcomic.example%2Fp1.webp'));
    assert.equal(/Content-Security-Policy/i.test(browseHtml), false);
    assert.ok(browseHtml.includes('isChapterPage') && browseHtml.includes('mangax:pickMode'), 'Expected v8.1 bridge script');
    assert.ok(
      browseHtml.includes('mangax:collectForTranslate') &&
      browseHtml.includes('mangax:applyImage') &&
      browseHtml.includes('mangax:applyTexts') &&
      browseHtml.includes('mangax:setTranslateView'),
      'Expected v8.6 in-page translate bridge'
    );

    const googleHomeRes = await worker.fetch(new Request('https://example.org/browse?url=' + encodeURIComponent('https://www.google.com/')), {});
    assert.equal(googleHomeRes.status, 200);
    const googleHomeHtml = await googleHomeRes.text();
    assert.equal(googleHomeHtml.includes('เว็บนี้ติดระบบป้องกัน'), false);
    assert.ok(googleHomeHtml.includes('<title>Google</title>') && googleHomeHtml.includes('id="hxSearchForm"') && googleHomeHtml.includes('data-mangax-bridge="1"'));

    const googleSearchRes = await worker.fetch(new Request('https://example.org/browse?url=' + encodeURIComponent('https://www.google.com/search?q=solo')), {});
    assert.equal(googleSearchRes.status, 200);
    const googleSearchHtml = await googleSearchRes.text();
    assert.equal(googleSearchHtml.includes('เว็บนี้ติดระบบป้องกัน'), false);
    assert.ok(googleSearchHtml.includes('https://comic.example/manga/solo'));

    assert.deepEqual(parseSearchEngineNavUrl('https://www.google.com/'), { kind: 'home' });
    assert.deepEqual(parseSearchEngineNavUrl('https://www.google.co.th/search?q=pantip'), { kind: 'search', query: 'pantip' });
    assert.equal(parseSearchEngineNavUrl('https://submanhwa.com/serie/uso-mi-cuerpo-para-trabajar/49'), null);

    // Popunder/ad script + meta-refresh stripping (while keeping reader data scripts intact)
    globalThis.fetch = async (url) => {
      if (String(url).startsWith('https://adtrap.example/ch/1')) {
        return new Response(
          '<!doctype html><html><head><title>AdTrap Ch 1</title>' +
            '<meta http-equiv="refresh" content="0;url=https://evil.example">' +
            '</head><body>' +
            '<div class="reading-content"><img src="https://adtrap.example/01.jpg"></div>' +
            '<script>var pages = [{"page_image":"https://adtrap.example/01.jpg"}];</script>' +
            '<script src="https://js.juicyads.com/jp.php?c=1"></script>' +
            '<script src="https://poweredby.jads.co/js/jads.js"></script>' +
            '<script>var POPUNDER_KEY="k";function launchPopUnder(){window.open("https://massive-hall.com/ad","_blank");}</script>' +
            '</body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
      return new Response('not found', { status: 404 });
    };
    const adTrapRes = await worker.fetch(new Request('https://example.org/browse?url=' + encodeURIComponent('https://adtrap.example/ch/1')), {});
    assert.equal(adTrapRes.status, 200);
    const adTrapHtml = await adTrapRes.text();
    assert.equal(/http-equiv\s*=\s*["']?refresh/i.test(adTrapHtml), false, 'meta refresh should be stripped');
    assert.equal(adTrapHtml.includes('js.juicyads.com'), false, 'juicyads external script should be stripped');
    assert.equal(adTrapHtml.includes('poweredby.jads.co'), false, 'jads.co external script should be stripped');
    assert.equal(adTrapHtml.includes('POPUNDER_KEY'), false, 'inline popunder script should be stripped');
    assert.equal(adTrapHtml.includes('massive-hall.com'), false, 'popunder payload should be stripped');
    assert.ok(adTrapHtml.includes('var pages = ['), 'reader pages script must remain intact');
    assert.ok(adTrapHtml.includes('sameSiteHost') && adTrapHtml.includes('AD_HOST_RE'), 'bridge script should include popunder guards');

    // Web page text fast GTX batch path (webPageText: true, zero AI quota consumption)
    let gtxCalled = 0;
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('translate.googleapis.com/translate_a/single')) {
        gtxCalled += 1;
        const decoded = decodeURIComponent(s);
        const marker = decoded.match(/\[\[\[\d+\]\]\]/)?.[0];
        let th = marker ? `ตอนที่ 49\n${marker}\nถัดไป` : 'ตอนที่ 49';
        if (!marker) {
          if (decoded.includes('Siguiente')) th = 'ถัดไป';
          else if (decoded.includes('Capítulo')) th = 'ตอนที่ 49';
        }
        return new Response(
          JSON.stringify([[[th, decoded, null, null, 1]]]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    };
    const webTxRes = await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ['Capítulo 49', 'Siguiente'], sl: 'es', tl: 'th', webPageText: true })
    }), {
      AI: {
        run: async () => { throw new Error('AI must not be called when webPageText is true'); }
      }
    });
    assert.equal(webTxRes.status, 200);
    const webTxData = await webTxRes.json();
    assert.equal(webTxData.model, 'gtx-web');
    assert.deepEqual(webTxData.translations, ['ตอนที่ 49', 'ถัดไป']);
    assert.ok(gtxCalled >= 1, 'Expected GTX endpoint to be called for webPageText batch');
  } finally {
    globalThis.fetch = prevFetch;
  }
}

// 9. v7.0 Watermark extraction + mascot expansion + collision protection + Worker /health v12.5.16
{
  const healthRes = await worker.fetch(new Request('https://example.org/health'), {});
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.status, 'online');
  assert.equal(health.version, '12.5.16');
  assert.equal(health.freeOnly, true);
  assert.equal(health.aiConfigured, false);
  assert.equal(health.aiQuotaAvailable, false);
  assert.deepEqual(health.models, []);
  for (const eng of ['gtx', 'edge', 'google-client5', 'yandex', 'mymemory']) {
    assert.ok(Array.isArray(health.engines) && health.engines.includes(eng), `Missing engine ${eng}`);
  }

  const rawLines = [
    { x0: 480, y0: 40, x1: 590, y1: 70, text: 'TOON' },
    { x0: 475, y0: 74, x1: 610, y1: 100, text: '뉴엑스툰' },
    { x0: 120, y0: 320, x1: 280, y1: 370, text: '누나, 일어났어?' },
    // Second watermark adjacent to a dialogue bubble on the left -> left expansion must clamp to protect dialogue!
    { x0: 360, y0: 600, x1: 470, y1: 636, text: 'ATOON' },
    { x0: 160, y0: 595, x1: 320, y1: 642, text: '조심해!' }
  ];
  const dialogues = [
    { x0: 110, y0: 310, x1: 290, y1: 380, text: '누나, 일어났어?' },
    { x0: 150, y0: 590, x1: 328, y1: 650, text: '조심해!' }
  ];
  const wms = extractWatermarkRegions(rawLines, 720, 1200, dialogues);
  assert.equal(wms.length, 2, `Expected 2 merged watermark boxes, got ${JSON.stringify(wms)}`);
  assert.ok(wms[0].x0 < 475 - 30, `Expected leftward mascot expansion on clear TOON logo, got x0=${wms[0].x0}`);
  assert.ok(wms[1].x0 >= 328, `Expected watermark left expansion clamped safely outside dialogue right edge 328, got x0=${wms[1].x0}`);
}

// 10. v7.1.0 Newtoki bunny mascot OCR variants, multi-lobe bubble splitting, tilted UI tags & Worker watermark suppression
{
  // 10a. Newtoki OCR misread variants + corner fragments filtered from dialogue & extracted with upward mascot coverage
  const ntLines = [
    { x0: 180, y0: 440, x1: 480, y1: 520, text: '아니 무슨 소리야?', conf: 0.96, inBubble: true },
    { x0: 445, y0: 657, x1: 710, y1: 685, text: '가장빠른 의문 미리보기 로끼', conf: 0.94, inBubble: false },
    { x0: 448, y0: 690, x1: 705, y1: 717, text: '구을검색뉴 토끼', conf: 0.92, inBubble: false },
    { x0: 530, y0: 1120, x1: 712, y1: 1152, text: '기장받를 일론 미리보기 구로끼', conf: 0.91, inBubble: false },
    { x0: 540, y0: 1154, x1: 625, y1: 1185, text: '구글겸', conf: 0.91, inBubble: false },
    { x0: 590, y0: 1154, x1: 708, y1: 1185, text: '글검색뉴', conf: 0.91, inBubble: false },
    { x0: 210, y0: 820, x1: 340, y1: 860, text: '<Status>', conf: 0.97, inBubble: false, angle: -0.28, cx: 275, cy: 840, obbW: 130, obbH: 36 }
  ];
  const filtered = filterOcrLines(ntLines, 720, 1200, 'ko');
  const texts = filtered.map((l) => l.text);
  assert.equal(texts.includes('아니 무슨 소리야?'), true);
  assert.equal(texts.includes('<Status>'), true, 'Expected tilted <Status> UI tag to survive filterOcrLines');
  assert.equal(texts.some((t) => /로끼|토끼|글검색뉴|구글겸|기장받를/.test(t)), false, `Expected all Newtoki variants filtered, got ${JSON.stringify(texts)}`);

  const ntWms = extractWatermarkRegions(ntLines, 720, 1200, [
    { x0: 165, y0: 425, x1: 495, y1: 520, text: '아니 무슨 소리야?' }
  ]);
  assert.ok(ntWms.length >= 2, `Expected bottom-right Newtoki mascot + corner fragment extracted, got ${JSON.stringify(ntWms)}`);
  const mascotWm = ntWms.find((w) => w.y1 >= 710 && w.y0 < 657);
  assert.ok(mascotWm, 'Expected merged Newtoki mascot watermark covering y=657..717 plus upward bunny');
  assert.ok(mascotWm.y0 >= 520 + 4, `Expected upward bunny expansion clamped cleanly below dialogue y1=520 (got y0=${mascotWm.y0})`);
  assert.ok(mascotWm.y0 <= 560, `Expected upward bunny expansion tall enough to cover mascot ears above y=657 (got y0=${mascotWm.y0})`);

  const p32SplitWms = extractWatermarkRegions(
    [{ x0: 535, y0: 2440, x1: 715, y1: 2485, text: '검색 기장 빠른 일론 미리보기 뉴토끼' }],
    720,
    2500,
    [{ x0: 173, y0: 2182, x1: 547, y1: 2370, text: '모바일..업무 시스템~?' }]
  );
  assert.equal(p32SplitWms.length, 2, `Expected split upper bunny + full-width lower watermark rects, got ${JSON.stringify(p32SplitWms)}`);
  assert.ok(p32SplitWms[0].x0 >= 550 && p32SplitWms[0].y0 <= 2280, `Upper mascot rect should avoid px_5 and cover ears: ${JSON.stringify(p32SplitWms[0])}`);
  assert.ok(p32SplitWms[1].x0 <= 510 && p32SplitWms[1].y0 >= 2374, `Lower text rect should cover full left text below px_5: ${JSON.stringify(p32SplitWms[1])}`);

  // 10b. Compound double-oval contour splits into 2 separate lobe groups with tight eraseLines
  const p14LikeContours = [
    { x0: 100, y0: 50, x1: 540, y1: 490, area: 440 * 440, fill: 255 }
  ];
  const p14LikeLines = [
    { x0: 160, y0: 95, x1: 330, y1: 125, text: '이게 또 원데...', conf: 0.98, inBubble: true },
    { x0: 250, y0: 245, x1: 480, y1: 278, text: '진짜 별거 다 있네.', conf: 0.97, inBubble: true },
    { x0: 255, y0: 285, x1: 475, y1: 318, text: '일단 써봐야지.', conf: 0.97, inBubble: true }
  ];
  const splitGroups = groupOcrLinesIntoBubbles(p14LikeLines, {
    imgW: 720,
    imgH: 1000,
    contours: p14LikeContours
  });
  assert.equal(splitGroups.length, 2, `Expected compound double-oval to split into 2 lobe groups, got ${splitGroups.length}`);
  assert.equal(splitGroups[0].text, '이게 또 원데...');
  assert.equal(splitGroups[1].text, '진짜 별거 다 있네. 일단 써봐야지.');
  assert.ok(Array.isArray(splitGroups[0].eraseLines) && splitGroups[0].eraseLines.length === 1);
  assert.ok(Array.isArray(splitGroups[1].eraseLines) && splitGroups[1].eraseLines.length === 2);
}

// 11. v7.2.0 Stylized logo guard, horizontal split-line pre-merge, Thai cluster wrap, numeric validation & Asura title/watermark rules
{
  // 11a. mergeSplitDetBoxes: merges split baseline text, respects separate contours & vertical wall dividers
  const splitBoxes = [
    { x0: 150, y0: 400, x1: 270, y1: 428, score: 0.90 },
    { x0: 278, y0: 401, x1: 410, y1: 429, score: 0.92 }
  ];
  const merged = mergeSplitDetBoxes(splitBoxes, { imgW: 720, imgH: 1000 });
  assert.equal(merged.length, 1, `Expected horizontally split box to merge into 1, got ${JSON.stringify(merged)}`);
  assert.deepEqual({ x0: merged[0].x0, y0: merged[0].y0, x1: merged[0].x1, y1: merged[0].y1 }, { x0: 150, y0: 400, x1: 410, y1: 429 });

  const sepContours = mergeSplitDetBoxes(splitBoxes, {
    imgW: 720,
    imgH: 1000,
    contours: [
      { x0: 40, y0: 380, x1: 272, y1: 445, area: 232 * 65 },
      { x0: 276, y0: 380, x1: 450, y1: 445, area: 174 * 65 }
    ]
  });
  assert.equal(sepContours.length, 2, 'Expected boxes in distinct enclosed contours NOT to merge');

  const w = 120, h = 40;
  const makeImgData = (withWall) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const v = (withWall && x >= 58 && x <= 61) ? 0 : 255;
        data[idx] = data[idx + 1] = data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    return { data };
  };
  const wallPair = [
    { x0: 10, y0: 8, x1: 54, y1: 30, score: 0.9 },
    { x0: 66, y0: 8, x1: 110, y1: 30, score: 0.9 }
  ];
  assert.equal(mergeSplitDetBoxes(wallPair, { imgW: w, imgH: h, imgData: makeImgData(false) }).length, 1);
  assert.equal(mergeSplitDetBoxes(wallPair, { imgW: w, imgH: h, imgData: makeImgData(true) }).length, 2, 'Expected vertical dark border to block horizontal merge');

  // 11b. filterOcrLines English stylized logo fragments & gibberish vs valid dialogue/titles
  const enLines = [
    { x0: 380, y0: 150, x1: 570, y1: 340, text: 'vi', conf: 0.95, inBubble: false },
    { x0: 280, y0: 350, x1: 470, y1: 540, text: 'sir', conf: 0.95, inBubble: false },
    { x0: 260, y0: 120, x1: 325, y1: 215, text: 'infrared', conf: 0.95, inBubble: false },
    { x0: 140, y0: 130, x1: 185, y1: 180, text: "by'", conf: 0.95, inBubble: false },
    { x0: 160, y0: 650, x1: 230, y1: 682, text: 'PPS', conf: 0.92, inBubble: false },
    { x0: 240, y0: 650, x1: 360, y1: 682, text: 'laratik', conf: 0.75, inBubble: false },
    { x0: 100, y0: 1060, x1: 460, y1: 1090, text: 'Read at Asura Scans', conf: 0.98, inBubble: false },
    { x0: 160, y0: 590, x1: 560, y1: 626, text: '- CHAPTER 343 -', conf: 0.96, inBubble: false },
    { x0: 200, y0: 640, x1: 520, y1: 676, text: 'GOD OF WAR', conf: 0.96, inBubble: false },
    { x0: 180, y0: 710, x1: 310, y1: 742, text: '<Status>', conf: 0.92, inBubble: false },
    { x0: 180, y0: 760, x1: 300, y1: 790, text: 'LV. 550', conf: 0.92, inBubble: false },
    { x0: 120, y0: 900, x1: 180, y1: 932, text: 'NO!', conf: 0.95, inBubble: true },
    { x0: 200, y0: 960, x1: 440, y1: 996, text: 'WAIT A SECOND!', conf: 0.97, inBubble: true }
  ];
  const enKept = filterOcrLines(enLines, 720, 1200, 'en').map((l) => l.text);
  assert.deepEqual(enKept, ['- CHAPTER 343 -', 'GOD OF WAR', '<Status>', 'LV. 550', 'NO!', 'WAIT A SECOND!']);

  // 11c. canvas-renderer Thai visual cluster wrap & balanceWrappedLines
  const mockCtx = { measureText: (s) => ({ width: [...String(s)].length * 10 }) };
  const infraParts = splitLongToken(mockCtx, 'อินฟราเรด', 45);
  assert.ok(infraParts.every((p) => !/^[าำะๆฯ]/.test(p) && !/[เแโไใ]$/.test(p)), `Invalid Thai split parts: ${JSON.stringify(infraParts)}`);
  assert.deepEqual(splitLongToken(mockCtx, "โดย'", 25), ['โด', "ย'"]);
  assert.equal(wrapTextLinesWithInfo(mockCtx, 'อินฟราเรด', 50).hadForcedSplit, true);
  assert.equal(wrapTextLinesWithInfo(mockCtx, 'อินฟราเรด', 100).hadForcedSplit, false);
  assert.deepEqual(
    balanceWrappedLines(mockCtx, 'ทดสอบ อินฟราเรด', 100, ['ทดสอบ', 'อินฟราเรด']),
    ['ทดสอบ', 'อินฟราเรด']
  );

  // 11d. isValidTranslatedBubble numeric/short-code & script-leak guard
  assert.equal(isValidTranslatedBubble({ original: '1000', thai: '1000' }), true);
  assert.equal(isValidTranslatedBubble({ original: 'LV. 550', thai: 'LV. 550' }), true);
  assert.equal(isValidTranslatedBubble({ original: 'Hi', thai: 'สวัสดี' }), true);
  assert.equal(isValidTranslatedBubble({ original: '안녕', thai: 'สวัสดี 안녕' }), false);
  assert.equal(isValidTranslatedBubble({ original: 'What are you doing?', thai: 'What are you doing?' }), false);
  assert.equal(isValidTranslatedBubble({ original: 'Hi', thai: '' }), false);
  assert.equal(isValidTranslatedBubble({ original: 'RUN', thai: 'RUN' }), false);

  // 11e. Worker /extract title grouping (Asura vs Fixture) + /translate English scanlation suppression
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes('asura.example')) {
        return new Response(
          '<!doctype html><html><head><title>Overgeared Chapter 343 - Read Online - Asura Scans</title></head><body><div class="reading-content"><img src="https://cdn.asura.example/01.jpg"></div></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } }
        );
      }
      return new Response(
        '<!doctype html><html><head><title>Fixture chapter 42</title></head><body><div class="reading-content"><img src="https://cdn.fixture.example/01.jpg"></div></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    };
    const asuraRes = await (await worker.fetch(new Request('https://example.org/extract?url=' + encodeURIComponent('https://asura.example/series/overgeared-chapter-343')), {})).json();
    assert.equal(asuraRes.seriesTitle, 'Overgeared');
    assert.equal(asuraRes.title, 'Overgeared Chapter 343');

    const fixtureRes = await (await worker.fetch(new Request('https://example.org/extract?url=' + encodeURIComponent('https://fixture.example/chapter/42')), {})).json();
    assert.equal(fixtureRes.seriesTitle, 'Fixture chapter 42');
    assert.equal(fixtureRes.title, 'Fixture chapter 42');
  } finally {
    globalThis.fetch = prevFetch;
  }

  const prevFetch2 = globalThis.fetch;
  const neverAi = {
    AI: { run: async () => { throw new Error('env.AI must never be called in free Worker'); } }
  };
  try {
    globalThis.fetch = async (url) => {
      const q = new URL(String(url)).searchParams.get('q') || '';
      assert.ok(!q.includes('Asura Scans'), 'Scanlation watermark must be suppressed without upstream fetch');
      if (q.includes('CHAPTER 343')) return Response.json([[['- บทที่ 343 -']]]);
      return Response.json([[['ทดสอบ']]]);
    };
    const enWmSuppressed = await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      body: JSON.stringify({ items: ['- CHAPTER 343 -', 'Read at Asura Scans'], sl: 'en', tl: 'th' })
    }), neverAi);
    assert.equal(enWmSuppressed.status, 200);
    const enWmBody = await enWmSuppressed.json();
    assert.equal(enWmBody.free, true);
    assert.deepEqual(enWmBody.translations, ['- บทที่ 343 -', '']);
  } finally {
    globalThis.fetch = prevFetch2;
  }
}

// 11b. Free Worker handles all translation tones without ever calling env.AI
{
  const prevFetch = globalThis.fetch;
  const neverAi = {
    AI: { run: async () => { throw new Error('env.AI must never be called in free Worker'); } }
  };
  try {
    globalThis.fetch = async () => Response.json([[['ทดสอบ']]]);
    for (const tone of ['fantasy', 'polite', 'comedy', 'natural', undefined]) {
      const reqBody = { items: ['Wait a second!'], sl: 'en', tl: 'th' };
      if (tone) reqBody.tone = tone;
      const res = await (await worker.fetch(new Request('https://example.org/translate', {
        method: 'POST',
        body: JSON.stringify(reqBody)
      }), neverAi)).json();
      assert.equal(res.free, true);
      assert.equal(res.model, 'gtx');
      assert.deepEqual(res.translations, ['ทดสอบ']);
    }
  } finally {
    globalThis.fetch = prevFetch;
  }
}

// 11.5 adult_18 free Worker polish & stray trailing period cleanup (zero env.AI calls)
{
  const prevFetch = globalThis.fetch;
  const neverAi = {
    AI: { run: async () => { throw new Error('env.AI must never be called in free Worker'); } }
  };
  const polishItems = ['다시는 만지지 마.', '입으로는 싫다면서 몸은 솔직하네.', '손 놔! 싫다고 했잖아!'];
  const rawPolishOut = ['อย่ามาแตะต้องตัวฉันอีก', 'ปากบอกว่าไม่ชอบ แต่ร่างกายกลับซื่อสัตย์จังนะ', 'ปล่อยมือนะ! บอกว่าไม่ชอบไง!'];
  try {
    globalThis.fetch = async (url) => {
      const q = new URL(String(url)).searchParams.get('q') || '';
      const marker = q.match(/\[\[\[\d+\]\]\]/)?.[0];
      if (q.includes('하으응')) {
        return Response.json([[[`ฮ้า...\n${marker}\nอย่าทำเป็นเล่นตัวกับฉันเลย.`]]]);
      }
      if (q.includes('다시는 만지지 마')) {
        return Response.json([[[rawPolishOut.join(`\n${marker}\n`)]]]);
      }
      return Response.json([[['สวัสดี']]]);
    };

    const adultRes = await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      body: JSON.stringify({ items: ['하으응..', 'No te hagas el difícil conmigo.'], sl: 'auto', tl: 'th', tone: 'adult_18' })
    }), neverAi);
    const adultBody = await adultRes.json();
    assert.equal(adultBody.free, true);
    assert.deepEqual(adultBody.translations, ['ฮ้า...', 'อย่าทำเป็นเล่นตัวกับฉันเลย']);

    const adultPolish = await (await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      body: JSON.stringify({ items: polishItems, sl: 'ko', tl: 'th', tone: 'adult_18' })
    }), neverAi)).json();
    assert.deepEqual(adultPolish.translations, [
      'อย่ามาแตะตัวฉันอีก',
      'ปากบอกว่าไม่ชอบ แต่ร่างกายมันฟ้องนะ',
      'ปล่อยมือ! บอกว่าไม่เอาไง!'
    ]);

    const naturalPolish = await (await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      body: JSON.stringify({ items: polishItems, sl: 'ko', tl: 'th', tone: 'natural' })
    }), neverAi)).json();
    assert.deepEqual(naturalPolish.translations, rawPolishOut);
  } finally {
    globalThis.fetch = prevFetch;
  }
}

// 12. Verify free Worker never touches env.AI even with legacy 4006-throwing mock
{
  const prevFetch = globalThis.fetch;
  let aiRunCalls = 0;
  try {
    globalThis.fetch = async (url) => {
      assert.match(String(url), /translate\.googleapis\.com\/translate_a\/single/);
      return new Response(JSON.stringify([[['สวัสดี']]]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const mockEnv = {
      AI: {
        run: async () => {
          aiRunCalls++;
          throw new Error('4006 daily free allocation of 10000 neurons reached');
        }
      }
    };
    const first = await (await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST', body: JSON.stringify({ items: ['안녕'], sl: 'ko', tl: 'th' })
    }), mockEnv)).json();
    assert.deepEqual(first.translations, ['สวัสดี']);
    assert.equal(first.free, true);
    assert.equal(first.fallback, false);
    assert.equal(first.model, 'gtx');
    assert.equal(aiRunCalls, 0);
  } finally {
    globalThis.fetch = prevFetch;
  }
}

// 13. Translation status verdict & Library archive helpers (v7.3.0)
{
  assert.deepEqual(getChapterTranslationStatus({ pageCount: 21, translatedCount: 21 }), {
    status: 'done', translated: 21, total: 21, remaining: 0, pct: 100, isComplete: true
  });
  assert.deepEqual(getChapterTranslationStatus({ pageCount: 21, translatedCount: 20 }), {
    status: 'partial', translated: 20, total: 21, remaining: 1, pct: 95, isComplete: false
  });
  assert.deepEqual(getChapterTranslationStatus({ pageCount: 19, translatedCount: 0 }), {
    status: 'untranslated', translated: 0, total: 19, remaining: 19, pct: 0, isComplete: false
  });
  assert.deepEqual(getChapterTranslationStatus({ pageCount: 0, translatedCount: 0 }), {
    status: 'untranslated', translated: 0, total: 0, remaining: 0, pct: 0, isComplete: false
  });
  assert.deepEqual(getChapterTranslationStatus({ pageCount: 21, translatedCount: 25 }), {
    status: 'done', translated: 21, total: 21, remaining: 0, pct: 100, isComplete: true
  });

  const mixedSeriesSummary = getSeriesTranslationSummary([
    { pageCount: 21, translatedCount: 21 },
    { pageCount: 21, translatedCount: 20 },
    { pageCount: 19, translatedCount: 0 }
  ]);
  assert.deepEqual(mixedSeriesSummary, {
    status: 'partial',
    totalChapters: 3,
    doneChapters: 1,
    partialChapters: 1,
    untranslatedChapters: 1,
    totalPages: 61,
    translatedPages: 41,
    remainingPages: 20,
    pct: 67,
    isComplete: false
  });

  assert.equal(getSeriesTranslationSummary([
    { pageCount: 10, translatedCount: 10 },
    { pageCount: 5, translatedCount: 5 }
  ]).isComplete, true);
  assert.equal(getSeriesTranslationSummary([]).status, 'untranslated');

  const s1 = { id: 's1', title: 'Overgeared', lastChapterId: 'c2', lastReadAt: 200 };
  const s2 = { id: 's2', title: 'Solo Leveling', lastChapterId: 'c3', lastReadAt: 100 };
  const chMap = new Map([
    ['s1', [
      { id: 'c1', seriesId: 's1', title: 'Chapter 342', pageCount: 20, translatedCount: 20, updatedAt: 150 },
      { id: 'c2', seriesId: 's1', title: 'Chapter 343', pageCount: 21, translatedCount: 20, updatedAt: 300 }
    ]],
    ['s2', [
      { id: 'c3', seriesId: 's2', title: 'Chapter 1', pageCount: 19, translatedCount: 0, updatedAt: 100 }
    ]]
  ]);
  const snapshot = buildLibraryArchiveSnapshot([s1, s2], chMap);
  assert.deepEqual(snapshot.totals, {
    totalSeries: 2,
    totalChapters: 3,
    doneChapters: 1,
    partialChapters: 1,
    untranslatedChapters: 1,
    totalPages: 60,
    translatedPages: 40,
    remainingPages: 20,
    pct: 67
  });
  assert.deepEqual(snapshot.chapterItems.map((it) => it.chapter.id), ['c2', 'c1', 'c3']);
  assert.equal(snapshot.seriesItems[0].activeChapter.id, 'c2');
  assert.equal(snapshot.seriesItems[0].summary.status, 'partial');
  assert.equal(snapshot.seriesItems[1].summary.status, 'untranslated');

  assert.equal(filterArchiveItems(snapshot.chapterItems, 'all', '').length, 3);
  assert.deepEqual(filterArchiveItems(snapshot.chapterItems, 'done', '').map((x) => x.chapter.id), ['c1']);
  assert.deepEqual(filterArchiveItems(snapshot.chapterItems, 'partial', '').map((x) => x.chapter.id), ['c2']);
  assert.deepEqual(filterArchiveItems(snapshot.chapterItems, 'untranslated', '').map((x) => x.chapter.id), ['c3']);
  assert.deepEqual(filterArchiveItems(snapshot.chapterItems, 'all', 'chapter 343').map((x) => x.chapter.id), ['c2']);
  assert.deepEqual(filterArchiveItems(snapshot.seriesItems, 'all', 'overgeared').map((x) => x.series.id), ['s1']);
  assert.deepEqual(filterArchiveItems(snapshot.seriesItems, 'all', 'chapter 342').map((x) => x.series.id), ['s1']);

  // Exact IMG_2426 scenario: 20/21 translated, page 21 untranslated
  const pages21 = Array.from({ length: 21 }, (_, idx) => ({
    id: `pg${idx}`,
    translated: idx < 20,
    bubbles: idx < 20 ? [{ id: `b${idx}`, thai: 'โอเค' }] : []
  }));
  const info21 = summarizeChapterPages(pages21);
  assert.equal(info21.total, 21);
  assert.equal(info21.translatedCount, 20);
  assert.equal(info21.remainingCount, 1);
  assert.equal(info21.pct, 95);
  assert.equal(info21.isComplete, false);
  assert.deepEqual(info21.missingPageNumbers, [21]);
  assert.equal(formatMissingPagesTh(info21.missingPageNumbers), 'เหลือหน้า 21');
  assert.equal(formatMissingPagesTh([1, 2, 3, 4, 5], 3), 'เหลือ 5 หน้า (หน้า 1, 2, 3...)');

  // Detailed per-page states: translating, empty-checked, draft, error
  const detailPages = [
    { id: 'p0', translated: true, bubbles: [] },
    { id: 'p1', translated: false, bubbles: [], translationDraft: { missing: [{ id: 'm1' }, { id: 'm2' }] } },
    { id: 'p2', translated: false, bubbles: [] },
    { id: 'p3', translated: false, bubbles: [] }
  ];
  const detailInfo = summarizeChapterPages(detailPages, {
    translatingIds: new Set(['p3']),
    activeIndex: 3,
    errorMap: new Map([['p2', 'HTTP 503']])
  });
  assert.equal(detailInfo.activePageNumber, 4);
  assert.equal(detailInfo.items[0].status, 'done');
  assert.equal(detailInfo.items[0].isEmptyChecked, true);
  assert.equal(detailInfo.items[1].status, 'draft');
  assert.equal(detailInfo.items[1].draftMissing, 2);
  assert.equal(detailInfo.items[2].status, 'error');
  assert.equal(detailInfo.items[2].errorMessage, 'HTTP 503');
  assert.equal(detailInfo.items[3].status, 'translating');
}

// 14. v7.4.0 Image route memory, Worker /image fallback & SSRF, and tilted stylized logo guard
{
  resetImageHostRoutes();
  const sampleImg = 'https://cdn.example.org/series/page-1.webp';
  const ref = 'https://example.org/chapter/1';
  const wUrl = 'https://worker.example.workers.dev';

  // Unknown host must keep direct first (preserves Playwright fixture expectations)
  assert.deepEqual(
    getImageFetchCandidates(sampleImg, ref, wUrl).map((c) => c.route),
    ['direct', 'worker', 'wsrv', 'weserv']
  );

  // After direct fails on a CDN host, skip direct on page 2..N -> go straight to worker
  markImageHostRouteFailed(sampleImg, 'direct');
  assert.deepEqual(
    getImageFetchCandidates(sampleImg, ref, wUrl).map((c) => c.route),
    ['worker', 'wsrv', 'weserv']
  );

  // If worker fails on that CDN too, try wsrv before weserv/worker
  markImageHostRouteFailed(sampleImg, 'worker');
  assert.deepEqual(
    getImageFetchCandidates(sampleImg, ref, wUrl).map((c) => c.route),
    ['wsrv', 'weserv', 'worker']
  );

  // Once wsrv succeeds, prefer wsrv directly
  markImageHostRouteSuccess(sampleImg, 'wsrv');
  assert.deepEqual(
    getImageFetchCandidates(sampleImg, ref, wUrl).map((c) => c.route),
    ['wsrv', 'worker', 'weserv']
  );
  resetImageHostRoutes();

  // Worker /image SSRF guard + 403 referer fallback retry
  const ssrfImg = await worker.fetch(new Request('https://example.org/image?url=' + encodeURIComponent('http://127.0.0.1/secret.png')), {});
  assert.equal(ssrfImg.status, 403);

  const prevFetch = globalThis.fetch;
  let imgAttempts = 0;
  try {
    globalThis.fetch = async (target, init) => {
      imgAttempts++;
      assert.equal(target, sampleImg);
      if (imgAttempts === 1) {
        assert.equal(init.headers.Referer, ref);
        return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain' } });
      }
      assert.equal(init.headers.Referer, 'https://cdn.example.org/');
      return new Response(new Uint8Array(1024), { status: 200, headers: { 'Content-Type': 'image/webp' } });
    };
    const imgRes = await worker.fetch(new Request(`https://example.org/image?url=${encodeURIComponent(sampleImg)}&referer=${encodeURIComponent(ref)}`), {});
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('Content-Type'), 'image/webp');
    assert.equal(imgRes.headers.get('Cache-Control'), 'public, max-age=86400');
    assert.equal(imgAttempts, 2);
  } finally {
    globalThis.fetch = prevFetch;
  }

  // Tilted stylized logo guard (IMG_2429 Solo Leveling "EVELING" vs normal tilted UI "LEVEL UP")
  const tiltedOut = filterOcrLines([
    { x0: 140, y0: 400, x1: 620, y1: 520, angle: -0.14, obbW: 460, obbH: 108, text: 'EVELING', conf: 0.96, inBubble: false },
    { x0: 200, y0: 400, x1: 420, y1: 444, angle: -0.14, obbW: 210, obbH: 36, text: 'LEVEL UP', conf: 0.95, inBubble: false }
  ], 720, 1200, 'en');
  assert.deepEqual(tiltedOut.map((l) => l.text), ['LEVEL UP']);
}

// 15. v7.5.1 Translation Style Picker (8 styles), Smooth Natural Thai & Decluttered UI
{
  const expectedTones = ['natural', 'shonen', 'fantasy', 'wuxia', 'xianxia', 'isekai', 'game', 'hunter', 'court', 'school', 'shojo', 'drama', 'comedy', 'seinen', 'horror', 'mystery', 'scifi', 'daily', 'historical', 'regression', 'villainess', 'sports', 'office', 'cooking', 'military', 'medical', 'bl', 'gl', 'polite', 'adult_18'];
  assert.deepEqual(Object.keys(TONE_PRESETS), expectedTones);
  for (const key of expectedTones) {
    const preset = TONE_PRESETS[key];
    assert.ok(preset?.label && preset?.shortLabel && preset?.desc && preset?.sample && preset?.promptRule, `Missing fields on TONE_PRESETS.${key}`);
  }

  const naturalSmooth = polishThaiDialogue('ฉันไม่สามารถเชื่อได้เลย อย่างแท้จริง ในขณะนี้', 'natural', false);
  assert.ok(naturalSmooth.includes('ไม่อยากจะเชื่อเลย!'));
  assert.ok(naturalSmooth.includes('จริงๆ'));
  assert.ok(naturalSmooth.includes('ตอนนี้'));

  const fantasyLine = polishThaiDialogue('คุณหมายความว่าอย่างไร', 'fantasy', false);
  assert.ok(fantasyLine === 'หมายความว่าเช่นไร', `Unexpected fantasy line: ${fantasyLine}`);
  assert.equal(polishThaiDialogue('ฉันขอโทษนะ', 'fantasy', false), 'ขออภัยด้วย');

  const politeThanks = polishThaiDialogue('ขอบคุณมากครับ', 'polite', false);
  assert.ok(politeThanks.includes('ครับ'), `Polite tone must preserve polite ending: ${politeThanks}`);
  assert.equal(polishThaiDialogue('ข้าพเจ้าไม่รู้', 'polite', false), 'ข้าพเจ้าไม่รู้');
  assert.equal(polishThaiDialogue('ฉันไม่สามารถเชื่อได้เลย', 'polite', false), 'ไม่อยากจะเชื่อเลย!');

  const comedyLine = polishThaiDialogue('อะไรกัน จริงเหรอ', 'comedy', false);
  assert.ok(comedyLine.includes('อะไรเนี่ย') && comedyLine.includes('เอาจริงดิ'), `Unexpected comedy line: ${comedyLine}`);

  assert.equal(polishThaiDialogue('มันเป็นไปไม่ได้ อย่างแท้จริง', 'natural', true), 'เป็นไปไม่ได้น่า จริงๆ');

  // Verify index.html decluttering & new style picker controls
  const indexHtml = fs.readFileSync(new URL('../web_app/index.html', import.meta.url), 'utf8');
  for (const obsoleteId of ['id="setSpaceUrl"', 'id="readerMascot"', 'id="readerFabWrap"', 'id="btnEffectsPresets"']) {
    assert.equal(indexHtml.includes(obsoleteId), false, `Expected ${obsoleteId} to be removed from index.html`);
  }
  for (const requiredId of ['id="settingsTonePicker"', 'id="btnReaderStylePicker"', 'id="modalToneChips"', 'id="btnModalRetranslatePage"']) {
    assert.equal(indexHtml.includes(requiredId), true, `Expected ${requiredId} to exist in index.html`);
  }
  for (const toneKey of expectedTones) {
    assert.equal(indexHtml.includes(`value="${toneKey}"`), toneKey !== 'adult_18', `Unexpected public visibility for tone "${toneKey}"`);
  }
}

// 16. v8.2.0 SubManhwa MMR extraction, Spanish (es) OCR/validation, and /serie/<slug>/<num> classification
{
  assert.equal(
    inferLangFromUrl('https://submanhwa.com/serie/uso-mi-cuerpo-para-trabajar/49', 'auto', 'Uso mi Cuerpo para Trabajar Capítulo 49 en Español'),
    'es'
  );
  assert.equal(cleanAndValidateOcrText('¡Sí!'), '¡Sí!');
  assert.equal(cleanAndValidateOcrText('¡¿Qué estás haciendo?!'), '¡¿Qué estás haciendo?!');
  assert.equal(
    classifyOmniboxInput('https://submanhwa.com/serie/uso-mi-cuerpo-para-trabajar/49').kind,
    'chapter'
  );
  assert.equal(
    classifyOmniboxInput('https://submanhwa.com/serie/uso-mi-cuerpo-para-trabajar').kind,
    'browse'
  );

  const esOcrLines = filterOcrLines([
    { x0: 120, y0: 200, x1: 300, y1: 245, text: '¿Qué pasa?', conf: 0.92, inBubble: true },
    { x0: 120, y0: 270, x1: 200, y1: 310, text: '¡Sí!', conf: 0.88, inBubble: true },
    { x0: 120, y0: 400, x1: 360, y1: 430, text: 'SubManhwa.com', conf: 0.95, inBubble: false }
  ], 720, 1200, 'es');
  assert.deepEqual(esOcrLines.map((l) => l.text), ['¿Qué pasa?', '¡Sí!']);

  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s === 'https://submanhwa.com/serie/uso-mi-cuerpo-para-trabajar/48') {
        return new Response(
          '<!doctype html><html><head><title>Uso mi Cuerpo para Trabajar Capítulo 48 en Español | SubManhwa</title></head><body>' +
            '<a class="rd-scan" href="/scan/20"><img src="https://media3.submanhwa.net/avatar.webp"></a>' +
            '<div class="rd-viewer viewer-cnt"><div class="rd-main"><div id="all">' +
              '<img class="img-responsive" src="https://media3.submanhwa.net/p1.jpg">' +
              '<img class="img-responsive" src="https://media3.submanhwa.net/p2.jpg">' +
              '<div class="rd-sb"><a class="rd-sb-head" href="/scan/20"><span class="rd-sb-av"><img src="https://media3.submanhwa.net/avatar2.webp"></span></a></div>' +
            '</div></div></div>' +
            '<a class="rd-end-btn" href="/serie/uso-mi-cuerpo-para-trabajar/47"><small>← Anterior</small><b>Capítulo 47</b></a>' +
            '<a class="rd-end-btn next" href="/serie/uso-mi-cuerpo-para-trabajar/49"><small>Siguiente →</small><b>Capítulo 49</b></a>' +
          '</body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } }
        );
      }
      throw new Error('Unexpected fetch: ' + s);
    };

    const subRes = await (await worker.fetch(
      new Request('https://example.org/extract?url=' + encodeURIComponent('https://submanhwa.com/serie/uso-mi-cuerpo-para-trabajar/48')),
      {}
    )).json();
    assert.equal(subRes.seriesTitle, 'Uso mi Cuerpo para Trabajar');
    assert.equal(subRes.title, 'Uso mi Cuerpo para Trabajar Capítulo 48');
    assert.deepEqual(subRes.images, [
      'https://media3.submanhwa.net/p1.jpg',
      'https://media3.submanhwa.net/p2.jpg'
    ]);
    assert.equal(subRes.nextChapterUrl, 'https://submanhwa.com/serie/uso-mi-cuerpo-para-trabajar/49');
    assert.equal(subRes.prevChapterUrl, 'https://submanhwa.com/serie/uso-mi-cuerpo-para-trabajar/47');
  } finally {
    globalThis.fetch = prevFetch;
  }
}

// 17. Giant skin-colored/artwork overlay box guard & legacy sb_* cleanup regression tests
{
  // isCorruptedLegacyFallbackBubble
  assert.equal(
    isCorruptedLegacyFallbackBubble(
      { id: 'sb_0', xmin: 70, xmax: 920, ymin: 200, ymax: 340, shape: 'rounded', bgColor: '#e4c4b5', original: '소유 4', thai: 'แสดงความเป็นเจ้าของ 4' },
      720, 5600
    ),
    true
  );
  assert.equal(
    isCorruptedLegacyFallbackBubble(
      { id: 'sb_1', xmin: 50, xmax: 900, ymin: 100, ymax: 850, shape: 'ellipse', bgColor: '#ffffff', original: 'test', thai: 'ทดสอบ' },
      720, 1000
    ),
    true
  );
  assert.equal(
    isCorruptedLegacyFallbackBubble(
      { id: 'sb_0', xmin: 70, xmax: 920, ymin: 200, ymax: 340, shape: 'rounded', bgColor: '#e4c4b5', eraseLines: [{ xmin: 200, ymin: 250, xmax: 400, ymax: 270 }] },
      720, 5600
    ),
    false
  );
  assert.equal(
    isCorruptedLegacyFallbackBubble(
      { id: 'sb_2', xmin: 100, xmax: 420, ymin: 200, ymax: 240, shape: 'ellipse', bgColor: '#ffffff' },
      720, 5600
    ),
    false
  );
  assert.equal(
    isCorruptedLegacyFallbackBubble(
      { id: 'px_0', xmin: 70, xmax: 920, ymin: 200, ymax: 340, shape: 'rounded', bgColor: '#e4c4b5' },
      720, 5600
    ),
    false
  );
  assert.equal(
    isCorruptedLegacyFallbackBubble(
      { id: 'manual_1', xmin: 70, xmax: 920, ymin: 200, ymax: 340, shape: 'rounded', bgColor: '#e4c4b5' },
      720, 5600
    ),
    false
  );
  assert.equal(
    isCorruptedLegacyFallbackBubble(
      { id: 'sb_0', xmin: 70, xmax: 920, ymin: 200, ymax: 340, shape: 'rounded', bgColor: '#e4c4b5', manual: true },
      720, 5600
    ),
    false
  );

  // extractTesseractRegionHit
  const giantSkinOpen = { x0: 50, fullY0: 200, x1: 660, fullY1: 1000, priority: 2, shape: 'rounded', bgColor: '#e4c4b5', textColor: '#111111' };
  assert.equal(
    extractTesseractRegionHit(giantSkinOpen, { confidence: 72, text: '소유 4' }, 720, 5600, 1, 16).hit,
    null
  );
  assert.equal(
    extractTesseractRegionHit(
      giantSkinOpen,
      { confidence: 88, text: '잠깐만', lines: [{ bbox: { x0: 100, y0: 100, x1: 170, y1: 130 }, confidence: 88, text: '잠깐만' }] },
      720, 5600, 1, 16
    ).hit,
    null
  );
  const validOpen = { x0: 100, fullY0: 300, x1: 420, fullY1: 460, priority: 2, shape: 'seamless', bgColor: '#e4c4b5', textColor: '#111111' };
  const tightened = extractTesseractRegionHit(
    validOpen,
    { confidence: 86, text: 'Hello there', lines: [{ bbox: { x0: 46, y0: 56, x1: 216, y1: 86 }, confidence: 86, text: 'Hello there' }] },
    720, 2000, 1, 16
  );
  assert.ok(tightened.hit);
  assert.equal(tightened.hit.reg.shape, 'seamless');
  assert.equal(tightened.hit.reg.eraseLines.length, 1);
  assert.ok(tightened.hit.reg.x1 - tightened.hit.reg.x0 < validOpen.x1 - validOpen.x0);
  const wmExtracted = extractTesseractRegionHit(
    { x0: 500, fullY0: 1900, x1: 710, fullY1: 1980, priority: 1, shape: 'ellipse', bgColor: '#ffffff' },
    { confidence: 90, text: 'NEWTOKI' },
    720, 2000, 1, 16
  );
  assert.equal(wmExtracted.hit, null);
  assert.ok(wmExtracted.watermark);

  // drawBubbleOnCanvas artwork protection
  const makeMockCtx = (r, g, b) => {
    let fillCalls = 0;
    const strokeTexts = [];
    const ctx = {
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 0,
      textAlign: '',
      textBaseline: '',
      lineJoin: '',
      shadowColor: '',
      shadowBlur: 0,
      save() {},
      restore() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      ellipse() {},
      fill() { fillCalls++; },
      fillRect() {},
      putImageData() {},
      getImageData(_x, _y, sw, sh) {
        const data = new Uint8ClampedArray(Math.max(1, sw * sh * 4));
        for (let i = 0; i < data.length; i += 4) {
          data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
        }
        return { data };
      },
      measureText(str) { return { width: String(str).length * 8 }; },
      strokeText(str) { strokeTexts.push(str); },
      fillText() {},
      get fillCalls() { return fillCalls; },
      get strokeTexts() { return strokeTexts; }
    };
    return ctx;
  };
  const skinCtx = makeMockCtx(228, 196, 181);
  drawBubbleOnCanvas(
    skinCtx,
    { id: 'sb_0', xmin: 70, xmax: 920, ymin: 200, ymax: 340, shape: 'rounded', bgColor: '#e4c4b5', textColor: '#111111', thai: 'แสดงความเป็นเจ้าของ 4' },
    720, 5600
  );
  assert.equal(skinCtx.fillCalls, 0);
  assert.ok(skinCtx.strokeTexts.length > 0);

  const whiteCtx = makeMockCtx(255, 255, 255);
  drawBubbleOnCanvas(
    whiteCtx,
    { id: 'sb_1', xmin: 100, xmax: 420, ymin: 200, ymax: 240, shape: 'ellipse', bgColor: '#ffffff', textColor: '#111111', thai: 'สวัสดี' },
    720, 5600
  );
  assert.equal(whiteCtx.fillCalls, 1);

  // PaddleOCR oversized single-line blob guard even when inBubble is true
  const oversizedBlob = filterOcrLines([
    { x0: 50, y0: 100, x1: 420, y1: 350, text: 'hello', conf: 0.95, inBubble: true },
    { x0: 100, y0: 400, x1: 280, y1: 440, text: 'hello', conf: 0.95, inBubble: true }
  ], 720, 1200, 'en');
  assert.equal(oversizedBlob.length, 1);
  assert.equal(oversizedBlob[0].y0, 400);

  // Korean host inference additions
  assert.equal(inferLangFromUrl('https://newtoki468.com/webtoon/123', 'auto', ''), 'kr');
  assert.equal(inferLangFromUrl('https://bamtoki.example/ep/1', 'auto', ''), 'kr');
}

// 18. adult_18 emotional SFX & calque smoothing
{
  assert.equal(koreanEffect('하으응..'), 'อ๊า...');
  assert.equal(koreanEffect('흐읏...'), 'อื้อ...');
  assert.equal(koreanEffect('화끈'), 'ร้อนวูบ');
  assert.equal(koreanEffect('하아'), undefined);

  assert.equal(polishThaiDialogue('อย่าทำเป็นเล่นตัวกับฉันเลย.', 'adult_18', true), 'อย่าทำเป็นเล่นตัวกับฉันเลย');
  assert.equal(polishThaiDialogue('ฮ้า...', 'adult_18', true), 'ฮ้า...');
  assert.equal(polishThaiDialogue('อย่ามาแตะต้องตัวฉัน', 'adult_18', false), 'อย่ามาแตะตัวฉัน');
  assert.equal(polishThaiDialogue('คุณอยู่ไหนครับ', 'adult_18', false), 'คุณอยู่ไหนครับ');
  assert.equal(polishThaiDialogue('ได้โปรดอย่าไป', 'adult_18', false), 'ได้โปรดอย่าไป');
}

// 19. v12.5.3 Dashed-bubble ALL-CAPS grouping, tight black-stroke backdrop sampling, slight italic demotion, findCleanGutterCut & stacked TOON watermark expansion
{
  // 19a. 3-row ALL-CAPS Spanish bubble with overlapping vertical boxes (-0.35 * minH)
  const overlapRows = [
    { x0: 150, y0: 400, x1: 350, y1: 432, text: '¡SE ME OLVIDÓ', conf: 0.96, bgLum: 255 },
    { x0: 165, y0: 424, x1: 335, y1: 456, text: 'QUE MAMÁ', conf: 0.95, bgLum: 255 },
    { x0: 160, y0: 446, x1: 340, y1: 478, text: 'VENÍA HOY!!', conf: 0.95, bgLum: 255 }
  ];
  const gOverlap = groupOcrLinesIntoBubbles(overlapRows, { imgW: 500, imgH: 1000, contours: [], langKey: 'es' });
  assert.equal(gOverlap.length, 1, `Expected overlapping ALL-CAPS rows to merge into 1 bubble, got ${JSON.stringify(gOverlap)}`);
  assert.equal(gOverlap[0].text, '¡SE ME OLVIDÓ QUE MAMÁ VENÍA HOY!!');

  // 19b. Wide ALL-CAPS gap (1.55 * refH) on white imgData
  const iw = 500, ih = 600;
  const whiteData = new Uint8ClampedArray(iw * ih * 4).fill(255);
  const whiteImg = { data: whiteData, width: iw, height: ih };
  const wideRows = [
    { x0: 140, y0: 100, x1: 360, y1: 120, text: '¡SE ME OLVIDÓ', conf: 0.96 },
    { x0: 160, y0: 151, x1: 340, y1: 171, text: 'QUE MAMÁ', conf: 0.95 },
    { x0: 155, y0: 202, x1: 345, y1: 222, text: 'VENÍA HOY!!', conf: 0.95 }
  ];
  const gWide = groupOcrLinesIntoBubbles(wideRows, { imgW: iw, imgH: ih, contours: [], imgData: whiteImg, langKey: 'es' });
  assert.equal(gWide.length, 1, `Expected 1.55*refH ALL-CAPS rows to merge into 1 bubble, got ${JSON.stringify(gWide)}`);
  assert.equal(gWide[0].text, '¡SE ME OLVIDÓ QUE MAMÁ VENÍA HOY!!');

  // 19c. Tight Row 3 whose perimeter touches heavy black strokes (must NOT drop bgLum by >= 55)
  const strokeData = new Uint8ClampedArray(iw * ih * 4).fill(255);
  for (let x = 156; x <= 215; x++) {
    for (const y of [170, 171, 200, 201]) {
      const idx = (y * iw + x) * 4;
      strokeData[idx] = strokeData[idx + 1] = strokeData[idx + 2] = 0;
    }
  }
  const gStroke = groupOcrLinesIntoBubbles([
    { x0: 140, y0: 100, x1: 360, y1: 128, text: '¡SE ME OLVIDÓ', conf: 0.96 },
    { x0: 160, y0: 136, x1: 340, y1: 164, text: 'QUE MAMÁ', conf: 0.95 },
    { x0: 160, y0: 174, x1: 340, y1: 196, text: 'VENÍA HOY!!', conf: 0.95 }
  ], { imgW: iw, imgH: ih, contours: [], imgData: { data: strokeData, width: iw, height: ih }, langKey: 'es' });
  assert.equal(gStroke.length, 1, `Expected tight black-stroke Row 3 to stay merged via paper-median backdrop, got ${JSON.stringify(gStroke)}`);
  assert.equal(gStroke[0].text, '¡SE ME OLVIDÓ QUE MAMÁ VENÍA HOY!!');

  // 19d. Slight 0.10 rad false italic angle on Row 3 merges with axis rows, while isolated -0.28 rad <Status> stays tilted
  const gTilt = groupOcrLinesIntoBubbles([
    { x0: 140, y0: 100, x1: 360, y1: 128, text: '¡SE ME OLVIDÓ', conf: 0.96, bgLum: 255 },
    { x0: 160, y0: 136, x1: 340, y1: 164, text: 'QUE MAMÁ', conf: 0.95, bgLum: 255 },
    { x0: 155, y0: 172, x1: 345, y1: 200, text: 'VENÍA HOY!!', conf: 0.95, bgLum: 255, angle: 0.10, cx: 250, cy: 186, obbW: 190, obbH: 28 },
    { x0: 210, y0: 420, x1: 340, y1: 456, text: '<Status>', conf: 0.97, bgLum: 20, angle: -0.28, cx: 275, cy: 438, obbW: 130, obbH: 36 }
  ], { imgW: iw, imgH: ih, contours: [], langKey: 'es' });
  assert.equal(gTilt.length, 2, `Expected 1 merged Spanish bubble + 1 tilted <Status>, got ${JSON.stringify(gTilt)}`);
  assert.equal(gTilt[0].text, '¡SE ME OLVIDÓ QUE MAMÁ VENÍA HOY!!');
  assert.equal(gTilt[0].angleDeg, undefined);
  assert.equal(gTilt[1].text, '<Status>');
  assert.ok(Math.abs(gTilt[1].angleDeg) >= 10, `Expected <Status> to stay tilted, got ${JSON.stringify(gTilt[1])}`);

  // 19e. findCleanGutterCut rejects thin 10px white inter-line gap and selects 40px white inter-panel gutter
  const rowRange = new Uint8Array(1000).fill(200);
  // Thin 10px blank gap at y=500..509 (probe scale 1:1)
  for (let y = 500; y < 510; y++) rowRange[y] = 0;
  assert.equal(findCleanGutterCut(rowRange, 1000, 505, 450, 550), null, '10px inter-line gap must NOT be chosen as a slice cut');
  // Wide 40px blank gutter at y=560..599
  for (let y = 560; y < 600; y++) rowRange[y] = 0;
  const cut = findCleanGutterCut(rowRange, 1000, 505, 450, 620);
  assert.ok(cut !== null && cut >= 560 && cut < 600, `Expected cut inside 40px blank gutter 560..599, got ${cut}`);

  // 19f. Stacked TOON/뉴엑스툰 vertical expansion clamped safely against dialogue
  const enOnlyWm = extractWatermarkRegions(
    [{ x0: 280, y0: 900, x1: 420, y1: 932, text: 'TOON' }],
    720, 1200,
    [{ x0: 260, y0: 950, x1: 440, y1: 1020, text: '대화' }]
  );
  assert.equal(enOnlyWm.length, 1);
  assert.ok(enOnlyWm[0].y1 >= 940 && enOnlyWm[0].y1 <= 946, `Expected downward TOON expansion clamped above dialogue y0=950 (with padY), got ${JSON.stringify(enOnlyWm[0])}`);

  const krOnlyWm = extractWatermarkRegions(
    [{ x0: 280, y0: 940, x1: 420, y1: 966, text: '뉴엑스툰' }],
    720, 1200,
    [{ x0: 260, y0: 840, x1: 440, y1: 922, text: '대화' }]
  );
  assert.equal(krOnlyWm.length, 1);
  assert.ok(krOnlyWm[0].y0 <= 932 && krOnlyWm[0].y0 >= 926, `Expected upward 뉴엑스툰 expansion clamped below dialogue y1=922 (with padY), got ${JSON.stringify(krOnlyWm[0])}`);
}

// 20. v12.5.15 Worker adult_18 TEASE-JP-1 and SFX repairs (¡Pum! -> ปัง!, ドキドキ -> ตึกตัก) with non-SFX guard
{
  const prevFetch = globalThis.fetch;
  try {
    const replies = {
      '逃げるなよ。さっきまで強気だったくせに。': 'อย่าวิ่งหนีไป แม้ว่าฉันจะรั้นจนถึงตอนนี้ก็ตาม',
      '¡Pum!': 'ห้า!',
      'ドキドキ': 'หัวใจเต้นแรง',
      'Five!': 'ห้า!'
    };
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      if (u.hostname === 'translate.googleapis.com') {
        const q = u.searchParams.get('q') || '';
        const bodyParams = init?.body instanceof URLSearchParams ? init.body : new URLSearchParams(String(init?.body || ''));
        const text = q || bodyParams.get('q') || '';
        const lines = text.split('\n');
        const out = lines.map((line) => {
          const m = line.match(/^(\[\[\[\d+\]\]\]\s*)(.*)$/);
          const prefix = m ? m[1] : '';
          const src = (m ? m[2] : line).trim();
          return prefix + (replies[src] || src);
        }).join('\n');
        return new Response(JSON.stringify([[[out]]]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error('Unexpected fetch: ' + url);
    };
    const res = await worker.fetch(new Request('https://example.org/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sl: 'auto',
        tl: 'th',
        tone: 'adult_18',
        items: ['逃げるなよ。さっきまで強気だったくせに。', '¡Pum!', 'ドキドキ', 'Five!']
      })
    }), {});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.match(data.translations[0], /เมื่อกี้ยังทำเก่งอยู่เลยนะ/);
    assert.doesNotMatch(data.translations[0], /แม้ว่าฉันจะรั้น/);
    assert.equal(data.translations[1], 'ปัง!');
    assert.equal(data.translations[2], 'ตึกตัก');
    assert.equal(data.translations[3], 'ห้า!');
  } finally {
    globalThis.fetch = prevFetch;
  }
}

// 21. v12.5.16 Worker pronoun & register polish (male/female speakerGender, stray quotes, wuxia/xianxia/court, casual/hostile 2nd-person)
{
  const prevFetch = globalThis.fetch;
  try {
    const replies = {
      '저는 괜찮아요. 저를 믿어주세요.': 'ฉันสบายดี กรุณาไว้วางใจฉัน',
      '私は大丈夫です。': 'ผมสบายดีครับ',
      'Kak, tunggu aku!': '"พี่สาว รอฉันด้วย!',
      '我不会放过你的！': 'ฉันจะไม่ปล่อยคุณไป!',
      '在下告辞了。': 'ฉันกำลังลาพักร้อน',
      '属下遵命！': 'ลูกน้องของเจ้าต้องเชื่อฟัง!',
      '前辈请留步。': 'นักเรียนชั้นปีสุดท้าย กรุณารอสักครู่',
      '晚辈不敢。': 'คนรุ่นใหม่ไม่กล้าทำ',
      '师兄，小心！': 'พี่ใหญ่ระวัง!',
      '师姐，等等我！': 'พี่สาว รอฉันด้วย!',
      '朕知道了。': 'ฉันเข้าใจ',
      '本宫绝不姑息！': 'ฉันจะไม่มีวันทนสิ่งนี้!',
      '臣妾明白。': 'ฉันเข้าใจ',
      '你大胆！': 'คุณกล้า!',
      '貴様、何者だ！': 'คุณเป็นใคร!',
      'お前、何やってんだよ！': 'คุณกำลังทำอะไร!',
      '야, 너 미쳤어?': 'เฮ้ คุณบ้าไปแล้วเหรอ?',
      '오빠, 어디 가?': 'พี่คะ… จะไปไหนคะ?',
      '오빠, 밥 먹었어?': 'โอปป้า กินข้าวหรือยัง?',
      'Mày muốn gì hả?': 'คุณต้องการอะไร?',
      'Gue nggak peduli sama lu!': 'ฉันไม่สนใจคุณ!'
    };
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      if (u.hostname === 'translate.googleapis.com') {
        const q = u.searchParams.get('q') || '';
        const bodyParams = init?.body instanceof URLSearchParams ? init.body : new URLSearchParams(String(init?.body || ''));
        const text = q || bodyParams.get('q') || '';
        const lines = text.split('\n');
        const out = lines.map((line) => {
          const m = line.match(/^(\[\[\[\d+\]\]\]\s*)(.*)$/);
          const prefix = m ? m[1] : '';
          const src = (m ? m[2] : line).trim();
          return prefix + (replies[src] || src);
        }).join('\n');
        return new Response(JSON.stringify([[[out]]]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error('Unexpected fetch: ' + url);
    };
    const call = async (items, tone = 'natural', sl = 'auto', speakerGender = 'auto') => {
      const res = await worker.fetch(new Request('https://example.org/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sl, tl: 'th', tone, speakerGender, items })
      }), {});
      assert.equal(res.status, 200);
      return (await res.json()).translations;
    };

    const maleOut = await call(['저는 괜찮아요. 저를 믿어주세요.'], 'natural', 'ko', 'male');
    assert.equal(maleOut[0], 'ผมสบายดี กรุณาไว้วางใจผม');

    const femaleOut = await call(['私は大丈夫です。'], 'natural', 'ja', 'female');
    assert.equal(femaleOut[0], 'ฉันสบายดีค่ะ');

    const quoteOut = await call(['Kak, tunggu aku!'], 'natural', 'id');
    assert.equal(quoteOut[0], 'พี่ รอฉันด้วย!');

    const wuxiaItems = ['我不会放过你的！', '在下告辞了。', '属下遵命！', '前辈请留步。', '晚辈不敢。', '师兄，小心！', '师姐，等等我！'];
    const wuxiaOut = await call(wuxiaItems, 'wuxia', 'zh-CN');
    assert.deepEqual(wuxiaOut, [
      'ข้าจะไม่ปล่อยเจ้าไป!',
      'ข้าน้อยขอตัวลา',
      'ข้าน้อยน้อมรับคำสั่ง!',
      'ผู้อาวุโส โปรดหยุดก่อน',
      'ผู้น้อยมิกล้า',
      'ศิษย์พี่ ระวัง!',
      'ศิษย์พี่ รอข้าด้วย!'
    ]);

    const courtItems = ['朕知道了。', '本宫绝不姑息！', '臣妾明白。', '你大胆！'];
    const courtOut = await call(courtItems, 'court', 'zh-CN');
    assert.deepEqual(courtOut, [
      'เราเข้าใจ',
      'ข้าจะไม่มีวันทนสิ่งนี้!',
      'หม่อมฉันเข้าใจ',
      'เจ้าช่างบังอาจ!'
    ]);

    const casualItems = ['貴様、何者だ！', 'お前、何やってんだよ！', '야, 너 미쳤어?', '오빠, 어디 가?', '오빠, 밥 먹었어?', 'Mày muốn gì hả?', 'Gue nggak peduli sama lu!'];
    const casualOut = await call(casualItems, 'natural', 'auto');
    assert.deepEqual(casualOut, [
      'แกเป็นใคร!',
      'แกกำลังทำอะไร!',
      'เฮ้ นายบ้าไปแล้วเหรอ?',
      'พี่ จะไปไหน?',
      'พี่ กินข้าวหรือยัง?',
      'แกต้องการอะไร?',
      'ฉันไม่สนใจแก!'
    ]);
  } finally {
    globalThis.fetch = prevFetch;
  }
}

console.log('PASS: all 30 styles, smooth Thai localization & decluttered UI, free Worker multi-provider failover (gtx/client5/mymemory), /ocr 410, turbo image cache & route memory, /image fallback, tilted logo guard, status sheet & library archive, split-line pre-merge, Thai cluster wrap, /search, /browse, SSRF guard, classifyOmniboxInput, reliability, Spanish OCR & SubManhwa MMR extraction tests passed');



