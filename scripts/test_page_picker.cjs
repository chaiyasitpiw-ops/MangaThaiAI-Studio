// Serve web_app on port 4189. All images, chapters and library data are synthetic.
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

async function seed(page) {
  await page.evaluate(async () => {
    const db = await import('./js/db.js');
    db.saveSettings({ autoTranslateAhead: false, autoHideReaderBars: false, readingMode: 'manga_rtl' });
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 1800;
    const g = c.getContext('2d');
    g.fillStyle = '#fff5dc';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#425972';
    for (let y = 8; y < c.height; y += 300) g.fillRect(8, y, 384, 280);
    const imageBlob = await new Promise(resolve => c.toBlob(resolve));
    for (const [id, title, category, tone] of [
      ['a','คำสัญญาที่ปลายฟ้า','วันหยุด','mystery'],
      ['b','ขนมปัง','วันหยุด','cooking'],
      ['c','สายลับ','สืบสวน','mystery'],
      ['d','ชั้นส่วนตัว','หมวดลับ','sports']
    ]) {
      const count = id === 'a' ? 7 : 1;
      await db.saveSeries({ id, title, category, tone, privateShelf: id === 'd', favorite: id === 'a',
        readingStatus: id === 'c' ? 'finished' : 'reading', lastChapterId: id, lastReadAt: id === 'a' ? Date.now() : 1 });
      await db.saveChapter({ id, seriesId: id, title: 'ตอนที่ 1', pageCount: count,
        lastPageIndex: id === 'a' ? 3 : 0 });
      for (let i = 0; i < count; i++) {
        // Page 6, like some remote imports, has no saved dimensions yet.
        await db.savePage({ id: id + i, chapterId: id, index: i, imageBlob,
          width: i === 5 ? 0 : c.width, height: i === 5 ? 0 : c.height });
      }
    }
  });
  await page.reload();
}

