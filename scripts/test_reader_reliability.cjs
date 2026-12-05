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
      const db = await import(new URL('js/db.js', location.href));
      const { createReaderEditor } = await import(new URL('js/reader-editor.js', location.href));
      db.saveSettings({ ghToken: 'fixture-not-a-real-token', readingMode: 'manga_ltr' });
      window.toasts = [];
      window.chapters = {};
      window.db = db;
      const series = await db.saveSeries({ id: 'fixture', title: 'Fixture' });
      for (const [id, pageCount] of [['A', 3], ['B', 2]]) {
        window.chapters[id] = await db.saveChapter({ id, seriesId: series.id, title: id, pageCount });
        for (let i = 0; i < pageCount; i++) {
          await db.savePage({ id: id + i, chapterId: id, index: i,
            imageUrl: new URL('assets/demo_page_1.jpg?' + id + i, location.href).href });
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
    await page.waitForFunction(() => window.toasts.some(m => m.includes('เสร็จแล้ว 1/3')));
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPagesByChapter('A')).map(p => p.translated)), [true, false, false]);
    assert.match(await page.locator('#readerSubtitle').textContent(), /1\/3/);

    await button.click();
    const retry = await waitForRequest(2);
    assert.deepEqual(JSON.parse(jobInputs[2].images).map(url => url.split('?')[1]), ['A1', 'A2']);
    await pendingReplies.get(retry)([{ index: 0, ok: true, bubbles: [bubble] }, { index: 1, ok: true, bubbles: [bubble] }]);
    await page.waitForFunction(() => window.toasts.some(m => m.includes('แปลครบ 3 หน้า')));
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPagesByChapter('A')).map(p => p.translated)), [true, true, true]);
    assert.deepEqual(errors, []);
    await page.evaluate(async () => {
      for (const persisted of await window.db.getPagesByChapter('B')) {
        await window.db.savePage({ ...persisted, translated: false, bubbles: [] });
      }
      await window.openFixtureChapter('B');
    });
    await button.click();
    const review = await waitForRequest(3);
    await pendingReplies.get(review)([
      { index: 0, ok: true, bubbles: [], outcome: 'no_dialogue' },
      { index: 1, ok: true, bubbles: [] },
    ]);
    await page.waitForFunction(() => window.toasts.some(m => m.includes('เสร็จแล้ว 1/2')));
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPagesByChapter('B')).map(p =>
      [p.translated, p.translationOutcome, p.bubbles.length])), [[true, 'no_dialogue', 0], [false, null, 0]]);
    assert.match(await page.locator('#pgStatus_0').textContent(), /ไม่มีบทพูด/);

    const importPage = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block'
    });
    const appUrl = process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/';
    const imageOrigin = 'https://fixture-images.test';
    const chapterUrl = 'https://fixture-chapter.test/chapter/42';
    const requestedImages = [];
    await importPage.route(/^https:\/\/fonts\./, route => route.abort());
    await importPage.route('https://**.workers.dev/extract?*', route => route.fulfill({
      status: 503, json: { error: 'temporarily unavailable' }, headers: { 'Access-Control-Allow-Origin': '*' }
    }));
    await importPage.route(chapterUrl, route => route.fulfill({
      contentType: 'text/html', headers: { 'Access-Control-Allow-Origin': '*' },
      body: `<title>Fixture chapter 42</title><img src="${imageOrigin}/other.jpg"><div class="reading-content">
        <div><img src="/loading.gif" data-src="${imageOrigin}/page-1.jpg"></div>
        <div><img data-src="${imageOrigin}/page-2.jpg"></div>
        <div><img data-src="${imageOrigin}/page-3.jpg"></div>
      </div>`
    }));
    await importPage.route(imageOrigin + '/**', async route => {
      requestedImages.push(route.request().url());
      return route.fulfill({ path: 'web_app/assets/demo_page_1.jpg', headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await importPage.goto(appUrl);
    await importPage.locator('#homeUrlInput').fill(chapterUrl);
    await importPage.locator('#btnFetchUrl').click();
    await importPage.waitForFunction(() => document.querySelector('#readerSubtitle').textContent.includes('0/3'));
    const savedChapter = await importPage.evaluate(async () => {
      const db = await import(new URL('js/db.js', location.href));
      const series = (await db.getAllSeries()).find(s => s.title === 'Fixture chapter 42');
      const chapter = await db.getChapter(series.lastChapterId);
      const pages = await db.getPagesByChapter(chapter.id);
      return { ordered: pages.map(p => p.imageUrl), translated: pages.some(p => p.translated) };
    });
    assert.deepEqual(savedChapter.ordered, [1, 2, 3].map(i => `${imageOrigin}/page-${i}.jpg`));
    assert.equal(savedChapter.translated, false);
    assert.ok(requestedImages.some(url => url.endsWith('/page-1.jpg')));
    const fullPage = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block'
    });
    await fullPage.route(/^https:\/\/fonts\./, route => route.abort());
    await fullPage.route('**/js/app.js', route => route.fulfill({contentType:'text/javascript', body:''}));
    await fullPage.route('**/js/translator-offline.js', route => route.fulfill({contentType:'text/javascript',body:`
      export function inferLangFromUrl(){return 'en'}
      window.attempts=[]; window.resumedDraft=false;
      export async function translatePageOffline(src,opts) {
        const n=window.attempts.length;
        const page=n<21?n:n-21;
        window.attempts.push(page);
        const bubble={id:'fixture'+page,xmin:10,ymin:10,xmax:300,ymax:300,thai:'คำแปลภาษาไทย '+page};
        if(n===0) return {bubbles:[bubble],draft:{version:'fixture',ready:[bubble],missing:[{id:'pending',original:'Hello'}]}};
        if(n<6) throw Object.assign(new Error('HTTP 503'),{status:503});
        if(n===27 || n===29) return {bubbles:[],outcome:'no_dialogue'};
        if(n===28) return {bubbles:[]};
        if(n===21) window.resumedDraft=opts.resume?.missing[0].id==='pending';
        return {bubbles:[bubble]};
      }
    `}));
    await fullPage.goto(appUrl);
    await fullPage.evaluate(async()=>{
      const db=await import(new URL('js/db.js',location.href));
      const {createReaderEditor}=await import(new URL('js/reader-editor.js',location.href));
      db.saveSettings({readingMode:'manga_ltr',autoTranslateAhead:false});
      const series=await db.saveSeries({id:'whole',title:'Whole'});
      const chapter=await db.saveChapter({id:'whole',seriesId:series.id,pageCount:21});
      for(let i=0;i<21;i++) await db.savePage({id:'p'+i,chapterId:chapter.id,index:i,imageUrl:new URL('assets/demo_page_1.jpg?page='+i,location.href).href});
      const reader=createReaderEditor({showToast:()=>{}});
      window.openSmartFixture = () => reader.openChapter(series,chapter);
      await window.openSmartFixture();
    });
    await fullPage.locator('#btnReaderTranslateAll').click();
    await fullPage.waitForFunction(()=>document.querySelector('#readerSubtitle').textContent.includes('21/21'));
    const coverage=await fullPage.evaluate(async()=>{
      const db=await import(new URL('js/db.js',location.href));
      return {attempts:window.attempts,resumedDraft:window.resumedDraft,pages:(await db.getPagesByChapter('whole')).map(p=>[p.id,p.translated,p.bubbles[0]?.id,p.translationDraft])};
    });
    assert.deepEqual(coverage.attempts,[...Array.from({length:21},(_,i)=>i),0,1,2,3,4,5]);
    assert.equal(coverage.resumedDraft,true);
    assert.deepEqual(coverage.pages,Array.from({length:21},(_,i)=>['p'+i,true,'fixture'+i,null]));
    await fullPage.evaluate(async()=>{
      const db=await import(new URL('js/db.js',location.href));
      const a=await db.getPage('p0'), b=await db.getPage('p1'), c=await db.getPage('p2');
      await db.savePage({ ...a, bubbles:[{ ...a.bubbles[0], thai:'ข้อความปลอมบนปก' }] });
      await db.savePage({ ...b, translated:false, bubbles:[], translationOutcome:null });
      await db.savePage({ ...c, manuallyEdited:true });
      db.saveSettings({ readingMode:'webtoon' });
      await window.openSmartFixture();
    });
    await fullPage.locator('[data-action="translate"][data-idx="0"]').click();
    await fullPage.waitForFunction(() => /ไม่มีบทพูด/.test(document.querySelector('#pgStatus_0').textContent));
    await fullPage.locator('[data-action="translate"][data-idx="1"]').click();
    await fullPage.waitForFunction(() => /ไม่พบคำแปล/.test(document.querySelector('#pgStatus_1').textContent));
    await fullPage.locator('[data-action="translate"][data-idx="2"]').click();
    await fullPage.waitForFunction(() => /คงคำแปลเดิม/.test(document.querySelector('#pgStatus_2').textContent));
    const afterReview=await fullPage.evaluate(async()=>{
      const db=await import(new URL('js/db.js',location.href));
      return (await db.getPagesByChapter('whole')).slice(0,3).map(p=>[p.translated,p.translationOutcome,p.bubbles.length]);
    });
    assert.deepEqual(afterReview, [[true,'no_dialogue',0],[false,null,0],[true,'translated',1]]);
    await fullPage.evaluate(() => window.openSmartFixture());
    assert.match(await fullPage.locator('#pgStatus_0').textContent(),/ไม่มีบทพูด/);
    await fullPage.locator('[data-action="edit"][data-idx="1"]').click();
    fullPage.once('dialog',d=>d.dismiss());
    await fullPage.locator('#btnEdMarkSilent').click();
    assert.equal(await fullPage.evaluate(async()=> (await (await import('/js/db.js')).getPage('p1')).translated),false);
    fullPage.once('dialog',d=>d.accept());
    await fullPage.locator('#btnEdMarkSilent').click();
    await fullPage.waitForFunction(()=>/ไม่มีบทพูด/.test(document.querySelector('#pgStatus_1').textContent));
    assert.equal(await fullPage.evaluate(async()=> (await (await import('/js/db.js')).getPage('p1')).engineUsed),'manual_review');
    console.log('PASS: verified silence clears stale automatic overlay; empty OCR stays unresolved; manual edits survive');
    console.log('PASS: 21-page UI queue survives six consecutive transient page failures and recovers all 21');
    console.log('PASS: pasted cross-origin chapter; Worker unavailable; all three nested lazy images in order; no automatic translation');
    console.log('PASS: mobile viewport; chapter switch, partial results, retry only missing pages, and IndexedDB persistence');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
