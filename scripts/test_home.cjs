// Serve web_app on localhost:4189. All reading data is synthetic.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: {width: 1366, height: 850} });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://**', route => route.abort());
    await page.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await page.waitForSelector('#recentCoverRail .empty-state');
    await page.click('.scenery button:first-child');
    await page.waitForSelector('[data-scenery="comic"]');
    await page.click('[data-scene="moonlight"]');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.evaluate(async () => {
      const db = await import('./js/db.js');
      await db.saveSeries({id: 'hidden', title: 'Moon Secret', privateShelf: true});
    });
    await page.click('#btnHomeQuickDemo');
    await page.waitForSelector('#readerOverlay', {state: 'visible'});
    await page.click('#btnReaderClose');
    await page.waitForSelector('#recentCoverRail .cover-title');
    const title = await page.textContent('#recentCoverRail .cover-title');
    await page.context().setOffline(true);
    await page.reload();
    await page.waitForSelector('#recentCoverRail .cover-title');
    await page.waitForSelector('[data-scenery="moonlight"]');
    const input = page.locator('#homeUrlInput');
    for (const width of [320, 390, 768, 960, 1440]) {
      await page.setViewportSize({width, height: 812});
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at ' + width);
      const nav = await page.locator('.bottom-nav').boundingBox();
      assert.ok(width >= 960 ? nav.y < 80 : nav.y > 680, 'navigation at ' + width);
    }
    await page.setViewportSize({width: 390, height: 812});
    await input.fill('Moon');
    assert.equal(await page.locator('#shelfMatches button').count(), 0);
    await input.fill(title);
    await page.waitForSelector('#shelfMatches button');
    await input.press('Escape');
    assert.ok(await page.isHidden('#shelfMatches'));
    await input.fill('https://example.test/chapter/12');
    assert.ok(await page.isHidden('#shelfMatches'));
    assert.equal(await page.textContent('#btnFetchUrl'), 'แปลตอนนี้');
    await input.fill(title);
    await input.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#readerOverlay', {state: 'visible'});
    assert.deepEqual(errors, []);
    console.log('Home scenes, responsive navigation, offline shelf search and demo passed');
  } finally {
    await browser.close();
  }
})();