async function run(browser, mobile) {
  const p = await browser.newPage({ serviceWorkers: 'block', isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? {width:320,height:700} : {width:1280,height:800} });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.setDefaultTimeout(15000);
  await p.route('https://**', r => r.abort());
  await p.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
  await seed(p);
  const click = selector => mobile ? p.tap(selector) : p.click(selector);
  const expectPage = async n => {
    await p.waitForFunction(n => {
      const canvas = document.getElementById('readerCanvas_' + (n-1));
      const rect = canvas?.getBoundingClientRect();
      return canvas?.dataset.painted === '1' && rect.top < innerHeight/2 && rect.bottom > innerHeight/2 &&
        document.getElementById('readerSubtitle').textContent.startsWith('หน้า ' + n + '/');
    }, n);
  };
  const mode = async value => {
    await click('#btnReaderDrawerToggle');
    await p.selectOption('#readerModeSelect', value);
    await click('#btnReaderDrawerToggle');
  };
  const open = () => click('#openPagePicker');
  await click('#btnHeroResume');
  await expectPage(4);
  const nextOnLeft = () => p.evaluate(() => document.getElementById('btnReaderNextPage').getBoundingClientRect().left
    < document.getElementById('btnReaderPrevPage').getBoundingClientRect().left);
  assert.equal(await nextOnLeft(), true);
  await open();
  assert.equal(await p.locator('#pageRange').evaluate(el => getComputedStyle(el).direction), 'rtl');
  assert.ok(await p.locator('#pagePicker').evaluate(el => el.scrollWidth <= el.clientWidth));
  await click('#lastPage');
  assert.equal(await p.inputValue('#pageNumber'), '7');
  await click('#firstPage');
  assert.equal(await p.inputValue('#pageNumber'), '1');
  await p.focus('#pageRange');
  await p.keyboard.press('ArrowLeft');
  assert.equal(await p.inputValue('#pageNumber'), '2');
  await expectPage(4);
  for (const bad of ['', '0', '-1', '1.5', '8', '1e0']) {
    await p.fill('#pageNumber',bad);
    await click('#pagePicker button[type=submit]');
    assert.ok(await p.isVisible('#pageNumberError'));
  }
  await p.fill('#pageNumber','๖');
  await p.press('#pageNumber','Enter');
  await expectPage(6);
  await open();
  await click('#returnToPage');
  await expectPage(4);
  await p.keyboard.press('ArrowLeft');
  await expectPage(5);
  await p.keyboard.press('ArrowRight');
  await expectPage(4);
  await p.evaluate(() => document.getElementById('readerStage').scrollTop = 600);
  await mode('webtoon');
  await expectPage(4);
  const scroll = () => p.locator('#readerStage').evaluate(el => el.scrollTop);
  const before = await scroll();
  await p.keyboard.press('g');
  await p.fill('#pageNumber','２');
  await p.keyboard.press('Enter');
  await expectPage(2);
  await open();
  await click('#returnToPage');
  await expectPage(4);
  assert.ok(Math.abs(before - await scroll()) <= 2);
  await mode('manga_ltr');
  assert.equal(await nextOnLeft(), false);
  await expectPage(4);
  assert.ok(Math.abs(600 - await scroll()) < 5);
  await p.keyboard.press('ArrowRight');
  await expectPage(5);
  assert.equal(await scroll(), 0);
  await open();
  await p.keyboard.press('Escape');
  assert.equal(await p.isVisible('#pagePicker'), false);
  await mode('webtoon');
  await expectPage(5);
  // Bring the next image into lazy-loading range without changing the active page.
  await p.evaluate(() => {
    const next = document.querySelector('[data-page-index="5"]');
    document.getElementById('readerStage').scrollTop = next.offsetTop - innerHeight;
  });
  await p.waitForSelector('#readerCanvas_5[data-painted="1"]');
  // The debounce has no time to run before the reader closes.
  await p.evaluate(() => {
    const card = document.querySelector('[data-page-index="5"]');
    document.getElementById('readerStage').scrollTop = card.offsetTop + card.clientHeight * 0.35;
    document.getElementById('btnReaderClose').click();
  });
  await p.waitForFunction(async () => {
    const ch = await (await import('./js/db.js')).getChapter('a');
    return ch.lastPageIndex === 5 && Math.abs(ch.pageOffset - 0.35) < 0.01;
  });
  await p.reload();
  await click('#btnHeroResume');
  await expectPage(6);
  const restored = await p.locator('[data-page-index="5"]').evaluate(el => -el.getBoundingClientRect().top/el.clientHeight);
  assert.ok(Math.abs(restored - 0.35) < 0.01, 'restored offset ' + restored);
  await open();
  assert.equal(await p.isVisible('#returnToPage'),false);
  await click('#closePagePicker');
  await p.emulateMedia({ reducedMotion: 'reduce' });
  const from = await scroll();
  await p.keyboard.press('ArrowRight');
  const visibleHeight = await p.evaluate(() => innerHeight - document.querySelector('.reader-top').offsetHeight
    - document.querySelector('.reader-bottom').offsetHeight);
  const delta = await scroll() - from;
  assert.ok(delta > 0 && delta < visibleHeight, 'one webtoon step must overlap the previous view');
  await click('#readerMore summary');
  await p.keyboard.press('g');
  assert.equal(await p.isVisible('#pagePicker'),false);
  await p.keyboard.press('Escape');
  await click('#btnReaderClose');
  await click('[data-tab=library]');
  await p.waitForSelector('#libraryGenre');
  assert.doesNotMatch(await p.textContent('#libraryGenre'),/หมวดลับ|กีฬา/);
  await p.selectOption('#libraryGenre','tone:mystery');
  assert.equal(await p.locator('.archive-chapter-card').count(), 2);
  await p.selectOption('#readingFilter','finished');
  assert.equal(await p.textContent('[data-cnt=all]'), '1');
  await click('[data-lib-view=series]');
  assert.equal(await p.locator('.bookshelf-card').count(), 1);
  await p.selectOption('#readingFilter','');
  await p.selectOption('#libraryGenre','category:วันหยุด');
  assert.equal(await p.locator('.bookshelf-card').count(), 2);
  await p.fill('#librarySearchInput','ขนม');
  assert.equal(await p.locator('.bookshelf-card').count(), 1);
  await click('#favoritesOnly');
  await click('#libraryGrid .empty-state button');
  assert.equal(await p.locator('.bookshelf-card').count(), 3);
  assert.equal(await p.isChecked('#favoritesOnly'), false);
  assert.equal(await p.inputValue('#libraryGenre'), '');
  await click('[data-lib-view=chapters]');
  await p.selectOption('#libraryGenre','tone:cooking');
  await click('#libraryChapterList [data-act=read]');
  await expectPage(1);
  await open();
  assert.equal(await p.getAttribute('#pageRange','max'), '1');
  assert.equal(await p.isVisible('#returnToPage'),false);
  await click('#pagePicker button[type=submit]');
  await expectPage(1);
  assert.deepEqual(errors, []);
  console.log('PASS',mobile ? 'touch 320px':'desktop 1280px','navigation, position, shelf filtering, private exclusions');
  await p.close();
}

(async () => {
  const browser = process.env.TEST_BROWSER === 'webkit' ? await webkit.launch() :
    await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  try {
    await run(browser,true);
    await run(browser,false);
  } finally {
    await browser.close();
  }
})().catch(err => {console.error(err);process.exitCode=1;});
