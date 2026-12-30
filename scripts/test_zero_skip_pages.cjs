/** E2E verification for zero skipped pages in Reader realtime scan and In-Page Browser catch-up sweeps. */
'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { eventually } = require('./private_job_test_helpers.cjs');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox']
  });
  try {
    const baseUrl = process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/';

    // Test A: Reader Realtime Scan — 12 pages, jump 0 -> 8, transient IMAGE_UNAVAILABLE / OCR_RETRYABLE / 429 failures -> 12/12 complete
    {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        serviceWorkers: 'block'
      });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route(/^https:\/\/fonts\./, (r) => r.abort());
      await page.route('**/js/app.js', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
      await page.route('**/js/translator-offline.js', (r) => r.fulfill({
        contentType: 'text/javascript',
        body: `
          export function inferLangFromUrl() { return 'en'; }
          export function warmReaderOcr() {}
          export function retryReaderRoute() {}
          window.zeroCalls = [];
          window.failOnce = {
            2: Object.assign(new Error('image down'), { code: 'IMAGE_UNAVAILABLE' }),
            5: Object.assign(new Error('ocr retry'), { code: 'OCR_RETRYABLE' }),
            9: Object.assign(new Error('rate limit'), { status: 429, retryAfter: 1 })
          };
          export async function translatePageOffline(src, opts) {
            const [i] = new Uint8Array(await src.slice(-1).arrayBuffer());
            window.zeroCalls.push({ i, fallback: !!opts.allowFallbackOcr });
            if (i === 0 && window.holdZeroPage) {
              window.holdZeroPage = false;
              await new Promise((resolve) => { window.releaseZeroPage = resolve; });
            }
            if (window.failOnce[i]) {
              const err = window.failOnce[i];
              delete window.failOnce[i];
              throw err;
            }
            return {
              bubbles: [{ id: 'b' + i, original: 'Line ' + i, thai: 'แปลหน้า ' + i, xmin: 20, ymin: 20, xmax: 300, ymax: 220 }],
              width: opts.decodedImage.naturalWidth,
              height: opts.decodedImage.naturalHeight
            };
          }
        `
      }));

      await page.goto(baseUrl);
      await page.evaluate(async () => {
        const db = await import('./js/db.js');
        const { createReaderEditor } = await import('./js/reader-editor.js');
        db.saveSettings({ readingMode: 'manga_ltr', autoTranslateAhead: false, wifiOnly: false, economy: false, translationMode: 'balanced' });
        const series = await db.saveSeries({ id: 'zero_skip', title: 'Zero Skip Test' });
        await db.saveChapter({ id: 'zs12', seriesId: series.id, title: 'Ch 12', pageCount: 12 });
        for (let i = 0; i < 12; i++) {
          const canvas = document.createElement('canvas');
          canvas.width = 200 + i;
          canvas.height = 300;
          canvas.getContext('2d').fillRect(0, 0, 200, 300);
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
          await db.savePage({ id: 'zs_' + i, chapterId: 'zs12', index: i, imageBlob: new Blob([blob, Uint8Array.of(i)], { type: 'image/png' }) });
        }
        window.zsReader = createReaderEditor({ showToast: () => {} });
        window.holdZeroPage = true;
        await window.zsReader.openChapter(series, await db.getChapter('zs12'));
      });

      await page.locator('#btnReaderRealtimeScan').click();
      await page.waitForFunction(() => !!window.releaseZeroPage);
      // Jump 0 -> 8 while page 0 is still running
      for (let k = 0; k < 8; k++) await page.locator('#btnReaderNextPage').click();
      await page.evaluate(() => window.releaseZeroPage());

      await eventually(
        () => page.evaluate(async () => {
          const db = await import('./js/db.js');
          const pages = await db.getPagesByChapter('zs12');
          return pages.filter((p) => p.translated).length === 12;
        }),
        25000
      );

      const resultA = await page.evaluate(async () => {
        const db = await import('./js/db.js');
        const pages = await db.getPagesByChapter('zs12');
        return {
          doneCount: pages.filter((p) => p.translated).length,
          firstTwo: window.zeroCalls.slice(0, 2).map((c) => c.i),
          remainingFailures: Object.keys(window.failOnce).length
        };
      });
      assert.equal(resultA.doneCount, 12);
      assert.deepEqual(resultA.firstTwo, [0, 8], 'Jumping 0->8 must prioritize visible page 8 before catching up 1..7');
      assert.equal(resultA.remainingFailures, 0);
      assert.deepEqual(errors, []);
      await page.close();
      console.log('PASS Test A: Reader realtime scan jumps 0->8, recovers IMAGE_UNAVAILABLE/OCR_RETRYABLE/429, and catches up 12/12 pages (0 skipped)');
    }

    // Test B: In-Page Browser translateAllImages — 6 images, images 2 and 4 throw transient errors on sweep 1 -> catch-up finishes 6/6
    {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true
      });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route(/^https:\/\/fonts\./, (r) => r.abort());
      await page.route('**/js/translator-offline.js', (r) => r.fulfill({
        contentType: 'text/javascript',
        body: `
          export function loadedTesseractLanguage() { return null; }
          export function inferLangFromUrl() { return 'en'; }
          export function warmReaderOcr() {}
          export function retryReaderRoute() { window.retryRouteCalls = (window.retryRouteCalls || 0) + 1; }
          export async function translatePageOffline(src, opts) {
            const w = opts.decodedImage.naturalWidth;
            window.txCalls = window.txCalls || [];
            window.txCalls.push({ w, fallback: !!opts.allowFallbackOcr, force: !!opts.force });
            if (w === 223 && !window.recoveredOcr) {
              if (opts.allowFallbackOcr) window.recoveredOcr = true;
              throw Object.assign(new Error('transient ocr'), { code: 'OCR_RETRYABLE' });
            }
            return {
              bubbles: [{ id: 'b' + w, original: 'Hello ' + w, thai: 'แปลภาพ ' + w, xmin: 40, ymin: 40, xmax: 180, ymax: 160 }],
              width: opts.decodedImage.naturalWidth,
              height: opts.decodedImage.naturalHeight
            };
          }
        `
      }));
      await page.goto(baseUrl);

      await page.evaluate(async () => {
        const db = await import('./js/db.js');
        db.saveSettings({ translationMode: 'balanced', economy: false });
        const realFetch = window.fetch.bind(window);
        const imgs = Array.from({ length: 6 }, (_, i) => `https://catchup.example/p${i + 1}.jpg`);
        const mkBlob = async (idx) => {
          const c = document.createElement('canvas');
          c.width = 220 + idx;
          c.height = 300;
          const ctx = c.getContext('2d');
          ctx.fillStyle = `rgb(${40 * idx}, 100, 180)`;
          ctx.fillRect(0, 0, c.width, c.height);
          return new Promise((r) => c.toBlob(r, 'image/jpeg'));
        };
        const blobs = {};
        for (let i = 0; i < 6; i++) blobs[imgs[i]] = await mkBlob(i);

        window.retryRouteCalls = 0;
        window.recoveredOcr = false;
        window.img2DownUntilPass = 4; // Fail all routes on sweep-1 attempts for p2.jpg so it enters transientFailed
        window.img2Attempts = 0;
        window.fetch = async (url, init) => {
          const s = String(url);
          if (s.includes('/browse?')) {
            return new Response(
              `<html><head><base href="https://catchup.example/"></head><body><main>Catchup</main>` +
              `<script data-mangax-bridge="1">` +
              `window.addEventListener("message",e=>{if(e.data.type==="mangax:collectForTranslate")parent.postMessage({type:"mangax:translatePayload",reqId:e.data.reqId,images:${JSON.stringify(imgs)},texts:[]},"*")});` +
              `window.parent.postMessage({type:"mangax:pageinfo",title:"Catchup Chapter",url:"https://catchup.example/ch/1",isChapterPage:true,images:${JSON.stringify(imgs)}},"*");` +
              `</script></body></html>`,
              { headers: { 'Content-Type': 'text/html' } }
            );
          }
          const isP2 = s.includes('p2.jpg') || s.includes(encodeURIComponent(imgs[1]));
          if (isP2) {
            window.img2Attempts++;
            if (window.img2Attempts <= 8 && window.retryRouteCalls === 0) {
              return new Response('down', { status: 503 });
            }
            return new Response(blobs[imgs[1]], { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
          }
          if (s.startsWith('https://catchup.example/p')) {
            return new Response(blobs[s], { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
          }
          if (s.includes('/image?') || s.includes('wsrv.nl') || s.includes('images.weserv.nl')) {
            const origUrl = new URL(s).searchParams.get('url');
            return new Response(blobs[origUrl], { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
          }
          return realFetch(url, init);
        };
      });

      await page.click('[data-tab="browser"]');
      await page.fill('#browserStartSearchInput', 'https://catchup.example/ch/1');
      await page.press('#browserStartSearchInput', 'Enter');
      await page.waitForFunction(() => document.getElementById('browserChapterBannerText').textContent.includes('พบตอนมังงะ'));
      await page.click('#btnBrowserTranslatePage');

      await eventually(
        () => page.evaluate(() => document.getElementById('btnBrowserTranslateBanner')?.textContent?.includes('ต้นฉบับ')),
        25000
      );

      const resultB = await page.evaluate(async () => {
        const db = await import('./js/db.js');
        const saved = await db.findSavedChapter('https://catchup.example/ch/1');
        const pages = saved ? await db.getPagesByChapter(saved.chapter.id) : [];
        return {
          bannerText: document.getElementById('browserChapterBannerText').textContent,
          total: pages.length,
          translated: pages.filter((p) => p.translated).length,
          retryRouteCalls: window.retryRouteCalls,
          recoveredOcr: window.recoveredOcr,
          img2Attempts: window.img2Attempts
        };
      });
      assert.equal(resultB.total, 6);
      assert.equal(resultB.translated, 6, `Expected 6/6 images translated via catch-up sweeps, got ${JSON.stringify(resultB)}`);
      assert.ok(resultB.retryRouteCalls >= 1, 'Expected catch-up sweep to call retryReaderRoute');
      assert.equal(resultB.recoveredOcr, true, 'Expected OCR_RETRYABLE image to recover on catch-up');
      assert.deepEqual(errors, []);
      await page.close();
      console.log('PASS Test B: In-Page Browser recovers transient image/OCR failures via catch-up sweeps and completes 6/6 images (0 skipped)');
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
