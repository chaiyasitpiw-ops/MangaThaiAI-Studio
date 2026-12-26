const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox']
  });
  try {
    const p = await browser.newPage({
      viewport: { width: 375, height: 812 },
      serviceWorkers: 'block',
      hasTouch: true,
      isMobile: true
    });
    p.setDefaultTimeout(35000);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.route('https://**', (r) => r.abort());
    await p.route('**/extract?**', (r) =>
      r.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' },
        json: {
          title: 'Next',
          images: ['https://books.invalid/a.jpg'],
          nextChapterUrl: 'https://books.invalid/4'
        }
      })
    );
    await p.route('https://books.invalid/a.jpg', (r) =>
      r.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, path: 'web_app/assets/demo_page_1.jpg' })
    );
    await p.route('**/image?**', (r) =>
      r.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, path: 'web_app/assets/demo_page_1.jpg' })
    );
    await p.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await p.evaluate(async () => {
      const db = await import('./js/db.js');
      await db.saveSeries({ id: 'series', title: 'Test', favorite: true });
      await db.saveChapter({
        id: 'c',
        seriesId: 'series',
        sourceUrl: 'https://books.invalid/3',
        pageCount: 1
      });
      await db.savePage({ id: 'p', index: 0, chapterId: 'c', imageUrl: 'https://books.invalid/a.jpg' });
    });
    await p.click('[data-tab=settings]');
    await p.click('#costPanel > summary');
    if (await p.locator('#requestPrice').count()) throw Error('metered settings visible');
    await p.check('#autoDownload');
    await p.click('#saveAutomation');
    await p.click('[data-tab=library]');
    await p.click('#checkUpdates');
    await p.waitForFunction(() =>
      document.getElementById('updateResults').textContent.includes('ดาวน์โหลดแล้ว')
    );
    await p.getByText('สำรองและกู้คืนคลัง', { exact: true }).click();
    await p.check('#autoBackup');
    await p.waitForFunction(async () =>
      (await (await import('./js/vault.js')).listArchive()).some((r) => r.kind === 'auto')
    );
    await p.click('#carePanel > summary');
    await p.click('#inspectLibrary');
    await p.waitForFunction(() => document.getElementById('healthResults').textContent.includes('MB'));
    console.log('STATS', await p.innerText('#healthResults'));
    await p.click('#repairLibrary');
    await p.waitForFunction(() =>
      document.getElementById('healthResults').textContent.includes('ไม่มีภาพในเครื่อง 0 หน้า')
    );
    await p.fill('#backupPassword', 'test-secret-42');
    const [download] = await Promise.all([p.waitForEvent('download'), p.click('#exportLibrary')]);
    await p.fill('#backupPassword', 'test-secret-42');
    await p.setInputFiles('#backupFile', await download.path());
    await p.waitForSelector('#restoreConfirm', { state: 'visible' });
    await p.click('#restoreConfirm');
    await p.waitForSelector('#restoreConfirm', { state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log(
      'PASS mobile UI settings, favorite download, auto-backup, health, repair and password export/import'
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
