// Isolated browser storage, local assets and a simulated conditional HTTPS endpoint only.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://**', (r) => r.abort());
    await page.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    const checks = await page.evaluate(async () => {
      const db = await import('./js/db.js');
      const io = await import('./js/library-backup.js');
      const vault = await import('./js/vault.js');
      const portable = await import('./js/portable.js');

      const story = await import('./js/story.js');
      const verify = (test, message) => {
        if (!test) throw Error(message);
      };
      const rejects = async (fn, label) => {
        try {
          await fn();
        } catch {
          return;
        }
        throw Error('expected rejection: ' + label);
      };
      await db.clearShelfData();
      const image = await (await fetch('./assets/hanru-192.png')).blob();
      const owner = await db.saveSeries({ id: 'fixture', title: 'งานแปล' });
      const chapter = await db.saveChapter({ id: 'c', seriesId: owner.id, pageCount: 2 });
      const line = { id: 'l', original: 'Hello', thai: 'สวัสดี', manual: true };
      const first = await db.savePage({
        id: 'p1',
        chapterId: 'c',
        index: 0,
        imageBlob: image,
        bubbles: [line],
        translated: true
      });
      await rejects(() => io.exportLibrary(), 'one missing page');
      await db.savePage({ id: 'p2', chapterId: 'c', index: 1, imageBlob: image, bubbles: [] });
      const blob = await io.exportLibrary();
      const data = await io.readLibraryBackup(blob);
      for (const index of [-1, 0, 2]) {
        const copy = structuredClone(data);
        copy.pages[1].index = index;
        await rejects(() => io.restoreLibrary(copy), 'incorrect index');
      }
      await rejects(() => io.readLibraryBackup(blob.slice(0, -1)), 'truncated image');
      await vault.transaction(['pages'], 'readwrite', (s) => s('pages').delete('p2'));
      await db.savePage({ ...first, bubbles: [{ ...line, thai: 'หวัดดี' }] }, 'หน้า 1');
      const preview = await io.restoreLibrary(data, true, { detail: true });
      verify(preview.repaired === 1 && !(await db.getPage('p2')), 'preview changed data');
      await io.restoreLibrary(data);
      verify(
        (await db.getPage('p1')).bubbles[0].thai === 'หวัดดี' &&
          (await db.getPage('p2')).imageBlob.size === image.size,
        'repair'
      );
      await vault.undoEdit((await vault.listArchive()).find((r) => r.kind === 'edit').id);
      verify((await db.getPage('p1')).bubbles[0].thai === line.thai, 'edit undo');
      await db.deleteChapter(chapter.id);
      verify(!(await db.getPage('p2')), 'delete');
      const trash = (await vault.listArchive()).find((r) => r.kind === 'trash');
      await io.restoreLibrary((await vault.archiveItem(trash.id)).data);
      verify((await db.getPagesByChapter('c')).length === 2, 'recycle bin');
      const secret = 'test-passphrase';
      const locked = await portable.lock(blob, secret);
      await rejects(() => portable.unlock(locked, 'incorrect'), 'wrong password');
      verify((await portable.unlock(locked, secret)).size === blob.size, 'decrypt');
      const realFetch = window.fetch;
      let remote;
      window.fetch = async (url, init) => {
        if (String(url).includes('generativelanguage.googleapis.com'))
          return Response.json({
            candidates: [
              { content: { parts: [{ text: JSON.stringify({ summary: 'พบเพื่อน', warnings: [] }) }] } }
            ]
          });
        if (init.method === 'PUT') {
          verify(
            remote ? init.headers['If-Match'] === '"v1"' : init.headers['If-None-Match'] === '*',
            'conditional write'
          );
          remote = init.body;
          return new Response();
        }
        return remote
          ? new Response(remote, { headers: { ETag: '"v1"' } })
          : new Response(null, { status: 404 });
      };
      await portable.syncLibrary('https://example.invalid/file', secret);
      await db.clearShelfData();
      await portable.syncLibrary('https://example.invalid/file', secret);
      verify((await db.getPage('p1')).imageBlob.size === image.size, 'sync device');
      db.saveSettings({ geminiApiKey: 'mock', requestPrice: 1, dailyLimit: 1, monthlyLimit: 5 });
      const recap = await story.analyzeChapter(owner, chapter, [first]);
      await story.storeRecap(owner, chapter, recap.summary, []);
      verify(story.earlierRecaps(owner, { id: 'c2', createdAt: Date.now() }).includes('สวัสดี'), 'story');
      verify(!db.getSettings().geminiApiKey,'disabled metered key');
      window.fetch = realFetch;
      const large = { series: [owner], chapters: [], pages: [], glossary: [] };
      for (let i = 0; i < 100; i++) {
        large.chapters.push({ id: 'ch' + i, seriesId: owner.id, pageCount: 50 });
        for (let j = 0; j < 50; j++)
          large.pages.push({ id: 'pg' + i + '-' + j, chapterId: 'ch' + i, index: j, bubbles: [] });
      }
      await io.restoreLibrary(large);
      const big = await io.readLibraryBackup(await io.exportLibrary());
      const before = await db.getPage('p1');
      await rejects(
        () =>
          vault.transaction(['pages'], 'readwrite', async (s) => {
            await vault.result(s('pages').delete('p1'));
            throw new DOMException('Quota', 'QuotaExceededError');
          }),
        'quota rollback'
      );
      verify((await db.getPage('p1')).id === before.id, 'rollback');
      return big.pages.length;
    });
    assert.equal(checks, 5002);
    await page.locator('[data-tab=settings]').click();
    await page.locator('#privateEntry > summary').click();
    await page.locator('#privateEntry details summary').click();
    await page.fill('#newPin', '345678');
    await page.click('#changePin');
    await page.waitForFunction(() => !!localStorage.getItem('hanru.private.pin'));
    await page.fill('#shelfPin', '654321');
    await page.click('#enterPrivate');
    await page.waitForFunction(() => !document.querySelector('#enterPrivate').disabled);
    assert.equal(await page.locator('html.private-space').count(), 0);
    await page.fill('#shelfPin', '345678');
    await page.click('#enterPrivate');
    await page.waitForSelector('html.private-space', { state: 'attached' });
    await page.click('#leavePrivate');
    await page.waitForSelector('#chooseShelf');
    await page.waitForSelector('#recentCoverRail .cover-title');
    await page.fill('#homeUrlInput','Example 18+');
    await page.click('#btnFetchUrl');
    await page.fill('#switchPin','654321');
    await page.click('#shelfSwitchForm [type=submit]');
    await page.locator('#switchError',{hasText:'PIN ไม่ถูกต้อง'}).waitFor();
    assert.equal(await page.locator('html.private-space').count(),0);
    await page.fill('#switchPin','345678');
    await page.click('#shelfSwitchForm [type=submit]');
    await page.waitForFunction(()=>document.querySelector('#homeUrlInput').value==='Example 18+' && document.documentElement.classList.contains('private-space'));
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('hanru.pendingPrivateInput')),null);
    assert.deepEqual(errors, []);
    console.log(
      'PASS 5,002 pages, simulated quota rollback, repair, undo, trash, encrypted sync, recap, budget and PIN'
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
