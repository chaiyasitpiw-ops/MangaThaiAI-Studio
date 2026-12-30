import assert from 'node:assert/strict';
import worker from '../cloudflare_worker/worker.js';
import { DEFAULT_SETTINGS, getSettings, saveSettings } from '../web_app/js/db.js';
import { translatePageOffline, translateSingleClient, retryReaderRoute } from '../web_app/js/translator-offline.js';

const origFetch = globalThis.fetch;
const origDateNow = Date.now;
const origCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const origTranslator = Object.getOwnPropertyDescriptor(globalThis, 'Translator');
const origLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

const neverAiEnv = {
  AI: {
    run: async () => {
      throw new Error('env.AI must never be called in 100% free mode');
    }
  }
};

function makeLocalStorageShim() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); }
  };
}

function makeMockCaches() {
  const store = new Map();
  return {
    store,
    default: {
      async match(req) {
        const key = typeof req === 'string' ? req : req.url;
        const entry = store.get(key);
        return entry ? entry.clone() : undefined;
      },
      async put(req, res) {
        const key = typeof req === 'string' ? req : req.url;
        store.set(key, res.clone());
      }
    }
  };
}

try {
  // 1. Zero paid AI calls even if env.AI is passed across Worker endpoints.
  {
    const ocrRes = await worker.fetch(new Request('https://worker.test/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: 'AA==', translate: true })
    }), neverAiEnv);
    assert.equal(ocrRes.status, 410);
    assert.equal((await ocrRes.json()).error, 'cloud_ocr_removed');

    const quotaRes = await worker.fetch(new Request('https://worker.test/quota'), {
      ...neverAiEnv,
      CF_API_TOKEN: 'unused',
      CF_ACCOUNT_ID: 'unused'
    });
    assert.equal(quotaRes.status, 200);
    assert.deepEqual(await quotaRes.json(), {
      freeOnly: true,
      unlimited: true,
      aiConfigured: false,
      available: false,
      reason: 'free_only_unlimited'
    });

    globalThis.fetch = async () => Response.json([[['สวัสดี']]]);
    const txBatch = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ['Hello'], sl: 'en', tl: 'th' })
    }), neverAiEnv);
    assert.equal(txBatch.status, 200);
    assert.equal((await txBatch.json()).free, true);

    const txSingle = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: 'Hello', sl: 'en', tl: 'th' })
    }), neverAiEnv);
    assert.equal(txSingle.status, 200);
    assert.equal((await txSingle.json()).free, true);
  }

  // 2. Worker parallel chunking (multiple chunks run concurrently, peak >= 2).
  {
    let active = 0;
    let peak = 0;
    let calls = 0;
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      assert.equal(u.hostname, 'translate.googleapis.com');
      calls++;
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 35));
      const q = u.searchParams.get('q') || '';
      const marker = q.match(/\[\[\[\d+\]\]\]/)?.[0];
      const parts = marker ? q.split(marker) : [q];
      const out = parts.map((_, idx) => `แปล${idx + 1}`).join(marker ? `\n${marker}\n` : '');
      active--;
      return Response.json([[[out]]]);
    };

    const longCjkItems = Array.from({ length: 12 }, (_, i) => `테스트문장${i}_` + '가'.repeat(60));
    const res = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: longCjkItems, sl: 'ko', tl: 'th' })
    }), neverAiEnv);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.translations.length, longCjkItems.length);
    assert.ok(data.translations.every((t) => /[\u0E00-\u0E7F]/.test(t)));
    assert.ok(calls >= 3, `Expected >=3 chunks for long CJK payload, got ${calls}`);
    assert.ok(peak >= 2, `Expected concurrent chunk execution (peak >= 2), got peak=${peak}`);
  }

  // 3. Worker 5-provider failover (gtx -> edge -> google-client5 -> yandex -> mymemory; zero 429 surfaced while any free engine works).
  {
    let fakeNow = origDateNow() - 240000;
    Date.now = () => fakeNow;
    let edgeStatus = 200;
    let client5Status = 200;
    let yandexStatus = 200;
    let myMemoryWarning = false;
    const hitOrder = [];

    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      if (u.hostname === 'translate.googleapis.com') {
        hitOrder.push('gtx');
        return new Response('rate limited', { status: 429 });
      }
      if (u.hostname === 'edge.microsoft.com') {
        hitOrder.push('edge');
        if (edgeStatus === 429) return new Response('rate limited', { status: 429 });
        const texts = JSON.parse(String(init?.body || '[]'));
        assert.equal(texts.length, 2);
        return Response.json([
          { translations: [{ text: 'ค\u0E4D\u0E32สาปยังคงอยู่', to: 'th' }] },
          { translations: [{ text: 'อยู่ในต\u0E4D\u0E32แหน่งแล้ว จบการส่ง', to: 'th' }] }
        ]);
      }
      if (u.hostname === 'clients5.google.com') {
        hitOrder.push('google-client5');
        if (client5Status === 429) return new Response('rate limited', { status: 429 });
        const q = u.searchParams.get('q') || '';
        const marker = q.match(/\[\[\[\d+\]\]\]/)?.[0];
        return Response.json(marker ? [`หนึ่ง\n${marker}\nสอง`] : ['หนึ่ง']);
      }
      if (u.hostname === 'browser.translate.yandex.net') {
        hitOrder.push('yandex');
        if (yandexStatus === 429) return new Response('rate limited', { status: 429 });
        const params = new URLSearchParams(String(init?.body || ''));
        const texts = params.getAll('text');
        assert.equal(texts.length, 2);
        return Response.json({ code: 200, text: ['ยานเดกซ์หนึ่ง', 'ยานเดกซ์สอง'] });
      }
      if (u.hostname === 'api.mymemory.translated.net') {
        hitOrder.push('mymemory');
        if (myMemoryWarning) {
          return Response.json({ responseStatus: 200, responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS' } });
        }
        return Response.json({ responseStatus: 200, responseData: { translatedText: 'แปลสำรองได้' } });
      }
      throw new Error('Unexpected fetch: ' + url);
    };

    // 3a. gtx 429 -> edge native batch + Thai Sara Am normalization + military "จบการส่ง" -> "เปลี่ยน"
    const resEdge = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ['Curse remains', 'In position. Over.'], sl: 'en', tl: 'th', tone: 'military' })
    }), neverAiEnv);
    assert.equal(resEdge.status, 200);
    const dataEdge = await resEdge.json();
    assert.equal(dataEdge.model, 'edge');
    assert.equal(dataEdge.free, true);
    assert.deepEqual(dataEdge.translations, ['คำสาปยังคงอยู่', 'อยู่ในตำแหน่งแล้ว เปลี่ยน']);
    assert.deepEqual(hitOrder, ['gtx', 'edge']);

    // 3b. gtx + edge 429 -> google-client5
    hitOrder.length = 0;
    fakeNow += 25000;
    edgeStatus = 429;
    const res1 = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ['One', 'Two'], sl: 'en', tl: 'th' })
    }), neverAiEnv);
    assert.equal(res1.status, 200);
    const data1 = await res1.json();
    assert.equal(data1.model, 'google-client5');
    assert.equal(data1.free, true);
    assert.deepEqual(data1.translations, ['หนึ่ง', 'สอง']);
    assert.deepEqual(hitOrder, ['gtx', 'edge', 'google-client5']);

    // 3c. gtx + edge + client5 429 -> yandex native batch
    hitOrder.length = 0;
    fakeNow += 25000;
    client5Status = 429;
    const resYandex = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ['Alpha', 'Beta'], sl: 'en', tl: 'th' })
    }), neverAiEnv);
    assert.equal(resYandex.status, 200);
    const dataYandex = await resYandex.json();
    assert.equal(dataYandex.model, 'yandex');
    assert.equal(dataYandex.free, true);
    assert.deepEqual(dataYandex.translations, ['ยานเดกซ์หนึ่ง', 'ยานเดกซ์สอง']);
    assert.deepEqual(hitOrder, ['gtx', 'edge', 'google-client5', 'yandex']);

    // 3d. gtx + edge + client5 + yandex 429 -> mymemory
    hitOrder.length = 0;
    fakeNow += 25000;
    yandexStatus = 429;
    const res2 = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ['Fallback please'], sl: 'en', tl: 'th' })
    }), neverAiEnv);
    assert.equal(res2.status, 200);
    const data2 = await res2.json();
    assert.equal(data2.model, 'mymemory');
    assert.equal(data2.free, true);
    assert.deepEqual(data2.translations, ['แปลสำรองได้']);
    assert.deepEqual(hitOrder, ['gtx', 'edge', 'google-client5', 'yandex', 'mymemory']);

    // 3e. MYMEMORY WARNING is rejected as 429 when all 5 providers fail.
    fakeNow += 25000;
    myMemoryWarning = true;
    const res3 = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ['No quota left'], sl: 'en', tl: 'th' })
    }), neverAiEnv);
    assert.equal(res3.status, 429);

    Date.now = origDateNow;
  }

  // 4. Worker Edge Cache hit serves cached translation with 0 upstream fetches.
  {
    const mockCaches = makeMockCaches();
    Object.defineProperty(globalThis, 'caches', { value: mockCaches, configurable: true });
    let upstreamCalls = 0;
    globalThis.fetch = async (url) => {
      upstreamCalls++;
      const q = new URL(String(url)).searchParams.get('q') || '';
      const marker = q.match(/\[\[\[\d+\]\]\]/)?.[0];
      return Response.json([[[marker ? `แคชเอ\n${marker}\nแคชบี` : 'แคชเดี่ยว']]]);
    };

    const waitList = [];
    const ctx = { waitUntil: (p) => waitList.push(p) };
    const reqBody = JSON.stringify({ items: ['EdgeCacheA', 'EdgeCacheB'], sl: 'en', tl: 'th', tone: 'natural' });

    const first = await (await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: reqBody
    }), neverAiEnv, ctx)).json();
    await Promise.all(waitList);
    assert.deepEqual(first.translations, ['แคชเอ', 'แคชบี']);
    assert.equal(upstreamCalls, 1);

    const second = await (await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: reqBody
    }), neverAiEnv, ctx)).json();
    assert.deepEqual(second.translations, ['แคชเอ', 'แคชบี']);
    assert.equal(upstreamCalls, 1, 'Edge Cache hit must trigger 0 upstream fetches');

    // Single q endpoint also hits Edge Cache
    const singleBody = JSON.stringify({ q: 'EdgeSingle', sl: 'en', tl: 'th', tone: 'natural' });
    const s1 = await (await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: singleBody
    }), neverAiEnv, ctx)).json();
    await Promise.all(waitList);
    assert.equal(s1.translated, 'แคชเดี่ยว');
    assert.equal(upstreamCalls, 2);

    const s2 = await (await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: singleBody
    }), neverAiEnv, ctx)).json();
    assert.equal(s2.translated, 'แคชเดี่ยว');
    assert.equal(upstreamCalls, 2, 'Edge Cache hit on single q must trigger 0 upstream fetches');

    if (origCaches) Object.defineProperty(globalThis, 'caches', origCaches);
    else delete globalThis.caches;
  }

  // 5. Client-side failover: Worker 429 -> Direct GTX -> MyMemory -> on-device Translator API.
  {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
    const makeResume = (text) => ({
      ready: [],
      missing: [{ id: 'b1', original: text, xmin: 0, xmax: 200, ymin: 10, ymax: 60, thai: '' }]
    });

    // 5a. Worker 429 -> Direct GTX succeeds without throwing 429.
    const seenHosts = [];
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      seenHosts.push(u.hostname);
      if (u.hostname === 'worker-429-a.test') {
        return new Response('rate limited', { status: 429, headers: { 'Retry-After': '15' } });
      }
      if (u.hostname === 'translate.googleapis.com') {
        return Response.json([[['ผ่านตรงได้']]]);
      }
      throw new Error('Unexpected fetch: ' + url);
    };
    const rGtx = await translatePageOffline(null, {
      workerUrl: 'https://worker-429-a.test',
      decodedImage: { naturalWidth: 500, naturalHeight: 800 },
      sourceLang: 'en',
      tone: 'natural',
      resume: makeResume('Unique client gtx phrase')
    });
    assert.equal(rGtx.bubbles[0].thai, 'ผ่านตรงได้');
    assert.deepEqual(seenHosts, ['worker-429-a.test', 'translate.googleapis.com']);

    // 5b. Worker 429 + Direct GTX 503/429 -> MyMemory succeeds.
    seenHosts.length = 0;
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      seenHosts.push(u.hostname);
      if (u.hostname === 'worker-429-b.test') return new Response('rate limited', { status: 429 });
      if (u.hostname === 'translate.googleapis.com') return new Response('unavailable', { status: 503 });
      if (u.hostname === 'api.mymemory.translated.net') {
        return Response.json({ responseStatus: 200, responseData: { translatedText: 'แปลจากมายเมมโมรี' } });
      }
      throw new Error('Unexpected fetch: ' + url);
    };
    const rMm = await translatePageOffline(null, {
      workerUrl: 'https://worker-429-b.test',
      decodedImage: { naturalWidth: 500, naturalHeight: 800 },
      sourceLang: 'en',
      tone: 'natural',
      resume: makeResume('Unique client mymemory phrase')
    });
    assert.equal(rMm.bubbles[0].thai, 'แปลจากมายเมมโมรี');
    assert.deepEqual(seenHosts, ['worker-429-b.test', 'translate.googleapis.com', 'api.mymemory.translated.net']);

    // 5c. All network fail -> on-device Browser Translator API succeeds when 'available'.
    let created = 0;
    let destroyed = 0;
    Object.defineProperty(globalThis, 'Translator', {
      configurable: true,
      value: {
        availability: async () => 'available',
        create: async () => {
          created++;
          return {
            translate: async () => 'แปลบนเครื่องได้',
            destroy() { destroyed++; }
          };
        }
      }
    });
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.hostname === 'worker-down.test') return new Response('down', { status: 502 });
      if (u.hostname === 'translate.googleapis.com') return new Response('down', { status: 503 });
      if (u.hostname === 'api.mymemory.translated.net') return new Response('down', { status: 503 });
      throw new Error('Unexpected fetch: ' + url);
    };
    const rLocal = await translatePageOffline(null, {
      workerUrl: 'https://worker-down.test',
      decodedImage: { naturalWidth: 500, naturalHeight: 800 },
      sourceLang: 'en',
      tone: 'natural',
      resume: makeResume('Unique on-device fallback phrase')
    });
    assert.equal(rLocal.bubbles[0].thai, 'แปลบนเครื่องได้');
    assert.equal(created, 1);
    assert.equal(destroyed, 1);
    retryReaderRoute('https://worker-down.test');

    // 'downloadable' must NOT trigger background model download.
    let downloadCreated = 0;
    Object.defineProperty(globalThis, 'Translator', {
      configurable: true,
      value: {
        availability: async () => 'downloadable',
        create: async () => { downloadCreated++; return { translate: async () => 'ไม่ควรใช้', destroy() {} }; }
      }
    });
    const rNoDownload = await translatePageOffline(null, {
      workerUrl: 'https://worker-down.test',
      decodedImage: { naturalWidth: 500, naturalHeight: 800 },
      sourceLang: 'en',
      tone: 'natural',
      resume: makeResume('Unique no download phrase')
    });
    assert.equal(downloadCreated, 0);
    assert.equal(rNoDownload.bubbles.length, 0);
    assert.equal(rNoDownload.draft?.missing?.[0]?.original, 'Unique no download phrase');
  }

  // 6. Client-side cross-page cache hit & relevantTerms scoping.
  {
    let workerCalls = 0;
    globalThis.fetch = async (url, opts) => {
      const u = new URL(String(url));
      assert.equal(u.hostname, 'worker-cache.test');
      workerCalls++;
      const body = JSON.parse(opts.body);
      return Response.json({
        model: 'gtx-web',
        free: true,
        translations: body.items.map(() => (workerCalls === 1 ? 'ประโยคแคชข้ามหน้า' : 'ประโยคแคชศัพท์ใหม่'))
      });
    };

    const runPage = (extra) => translatePageOffline(null, {
      workerUrl: 'https://worker-cache.test',
      decodedImage: { naturalWidth: 500, naturalHeight: 800 },
      sourceLang: 'en',
      tone: 'natural',
      ...extra
    });

    // Seed cache via translatePageOffline, then verify cross-page reads via translateSingleClient
    // (translatePageOffline with `resume` intentionally sets meta.force = true to re-translate missing lines).
    const p1 = await runPage({
      seriesTitle: 'Series A',
      chapterTitle: 'Chapter 1',
      memory: 'Hero speaks politely',
      prevContext: ['earlier line 1'],
      glossary: [{ source: 'Hero', target: 'พระเอก' }],
      resume: { ready: [], missing: [{ id: 'a1', original: 'Unique cross page alpha', xmin: 0, xmax: 200, ymin: 10, ymax: 60, thai: '' }] }
    });
    assert.equal(p1.bubbles[0].thai, 'ประโยคแคชข้ามหน้า');
    assert.equal(workerCalls, 1);

    // Different series, chapter, memory, context, AND unrelated glossary term -> cache hit (0 fetches).
    const cachedHit = await translateSingleClient(
      'Unique cross page alpha',
      'en',
      'natural',
      [
        { source: 'Hero', target: 'พระเอก' },
        { source: 'UnrelatedDragon', target: 'มังกร' }
      ],
      'https://worker-cache.test',
      ['different line 2', 'different line 3'],
      {
        seriesTitle: 'Series B',
        chapterTitle: 'Chapter 99',
        memory: 'Totally different memory'
      }
    );
    assert.equal(cachedHit, 'ประโยคแคชข้ามหน้า');
    assert.equal(workerCalls, 1, 'Cross-page cache must ignore chapter/context/memory and unrelated glossary terms');

    // Adding a RELEVANT glossary term that matches the phrase MUST bust the cache.
    const busted = await translateSingleClient(
      'Unique cross page alpha',
      'en',
      'natural',
      [
        { source: 'Hero', target: 'พระเอก' },
        { source: 'alpha', target: 'อัลฟา' }
      ],
      'https://worker-cache.test',
      ['different line 2'],
      { seriesTitle: 'Series B', chapterTitle: 'Chapter 99' }
    );
    assert.equal(busted, 'ประโยคแคชศัพท์ใหม่');
    assert.equal(workerCalls, 2, 'Relevant glossary term must bust translation cache');
  }

  // 7. Client-side within-page deduplication (3 identical bubbles -> 1 upstream item).
  {
    const sentLengths = [];
    globalThis.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      sentLengths.push(body.items.length);
      return Response.json({
        model: 'gtx-web',
        free: true,
        translations: body.items.map(() => 'คำซ้ำในหน้าเดียว')
      });
    };
    const res = await translatePageOffline(null, {
      workerUrl: 'https://worker-dedup.test',
      decodedImage: { naturalWidth: 500, naturalHeight: 800 },
      sourceLang: 'en',
      tone: 'natural',
      resume: {
        ready: [],
        missing: [
          { id: 'd1', original: 'Repeated line dedup beta', xmin: 0, xmax: 200, ymin: 10, ymax: 50, thai: '' },
          { id: 'd2', original: 'Repeated line dedup beta', xmin: 0, xmax: 200, ymin: 80, ymax: 120, thai: '' },
          { id: 'd3', original: 'Repeated line dedup beta', xmin: 0, xmax: 200, ymin: 150, ymax: 190, thai: '' }
        ]
      }
    });
    assert.deepEqual(sentLengths, [1], `Expected 3 identical bubbles deduplicated to 1 upstream item, got ${JSON.stringify(sentLengths)}`);
    assert.deepEqual(res.bubbles.map((b) => b.thai), ['คำซ้ำในหน้าเดียว', 'คำซ้ำในหน้าเดียว', 'คำซ้ำในหน้าเดียว']);
  }

  // 8. DEFAULT_SETTINGS.autoTranslateAhead === true & legacy paid/quota key stripping.
  {
    const ls = makeLocalStorageShim();
    Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true });
    assert.equal(DEFAULT_SETTINGS.autoTranslateAhead, true);
    assert.equal(DEFAULT_SETTINGS.engine, 'offline');

    const legacyKeys = ['geminiApiKey', 'geminiModel', 'requestPrice', 'dailyLimit', 'monthlyLimit'];
    ls.setItem('mangathai_x_settings_v2', JSON.stringify({
      engine: 'gemini',
      geminiApiKey: 'legacy-secret',
      geminiModel: 'gemini-2.5-flash',
      requestPrice: 0.05,
      dailyLimit: 100,
      monthlyLimit: 1000,
      tone: 'shonen'
    }));

    const loaded = getSettings();
    assert.equal(loaded.engine, 'offline');
    assert.equal(loaded.tone, 'shonen');
    assert.equal(loaded.autoTranslateAhead, true);
    for (const k of legacyKeys) {
      assert.equal(k in loaded, false, `Legacy key ${k} must be stripped from getSettings()`);
    }
    const persisted = JSON.parse(ls.getItem('mangathai_x_settings_v2'));
    assert.equal(persisted.engine, 'offline');
    for (const k of legacyKeys) {
      assert.equal(k in persisted, false, `Legacy key ${k} must be stripped from persisted settings`);
    }

    const saved = saveSettings({ engine: 'gemini', geminiApiKey: 'new-legacy', requestPrice: 2 });
    assert.equal(saved.engine, 'offline');
    for (const k of legacyKeys) {
      assert.equal(k in saved, false, `Legacy key ${k} must be stripped on saveSettings()`);
    }
  }

  // 10. Multi-website /extract: ts_reader.run, Madara preloaded JSON, lazy/noscript, source srcset, extensionless reader URL, multi-CDN split, UA retry, direct image
  {
    const runExtract = async (targetUrl, responder) => {
      globalThis.fetch = responder;
      const res = await worker.fetch(new Request(`https://worker.test/extract?url=${encodeURIComponent(targetUrl)}`), neverAiEnv);
      return { status: res.status, data: await res.json() };
    };

    // MangaThemesia ts_reader.run with decoy sidebar image
    const tsRes = await runExtract('https://themesia.example/ch-1', async () => new Response(
      `<html><head><title>Hero Ch 1</title></head><body>` +
      `<aside><img src="https://ads-cdn.example/sidebar.jpg"></aside>` +
      `<script>ts_reader.run({"sources":[{"source":"Server 1","images":["https://img.themesia.example/01.webp","https://img.themesia.example/02.webp"]}]});</script>` +
      `</body></html>`,
      { status: 200, headers: { 'Content-Type': 'text/html' } }
    ));
    assert.equal(tsRes.status, 200);
    assert.deepEqual(tsRes.data.images, [
      'https://img.themesia.example/01.webp',
      'https://img.themesia.example/02.webp'
    ]);

    // Madara WP chapter_preloaded_images
    const madaraRes = await runExtract('https://madara.example/ch-5', async () => new Response(
      `<html><head><title>Madara Ch 5</title></head><body>` +
      `<script>var chapter_preloaded_images = ["https://cdn1.madara.example/p1.jpg","https://cdn2.madara.example/p2.png"];</script>` +
      `</body></html>`,
      { status: 200, headers: { 'Content-Type': 'text/html' } }
    ));
    assert.equal(madaraRes.status, 200);
    assert.deepEqual(madaraRes.data.images, [
      'https://cdn1.madara.example/p1.jpg',
      'https://cdn2.madara.example/p2.png'
    ]);

    // data-lazy + <noscript> + <picture><source srcset> + extensionless CDN + multi-CDN split inside .reading-content
    const mixedRes = await runExtract('https://mixed.example/ch-9', async () => new Response(
      `<html><head><title>Mixed Ch 9</title></head><body><div class="reading-content">` +
      `<img data-lazy="https://cdn-a.example/img?id=101">` +
      `<noscript><img src="https://cdn-a.example/img?id=102"></noscript>` +
      `<picture><source srcset="https://cdn-a.example/p3-low.webp 480w, https://cdn-a.example/p3-hi.webp 1200w"></picture>` +
      `<img src="https://cdn-a.example/page/4">` +
      `<img src="https://cdn-a.example/page/5">` +
      `<img src="https://cdn-b.example/page/6">` +
      `<img src="https://cdn-b.example/page/7">` +
      `<img src="https://cdn-a.example/page/8">` +
      `<img src="https://cdn-a.example/page/9">` +
      `</div></body></html>`,
      { status: 200, headers: { 'Content-Type': 'text/html' } }
    ));
    assert.equal(mixedRes.status, 200);
    assert.equal(mixedRes.data.images.length, 9, `Expected all 9 reader images without dropping multi-CDN pages, got ${JSON.stringify(mixedRes.data.images)}`);
    assert.ok(mixedRes.data.images.includes('https://cdn-a.example/p3-hi.webp'));
    assert.ok(mixedRes.data.images.includes('https://cdn-b.example/page/6'));
    assert.ok(mixedRes.data.images.includes('https://cdn-b.example/page/7'));

    // 403 on IPHONE_UA -> DESKTOP_CHROME_UA retry
    const seenUas = [];
    const uaRes = await runExtract('https://strict.example/ch-2', async (_url, init) => {
      const ua = init?.headers?.['User-Agent'] || '';
      seenUas.push(ua);
      if (ua.includes('iPhone')) return new Response('Forbidden', { status: 403 });
      return new Response(
        `<html><head><title>Strict Ch 2</title></head><body><div class="reading-content"><img src="https://strict.example/01.jpg"></div></body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    });
    assert.equal(uaRes.status, 200);
    assert.equal(seenUas.length, 2);
    assert.ok(seenUas[0].includes('iPhone') && seenUas[1].includes('Chrome'));
    assert.deepEqual(uaRes.data.images, ['https://strict.example/01.jpg']);

    // Direct image/webp URL
    const directRes = await runExtract('https://img.example/panel/99', async () => new Response(
      new Uint8Array([82, 73, 70, 70]),
      { status: 200, headers: { 'Content-Type': 'image/webp' } }
    ));
    assert.equal(directRes.status, 200);
    assert.equal(directRes.data.isSingleImagePage, true);
    assert.deepEqual(directRes.data.images, ['https://img.example/panel/99']);
  }

  // 11. Worker /image 3-attempt fallback (iPhone+Referer 403 -> Desktop+imgOrigin 403 -> Desktop no Referer 200) and 429 retry
  {
    const calls = [];
    globalThis.fetch = async (_url, init) => {
      calls.push({ ...(init?.headers || {}) });
      if (calls.length < 3) return new Response('Blocked', { status: 403 });
      return new Response(new Uint8Array([255, 216, 255, 224]), { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    };
    const res = await worker.fetch(
      new Request(`https://worker.test/image?url=${encodeURIComponent('https://cdn.example/pic.jpg')}&referer=${encodeURIComponent('https://site.example/ch/1')}`),
      neverAiEnv
    );
    assert.equal(res.status, 200);
    assert.equal(calls.length, 3);
    assert.equal(calls[0].Referer, 'https://site.example/ch/1');
    assert.equal(calls[1].Referer, 'https://cdn.example/');
    assert.equal('Referer' in calls[2], false, 'Attempt 3 must omit Referer');

    // 429 retry succeeds on attempt 2
    const rlCalls = [];
    globalThis.fetch = async () => {
      rlCalls.push(1);
      if (rlCalls.length === 1) return new Response('Slow down', { status: 429 });
      return new Response(new Uint8Array([255, 216, 255, 224]), { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    };
    const rlRes = await worker.fetch(
      new Request(`https://worker.test/image?url=${encodeURIComponent('https://cdn2.example/pic2.jpg')}`),
      neverAiEnv
    );
    assert.equal(rlRes.status, 200);
    assert.equal(rlCalls.length, 2);
  }

  // 12. Dense 50-bubble page where 1 item breaks big batch marker -> sub-batching translates ALL 50 bubbles (0 dropped past 40)
  {
    const items = Array.from({ length: 50 }, (_, i) => i === 5 ? `BROKEN_MARKER_LINE_${i}` : `Dense bubble sentence number ${i}`);
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.hostname === 'edge.microsoft.com' || u.hostname === 'browser.translate.yandex.net') {
        return new Response('unavailable', { status: 503 });
      }
      const q = u.searchParams.get('q') || '';
      const marker = q.match(/\[\[\[\d+\]\]\]/)?.[0];
      if (!marker) {
        return Response.json([[['แปลเดี่ยว']]]);
      }
      const parts = q.split(`\n${marker}\n`);
      if (parts.length > 4 && parts.some((p) => p.includes('BROKEN_MARKER_LINE'))) {
        // Simulate marker corruption only on the oversized batch containing line 5
        return Response.json([[['ข้อมูลเสียไม่มีตัวคั่น']]]);
      }
      if (parts.some((p) => p.includes('BROKEN_MARKER_LINE'))) {
        // Even the 4-item sub-batch breaks -> only those <=4 items hit single fallback
        return Response.json([[['ยังเสียอยู่']]]);
      }
      return Response.json([[[parts.map((_, k) => `แปล${k}`).join(`\n${marker}\n`)]]]);
    };
    const res = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, sl: 'en', tl: 'th', tone: 'natural' })
    }), neverAiEnv);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.translations.length, 50);
    const translatedCount = data.translations.filter((t) => /[\u0E00-\u0E7F]/.test(t)).length;
    assert.equal(translatedCount, 50, `Expected all 50 dense bubbles translated via sub-batching, got ${translatedCount}/50`);
  }

  // 13. MyMemory auto language detection across vi, es, pt, de, fr, ko, ja, zh-CN, ru
  {
    const seenPairs = [];
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (
        u.hostname === 'translate.googleapis.com' ||
        u.hostname === 'edge.microsoft.com' ||
        u.hostname === 'clients5.google.com' ||
        u.hostname === 'browser.translate.yandex.net'
      ) {
        return new Response('unavailable', { status: 500 });
      }
      if (u.hostname === 'api.mymemory.translated.net') {
        seenPairs.push(u.searchParams.get('langpair'));
        return Response.json({ responseStatus: 200, responseData: { translatedText: 'คำแปลสำรอง' } });
      }
      return new Response('not found', { status: 404 });
    };
    let fakeNow = origDateNow() - 120000;
    Date.now = () => fakeNow;
    try {
      const samples = [
        ['Xin chào bạn!', 'vi|th'],
        ['¿Dónde estás?', 'es|th'],
        ['Não posso esperar', 'pt|th'],
        ['Wie heißt du?', 'de|th'],
        ['Bonjour à tous', 'fr|th'],
        ['안녕하세요', 'ko|th'],
        ['こんにちは', 'ja|th'],
        ['你好世界', 'zh-CN|th'],
        ['Привет мир', 'ru|th']
      ];
      for (const [text, expectedPair] of samples) {
        seenPairs.length = 0;
        const r = await worker.fetch(new Request('https://worker.test/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: [text], sl: 'auto', tl: 'th' })
        }), neverAiEnv);
        assert.equal(r.status, 200);
        assert.deepEqual(seenPairs, [expectedPair], `Expected MyMemory langpair ${expectedPair} for "${text}", got ${seenPairs}`);
      }
    } finally {
      Date.now = origDateNow;
    }
  }

  console.log('PASS: free fast translation (zero env.AI, parallel chunks, multi-provider failover, Edge Cache, client failover chain, cross-page cache & relevantTerms, within-page dedup, settings migration, multi-site /extract, 3-attempt /image, dense 50-bubble sub-batching, 9-lang MyMemory detection)');
} finally {
  globalThis.fetch = origFetch;
  Date.now = origDateNow;
  if (origCaches) Object.defineProperty(globalThis, 'caches', origCaches);
  else delete globalThis.caches;
  if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
  else delete globalThis.navigator;
  if (origTranslator) Object.defineProperty(globalThis, 'Translator', origTranslator);
  else delete globalThis.Translator;
  if (origLocalStorage) Object.defineProperty(globalThis, 'localStorage', origLocalStorage);
  else delete globalThis.localStorage;
}
