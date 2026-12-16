const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block'
    });
    page.setDefaultTimeout(20000);
    async function waitForStorage(test, arg) {
      const deadline = Date.now() + 15000;
      do {
        if (await page.evaluate(test, arg)) return;
        await new Promise((resolve) => setTimeout(resolve, 80));
      } while (Date.now() < deadline);
      throw Error('Timed out waiting for IndexedDB: ' + test);
    }
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on('dialog', (d) => d.accept());
    await page.route(/^https:\/\//, (r) => r.abort());
    await page.route('**/js/translator-offline.js', (r) =>
      r.fulfill({
        contentType: 'text/javascript',
        body: `
      export function inferLangFromUrl(){return 'en'}
      export function loadedTesseractLanguage(){return ''}
      window.attempts=[];
      export async function translatePageOffline(src,opts){
        attempts.push(opts);
        if(opts.chapterTitle==='blank')return {bubbles:[]};
        return {bubbles:[{id:'b',xmin:50,ymin:30,xmax:290,ymax:140,original:'Hi',thai:'สวัสดี'}]};
      }`
      })
    );
    await page.route('https://generativelanguage.googleapis.com/**', (r) =>
      r.fulfill({
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        json: {
          candidates: [
            {
              content: { parts: [{ text: JSON.stringify({ changes: [{ index: 0, thai: 'ยินดีที่ได้พบ' }] }) }] }
            }
          ]
        }
      })
    );
    await page.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await page.evaluate(async () => {
      const db = (window.db = await import('./js/db.js'));
      const books = (window.books = await import('./js/books.js'));
      const file = new File([await (await fetch('./assets/demo_page_1.jpg')).blob()], 'a.jpg', {
        type: 'image/jpeg'
      });
      window.file = file;
      db.saveSettings({ geminiApiKey: 'test-secret', readingMode: 'manga_ltr', learnEdits: true });
      const { series, chapter } = await books.importBook([file], 'หนังสือ', () => {});
      await db.saveGlossaryEntry({ source: 'a', target: 'ก' });
      await db.saveGlossaryEntry({ seriesId: series.id, source: 'b', target: 'ข' });
      const {exportLibrary,readLibraryBackup,restoreLibrary}=await import('./js/library-backup.js');
      const archive = await exportLibrary();
      if ((await archive.text()).includes('test-secret')) throw Error('leaked settings');
      await db.deleteSeries(series.id);
      const glossary = await db.getGlossary();
      if (glossary.length !== 1 || glossary[0].source !== 'a') throw Error('global deleted');
      await db.clearAllData();
      const content=await readLibraryBackup(archive);
      if (await restoreLibrary(content)!==1 || await restoreLibrary(content)!==0) throw Error('restore count');
      if ((await db.getPagesByChapter(chapter.id))[0].imageBlob.size !== file.size) throw Error('image lost');
      if ((await db.getGlossary()).length !== 2) throw Error('glossary lost');
      for (const format of ['cbz', 'zip', 'pdf']) {
        const book = await books.exportBook(chapter, format, () => {});
        const copy = await books.importBook([new File([book], 'x.' + format)], format, () => {});
        if (copy.chapter.pageCount !== 1) throw Error('round trip failed ' + format);
        await db.deleteSeries(copy.series.id);
      }
      const second = await books.importBook([file], 'second', () => {}, series);
      const third = await books.importBook([file], 'blank', () => {}, series);
      const [legacy] = await db.getPagesByChapter(third.chapter.id);
      await db.savePage({...legacy, translated: true, engineUsed: 'smart_auto', ocrVersion: 3});
      window.ids = [chapter.id, second.chapter.id, third.chapter.id];
      window.series = series;
    });
    console.log('PASS glossary, atomic restore and CBZ/ZIP/PDF round trips');
    await page.click('[data-tab="library"]');
    await page.locator('[data-act="series"]').first().click();
    await page.locator('#favorite').evaluate((input) => (input.closest('details').open = true));
    await page.check('#favorite');
    await page.fill('#memory', 'จินอูพูดสั้น');
    await page.fill('#category', 'แฟนตาซี');
    await page.click('#saveProfile');
    await waitForStorage(async () => (await db.getSeries(series.id)).favorite);
    await page.locator('#favorite').evaluate((input) => (input.closest('details').open = false));
    await page
      .locator('#seriesChaptersList input')
      .evaluateAll((list) => list.forEach((i) => (i.checked = true)));
    await page.click('#translateSelected');
    await page.waitForFunction(() => attempts.length === 4);
    assert.deepEqual(await page.evaluate(() => attempts.map((a) => a.chapterTitle)), [
      'ตอนที่ 1',
      'second',
      'blank',
      'blank'
    ]);
    assert.equal(await page.evaluate(() => attempts[1].memory), 'จินอูพูดสั้น');
    assert.ok(await page.evaluate(() => attempts[1].prevContext[0].includes('สวัสดี')));
    await waitForStorage(async () => (await db.getPagesByChapter(ids[2]))[0].reviewEmpty);
    assert.equal(await page.evaluate(async () => (await db.getChapter(ids[2])).translatedCount), 0);
    await page.click('#readerProgressStrip');
    await page.getByText('ยืนยันไม่มีบทพูด', { exact: true }).click();
    await waitForStorage(async () => (await db.getChapter(ids[2])).translatedCount === 1);
    await page.click('#btnCloseReaderStatusSheet');
    await page.click('#btnReaderClose');
    await page.locator('#searchDialog').evaluate((form) => (form.closest('details').open = true));
    await page.fill('#dialogQuery', 'สวัสดี');
    await page.click('#searchDialog button');
    await page.locator('#dialogResults button').first().click();
    await page.click('#readerProgressStrip');
    await page.click('#comparePage');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#comparison img')].every((i) => i.naturalWidth > 0)
    );
    await page.click('#closeCompare');
    await page.click('#btnCloseReaderStatusSheet');
    await page.locator('#btnReaderEditPage').evaluate((b) => b.click());
    await page.click('#reviewAI');
    await page.waitForFunction(() => document.getElementById('edBubbleText').value === 'ยินดีที่ได้พบ');
    await page.click('#undoEdit');
    assert.equal(await page.inputValue('#edBubbleText'), 'สวัสดี');
    await page.fill('#edBubbleText', 'หวัดดี');
    await page.click('#undoEdit');
    assert.equal(await page.inputValue('#edBubbleText'), 'สวัสดี');
    await page.click('#redoEdit');
    assert.equal(await page.inputValue('#edBubbleText'), 'หวัดดี');
    await page.click('#btnEditorSave');
    await waitForStorage(async () => (await db.getSeries(series.id)).corrections[0]?.target === 'หวัดดี');
    await page.click('#btnReaderClose');
    await page.locator('#syncUrl').evaluate((input) => (input.closest('details').open = true));
    const id = await page.evaluate(() => ids[0]);
    const at = Date.now() + 3000;
    const upload = page.waitForRequest(
      (req) => req.method() === 'PUT' && req.url() === 'https://sync.invalid/progress.json'
    );
    await page.route('https://sync.invalid/progress.json', (r) => {
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': 'GET,PUT'
      };

      return r.fulfill({ headers, json: { format: 'hanru-progress-1', positions: { [id]: { page: 0, at } } } });
    });
    await page.fill('#syncUrl', 'https://sync.invalid/progress.json');
    await page.click('#syncProgress');
    await waitForStorage(async (at) => (await db.getChapter(ids[0])).readAt === at, at);
    const uploaded = (await upload).postDataJSON();
    assert.equal(uploaded.positions[id].at, at);
    assert.ok(Object.keys(uploaded.positions).length >= 2);
    assert.ok(!JSON.stringify(uploaded).includes('test-secret'));
    assert.ok(!JSON.stringify(uploaded).includes('หวัดดี'));
    await page.route('https://cdn.jsdelivr.net/**/ort.min.js', (r) =>
      r.fulfill({
        contentType: 'text/javascript',
        body: `self.ort={
        env:{wasm:{}},Tensor:class{constructor(type,data,dims){this.dims=dims}},
        InferenceSession:{create:async()=>({inputNames:['x'],outputNames:['out'],
          run:async({x})=>({out:{dims:[1,1,3],data:new Float32Array(x.dims[2]*x.dims[3])}})})}
      };`
      })
    );
    await page.route('https://huggingface.co/**', (r) =>
      r.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, body: 'a' })
    );
    const language = await page.evaluate(async () => {
      const { scanPage, workerLanguage, releaseOcrWorker } = await import('./js/ocr-dispatch.js');
      const { loadImageElement } = await import('./js/canvas-renderer.js');
      await scanPage(await loadImageElement(file), { langKey: 'jp' });
      const lang = workerLanguage();
      releaseOcrWorker();
      return lang;
    });
    assert.equal(language, 'jp');
    await page.evaluate(async () => {
      const { storyMemory } = await import('./js/reader-tools.js');
      const stored = await db.getSeries(series.id);
      if (!storyMemory(stored, true).includes('หวัดดี') || storyMemory(stored, false).includes('หวัดดี'))
        throw Error('Learning toggle');
      const ch = await db.getChapter(ids[2]);
      await db.saveChapter({ ...ch, sourceUrl: 'https://books.invalid/3' });
    });
    await page.route('**/extract?**', (route) =>
      route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: { images: ['https://books.invalid/a.jpg'], nextChapterUrl: 'https://books.invalid/4' }
      })
    );
    await page.click('#checkUpdates');
    await page.locator('#updateResults button').waitFor();
    console.log('PASS worker OCR, profile memory, opt-out and favorite alerts');
    assert.deepEqual(errors, []);
    console.log('PASS mocked Gemini review and progress sync');
    console.log(
      'PASS chapter queue, cross-chapter context, blank review, search, compare, undo/redo and learning'
    );
  } finally {
    await browser.close();
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
