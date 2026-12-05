/** Run against a local server serving web_app; requires Playwright and Chromium. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      serviceWorkers: 'block'
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/js/app.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.route(/^https:\/\/fonts\./, route => route.abort());
    const jobInputs = [];
    const pendingReplies = new Map();
    await page.route('https://api.github.com/**', async route => {
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (route.request().method() === 'POST') {
        jobInputs.push(route.request().postDataJSON().inputs);
        return route.fulfill({ status: 204, headers });
      }
      const id = new URL(route.request().url()).pathname.match(/results\/(.+)\.json$/)[1];
      return new Promise(resolve => {
        pendingReplies.set(id, async pages => {
          try { await route.fulfill({ json: { job: id, pages }, headers }); } catch { /* request aborted on switch */ }
          resolve();
        });
      });
    });
    await page.addInitScript(() => {
      const set = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) => set(fn, ms === 8000 ? 10 : ms, ...args);
    });
    await page.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await page.evaluate(async () => {
      const db = await import('/js/db.js');
      const { createReaderEditor } = await import('/js/reader-editor.js');
      db.saveSettings({ ghToken: 'fixture-not-a-real-token', readingMode: 'manga_ltr' });
      window.toasts = [];
      window.chapters = {};
      window.db = db;
      const series = await db.saveSeries({ id: 'fixture', title: 'Fixture' });
      for (const [id, pageCount] of [['A', 3], ['B', 2]]) {
        window.chapters[id] = await db.saveChapter({ id, seriesId: series.id, title: id, pageCount });
        for (let i = 0; i < pageCount; i++) {
          await db.savePage({ id: id + i, chapterId: id, index: i,
            imageUrl: location.origin + '/assets/demo_page_1.jpg?' + id + i });
        }
      }
      const reader = createReaderEditor({ showToast: message => window.toasts.push(message) });
      window.openFixtureChapter = id => reader.openChapter(series, window.chapters[id]);
      await window.openFixtureChapter('A');
    });
    const button = page.getByRole('button', { name: '☁️ แปลบนคลาวด์ฟรี', exact: true });
    const bubble = { id: 'b', xmin: 50, ymin: 50, xmax: 250, ymax: 200, thai: 'เจอกันพรุ่งนี้' };
    const waitForRequest = async n => {
      for (let attempts = 0; attempts < 150; attempts++) {
        const job = jobInputs[n]?.job_id;
        if (pendingReplies.has(job)) return job;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('Cloud request missing: ' + n);
    };

    await button.click();
    const old = await waitForRequest(0);
    await page.evaluate(() => window.openFixtureChapter('B'));
    await pendingReplies.get(old)([{ index: 0, ok: true, bubbles: [bubble] }]);
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPagesByChapter('B')).map(p => p.translated)), [false, false]);
    assert.deepEqual(await page.evaluate(() => window.toasts), []);
    await page.evaluate(() => window.openFixtureChapter('A'));

    await button.click();
    const partial = await waitForRequest(1);
    await pendingReplies.get(partial)([{ index: 0, ok: true, bubbles: [bubble] }, { index: 1, ok: false }]);
    await page.waitForFunction(() => window.toasts.some(m => m.includes('แปลได้ 1/3')));
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPagesByChapter('A')).map(p => p.translated)), [true, false, false]);
    assert.match(await page.locator('#readerSubtitle').textContent(), /1\/3/);

    await button.click();
    const retry = await waitForRequest(2);
    assert.deepEqual(JSON.parse(jobInputs[2].images).map(url => url.split('?')[1]), ['A1', 'A2']);
    await pendingReplies.get(retry)([{ index: 0, ok: true, bubbles: [bubble] }, { index: 1, ok: true, bubbles: [bubble] }]);
    await page.waitForFunction(() => window.toasts.some(m => m.includes('แปลครบ 3 หน้า')));
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPagesByChapter('A')).map(p => p.translated)), [true, true, true]);
    assert.deepEqual(errors, []);
    console.log('PASS: mobile viewport; chapter switch, partial results, retry only missing pages, and IndexedDB persistence');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
