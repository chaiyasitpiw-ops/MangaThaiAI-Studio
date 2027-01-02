import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import worker from '../cloudflare_worker/worker.js';
import { applyGlossary } from '../web_app/js/slang.js';
import { mergeSplitDetBoxes, groupOcrLinesIntoBubbles } from '../web_app/js/ocr-paddle.js';
import { restoreInk } from '../web_app/js/reading-art.js';
import { fetchMangaFromUrl } from '../web_app/js/url-fetcher.js';
import { translatePageOffline, translateSingleClient } from '../web_app/js/translator-offline.js';

const origFetch = globalThis.fetch;
const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

try {
  // 1. Worker /health version check
  {
    const res = await worker.fetch(new Request('https://worker.test/health'), {});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.version, '12.5.15');
    assert.equal(data.freeOnly, true);
    assert.equal(data.aiConfigured, false);
    assert.equal(data.aiQuotaAvailable, false);
    assert.deepEqual(data.models, []);
    for (const eng of ['gtx', 'edge', 'google-client5', 'yandex', 'mymemory']) {
      assert.ok(Array.isArray(data.engines) && data.engines.includes(eng), `Missing engine ${eng}`);
    }
  }

  // 2. Worker numeric batch marker, rejection of corrupted marker [[[ข]]], CJK chunking & HTTP 429 propagation
  {
    const seenGtxQueries = [];
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url));
      if (u.hostname === 'translate.googleapis.com') {
        const q = u.searchParams.get('q') || '';
        seenGtxQueries.push(q);
        // Single-item fallback after corrupt batch
        if (q === 'CORRUPT_MARKER_A') return Response.json([[['เอ']]]);
        if (q === 'CORRUPT_MARKER_B') return Response.json([[['บี']]]);
        // Reject corrupted Thai marker test
        if (q.includes('CORRUPT_MARKER')) {
          const markerMatch = q.match(/\[\[\[\d+\]\]\]/);
          assert.ok(markerMatch, 'Worker should send numeric batch marker');
          return Response.json([[['สวัสดี [[[ข]]] โลก']]]);
        }
        // HTTP 429 propagation test
        if (q.includes('RATE_LIMIT_ME')) {
          return new Response('rate limited', { status: 429, headers: { 'Retry-After': '7' } });
        }
        // Echo numeric markers for CJK chunking
        const markerMatch = q.match(/\[\[\[\d+\]\]\]/);
        if (markerMatch) {
          const parts = q.split(markerMatch[0]);
          const thParts = parts.map((_, idx) => `แปล${idx + 1}`);
          return Response.json([[[thParts.join(` ${markerMatch[0]} `)]]]);
        }
        return Response.json([[['คำแปล']]]);
      }
      if (u.hostname === 'edge.microsoft.com') {
        const rawBody = String(init?.body || '');
        if (rawBody.includes('RATE_LIMIT_ME')) {
          return new Response('rate limited', { status: 429, headers: { 'Retry-After': '7' } });
        }
        return new Response('unexpected edge call', { status: 500 });
      }
      if (u.hostname === 'clients5.google.com') {
        const q = u.searchParams.get('q') || '';
        if (q.includes('RATE_LIMIT_ME')) {
          return new Response('rate limited', { status: 429, headers: { 'Retry-After': '7' } });
        }
        return new Response('unexpected client5 call', { status: 500 });
      }
      if (u.hostname === 'browser.translate.yandex.net') {
        const rawBody = String(init?.body || '');
        if (rawBody.includes('RATE_LIMIT_ME')) {
          return new Response('rate limited', { status: 429, headers: { 'Retry-After': '7' } });
        }
        return new Response('unexpected yandex call', { status: 500 });
      }
      if (u.hostname === 'api.mymemory.translated.net') {
        const q = u.searchParams.get('q') || '';
        if (q.includes('RATE_LIMIT_ME')) {
          return new Response('rate limited', { status: 429, headers: { 'Retry-After': '7' } });
        }
        return new Response('unexpected mymemory call', { status: 500 });
      }
      return new Response('not found', { status: 404 });
    };

    // Corrupted marker should be rejected and retried per-item without echoing source
    const corruptRes = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ['CORRUPT_MARKER_A', 'CORRUPT_MARKER_B'], webPageText: true, sl: 'en', tl: 'th' })
    }), {});
    assert.equal(corruptRes.status, 200);
    const corruptJson = await corruptRes.json();
    assert.deepEqual(corruptJson.translations, ['เอ', 'บี']);

    // CJK byte-aware chunking (long Korean/Japanese strings exceed 3400 encoded bytes in 1 request)
    seenGtxQueries.length = 0;
    const cjkItems = Array.from({ length: 12 }, (_, i) => `테스트문장${i}_` + '가'.repeat(60));
    const cjkRes = await worker.fetch(new Request('https://worker.test/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: cjkItems, webPageText: true, sl: 'ko', tl: 'th' })
    }), {});
    assert.equal(cjkRes.status, 200);
    const cjkJson = await cjkRes.json();
    assert.equal(cjkJson.translations.length, cjkItems.length);
    assert.ok(seenGtxQueries.length >= 2, `Expected CJK items split across >=2 GTX calls, got ${seenGtxQueries.length}`);
    assert.ok(seenGtxQueries.every((q) => encodeURIComponent(q).length <= 3600));

    // HTTP 429 + Retry-After propagation when ALL 3 free providers return 429
    const realNow = Date.now;
    Date.now = () => realNow() - 60000;
    try {
      const rlRes = await worker.fetch(new Request('https://worker.test/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: ['RATE_LIMIT_ME'], webPageText: true, sl: 'en', tl: 'th' })
      }), {});
      assert.equal(rlRes.status, 429);
      assert.equal(rlRes.headers.get('Retry-After'), '7');
    } finally {
      Date.now = realNow;
    }
  }

  // 3. Worker /extract BLOCKED_KEYWORDS boundary regex & wrapsPrimary = false
  {
    const html = `<!doctype html><html><head><title>Between Worlds Ch 1</title></head><body>
      <div class="reading-content">
        <img src="https://cdn.example.com/between/001.jpg">
        <img src="https://cdn.example.com/avatar-the-last-airbender/002.jpg">
        <img src="https://cdn.example.com/assets/avatar.jpg">
        <img src="https://cdn.example.com/assets/slot_banner.png">
      </div>
    </body></html>`;
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('extract-test.example')) {
        return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (s.includes('single-wrap.example')) {
        return new Response(`<!doctype html><html><head><title>Single</title></head><body>
          <a href="/wrong-next"><img src="https://cdn.example.com/ui/other.jpg"></a>
          <div class="image-container"><img src="https://cdn.example.com/page/01.jpg"></div>
        </body></html>`, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      return new Response('nope', { status: 404 });
    };
    const exRes = await worker.fetch(new Request('https://worker.test/extract?url=https://extract-test.example/ch1'), {});
    assert.equal(exRes.status, 200);
    const exData = await exRes.json();
    assert.deepEqual(exData.images, [
      'https://cdn.example.com/between/001.jpg',
      'https://cdn.example.com/avatar-the-last-airbender/002.jpg'
    ]);

    const swRes = await worker.fetch(new Request('https://worker.test/extract?url=https://single-wrap.example/p1'), {});
    const swData = await swRes.json();
    assert.equal(swData.nextPageUrl || '', '', 'Unrelated anchor img must not set nextPageUrl when wrapsPrimary is false');
  }

  // 4. Worker /browse rewriteHtmlForBrowse leaves data-src= untouched
  {
    globalThis.fetch = async () => new Response(
      '<!doctype html><html><head><title>Browse</title></head><body><img data-src="https://img.example.com/real.jpg" src="https://img.example.com/loader.jpg"></body></html>',
      { status: 200, headers: { 'Content-Type': 'text/html' } }
    );
    const brRes = await worker.fetch(new Request('https://worker.test/browse?url=https://browse.example/page'), {});
    assert.equal(brRes.status, 200);
    const brHtml = await brRes.text();
    assert.ok(brHtml.includes(`data-src="https://worker.test/image?url=${encodeURIComponent('https://img.example.com/real.jpg')}`), 'data-src should be proxied to real.jpg');
    assert.ok(brHtml.includes(` src="https://worker.test/image?url=${encodeURIComponent('https://img.example.com/loader.jpg')}`), 'src should be proxied independently to loader.jpg');
    assert.ok(!brHtml.includes('data-src="https://worker.test/image?url=https%3A%2F%2Fworker.test'), 'data-src must not be double-proxied by src= regex');
  }

  // 5. slang.js applyGlossary Korean particle preservation
  {
    const glossary = [{ source: '진우', target: 'จินอู' }];
    assert.equal(applyGlossary('진우가 왔다', glossary, { preserveKoreanParticles: true }), 'จินอู가 왔다');
    assert.equal(applyGlossary('진우가 왔다', glossary), 'จินอู 왔다');
    assert.equal(applyGlossary('진우가', glossary, { preserveKoreanParticles: true }), 'จินอู가');
  }

  // 6. translator-offline.js SLANG_MAP online hit (!force), partial batch recovery, durable free cache
  {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
    let fetchCalls = 0;
    globalThis.fetch = async (url, opts) => {
      fetchCalls++;
      const u = new URL(String(url));
      if (u.hostname === 'translate.googleapis.com') {
        return Response.json([[['ประโยคที่สอง']]]);
      }
      const body = JSON.parse(opts.body);
      if (body.items.length === 2) {
        return Response.json({
          model: 'gtx-web',
          fallback: true,
          translations: ['ประโยคแรก', 'LEAKED_SOURCE_TEXT']
        });
      }
      return Response.json({ model: 'gtx-web', fallback: true, translations: ['ประโยคที่สอง'] });
    };

    const meta = { fallback: { used: false } };
    const slangOut = await translateSingleClient('まさか', 'jp', 'natural', [], 'https://worker.test', [], meta);
    assert.ok(/[\u0E00-\u0E7F]/.test(slangOut));
    assert.equal(fetchCalls, 0, 'SLANG_MAP should short-circuit online when !force');
    assert.equal(meta.fallback.used, true);

    // Partial batch recovery: valid item preserved, leaked item retried
    fetchCalls = 0;
    const batchRes = await translatePageOffline(null, {
      workerUrl: 'https://worker.test',
      decodedImage: { naturalWidth: 500, naturalHeight: 800 },
      sourceLang: 'en',
      tone: 'natural',
      resume: {
        ready: [],
        missing: [
          { id: 'b1', original: 'First unique sentence xyz', xmin: 0, xmax: 200, ymin: 10, ymax: 60, thai: '' },
          { id: 'b2', original: 'Second unique sentence qqq', xmin: 0, xmax: 200, ymin: 80, ymax: 130, thai: '' }
        ]
      }
    });
    assert.equal(batchRes.bubbles.length, 2);
    assert.equal(batchRes.bubbles[0].thai, 'ประโยคแรก');
    assert.equal(batchRes.bubbles[1].thai, 'ประโยคที่สอง');
    assert.ok(fetchCalls >= 2, 'Leaked second item should be retried after preserving valid first item');
  }

  // 7. ocr-paddle.js vertical-column guard & RTL vertical grouping
  {
    const merged = mergeSplitDetBoxes([
      { x0: 10, y0: 20, x1: 42, y1: 180, text: '縦書き一' },
      { x0: 46, y0: 20, x1: 78, y1: 180, text: '縦書き二' }
    ]);
    assert.equal(merged.length, 2, 'Adjacent vertical columns must not merge horizontally');

    const grouped = groupOcrLinesIntoBubbles([
      { x0: 10, y0: 20, x1: 42, y1: 180, text: '左の列', confidence: 0.9 },
      { x0: 50, y0: 20, x1: 82, y1: 180, text: '右の列', confidence: 0.9 }
    ], { imgW: 500, imgH: 800, langKey: 'jp', rtl: true });
    assert.ok(grouped.length >= 1);
    const joined = grouped.map((g) => g.text).join(' ');
    assert.ok(joined.indexOf('右の列') < joined.indexOf('左の列'), `Expected RTL order, got: ${joined}`);
  }

  // 8. reading-art.js restoreInk edge-of-canvas bounds safety
  {
    const w = 12, h = 12;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      pixels[i * 4] = 250; pixels[i * 4 + 1] = 250; pixels[i * 4 + 2] = 250; pixels[i * 4 + 3] = 255;
    }
    // Dark ink touching corner (0,0) and bottom-right edge (11,11)
    pixels[0] = pixels[1] = pixels[2] = 10;
    const last = (h - 1) * w * 4 + (w - 1) * 4;
    pixels[last] = pixels[last + 1] = pixels[last + 2] = 10;
    let putCalled = false;
    const mockCtx = {
      canvas: { width: w, height: h },
      getImageData: (x, y, rw, rh) => ({
        width: rw,
        height: rh,
        data: new Uint8ClampedArray(pixels.subarray(0, rw * rh * 4))
      }),
      putImageData: (imgData) => {
        putCalled = true;
        assert.ok(imgData.data.every((v) => Number.isFinite(v)));
      }
    };
    const res = restoreInk(mockCtx, 0, 0, w, h);
    assert.ok(res === true || res === false || typeof res === 'boolean');
    assert.ok(putCalled || res === false);
  }

  // 9. url-fetcher.js Layer 3 fallback after Worker 403
  {
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.startsWith('https://worker.test/extract')) {
        return Response.json({ error: 'HTTP 403' }, { status: 403 });
      }
      if (s.startsWith('https://blocked-site.example/')) {
        return new Response('forbidden', { status: 403 });
      }
      if (s.startsWith('https://r.jina.ai/')) {
        return new Response(
          '<html><head><title>Recovered Ch 1</title></head><body><div class="reading-content"><img src="https://cdn.recovered.example/01.jpg"><img src="https://cdn.recovered.example/02.jpg"></div></body></html>',
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    };
    const savedDomParser = globalThis.DOMParser;
    globalThis.DOMParser = class {
      parseFromString(html) {
        const imgs = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => ({
          getAttribute: (a) => (a === 'src' ? m[1] : null),
          closest: () => null
        }));
        return {
          querySelector: (sel) => (sel.includes('reading-content') ? { querySelectorAll: () => imgs } : null),
          querySelectorAll: (sel) => (sel === 'img' ? imgs : [])
        };
      }
    };
    try {
      const res = await fetchMangaFromUrl('https://blocked-site.example/ch1', 'https://worker.test');
      assert.deepEqual(res.images, [
        'https://cdn.recovered.example/01.jpg',
        'https://cdn.recovered.example/02.jpg'
      ]);
    } finally {
      if (savedDomParser) globalThis.DOMParser = savedDomParser;
      else delete globalThis.DOMParser;
    }
  }

  // /quota always reports 100% free unlimited with zero outbound GraphQL billing fetches.
  {
    let quotaFetchCount = 0;
    globalThis.fetch = async () => {
      quotaFetchCount++;
      throw new Error('Unexpected outbound fetch on /quota');
    };
    const quota = async env => (await worker.fetch(new Request('https://worker.test/quota'), env)).json();
    const expectedQuota = {
      freeOnly: true,
      unlimited: true,
      aiConfigured: false,
      available: false,
      reason: 'free_only_unlimited'
    };
    assert.deepEqual(await quota({}), expectedQuota);
    assert.deepEqual(await quota({ AI: {}, CF_API_TOKEN: 'fixture', CF_ACCOUNT_ID: 'fixture' }), expectedQuota);
    assert.equal(quotaFetchCount, 0);
  }

  // 10. sw.js CORE_ASSETS completeness, version, CacheStorage migration, and dead asset removal
  {
    const sw = fs.readFileSync(path.resolve('web_app/sw.js'), 'utf8');
    const {version} = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
    assert.ok(sw.includes(`const CACHE_NAME = 'hanru-v${version}';`));
    assert.ok(!sw.includes('openShellDatabase'), 'Legacy monolithic IDB shell store should be removed');
    assert.ok(sw.includes("indexedDB.deleteDatabase('hanru-app-shell')"));
    assert.ok(sw.includes('./js/dom-utils.js'));
    assert.ok(sw.includes('./js/modal-a11y.js'));
    const jsFiles = fs.readdirSync(path.resolve('web_app/js')).filter((f) => f.endsWith('.js'));
    for (const f of jsFiles) {
      assert.ok(sw.includes(`./js/${f}`), `web_app/sw.js CORE_ASSETS missing ./js/${f}`);
    }
    assert.ok(!fs.existsSync(path.resolve('web_app/assets/reading-desk.webp')), 'Dead asset reading-desk.webp should be deleted');
  }

  console.log('PASS: v11.2.0 improvements (Worker markers/chunking/429/keywords/browse, slang, partial batch recovery, vertical OCR, restoreInk bounds, URL fallback, SW version)');
} finally {
  globalThis.fetch = origFetch;
  if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
  else delete globalThis.navigator;
}
