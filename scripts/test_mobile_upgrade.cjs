// Exercise a real service-worker upgrade on the same origin, keeping the browser's storage.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

async function main() {
  const previous = process.env.PREVIOUS_WEB_APP;
  assert.ok(previous, 'PREVIOUS_WEB_APP must point to the previously deployed web_app');
  let root = previous;
  const mime = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json',
    '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.css': 'text/css' };
  let successes = 0;
  let issue = 'quota';
  let retryAt = 0;
  let disconnected = false;
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    // Refuse every request during the outage, including navigation and static assets.
    // WebKit's protocol-level offline mode can fail navigation before the worker runs.
    if (disconnected) return res.destroy();
    if (pathname === '/api/worker-test-error') {
      console.error('Service worker:', new URL(req.url, 'http://localhost').searchParams.get('message'));
      return res.writeHead(204).end();
    }
    if (pathname.startsWith('/api/test-gemini/')) {
      if (issue === 'quota') {
        retryAt = Date.now() + 2000;
        issue = 'key';
        return res.writeHead(429, {'Retry-After': '2'}).end(JSON.stringify({error:{message:'Quota'}}));
      }
      if (issue === 'key') {
        assert.ok(Date.now() >= retryAt - 50, 'Retried before server deadline');
        issue = '';
        return res.writeHead(400).end(JSON.stringify({error:{message:'API key not valid',details:[{reason:'API_KEY_INVALID'}]}}));
      }
      if (successes === 8 && issue !== 'restored') {
        disconnected = true;
        if (!isWebKit) await ctx.setOffline(true);
        return res.destroy();
      }
      successes++;
      const bubble = {xmin:30,ymin:30,xmax:200,ymax:150,thai:'แปลหน้า '+successes};
      const translated = {candidates:[{content:{parts:[{text:JSON.stringify({bubbles:[bubble]})}]}}]};
      return res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(translated));
    }
    if (pathname === '/upgrade-check.html') return res.writeHead(200, {'Content-Type':'text/html'}).end('<!doctype html><title>Upgrade</title>');
    let file = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (file.startsWith('fixture/')) file = 'assets/demo_page_1.jpg';
    try {
      let body = await readFile(path.join(root, file));
      if (file === 'sw.js') {
        // Worker installation errors otherwise surface only as a redundant worker.
        const report = `const waitUntil = ExtendableEvent.prototype.waitUntil;
          ExtendableEvent.prototype.waitUntil = function(work) {
            return waitUntil.call(this, Promise.resolve(work).catch(async err => {
              await fetch('/api/worker-test-error?message=' + encodeURIComponent(String(err)), {method:'POST'});
              throw err;
            }));
          };
`;
        body = Buffer.concat([Buffer.from(report), body]);
      }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)], "Content-Security-Policy": "connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'", 'Cache-Control': 'public, max-age=0, must-revalidate' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const isWebKit = process.env.TEST_BROWSER === 'webkit';
  // An installed reader uses disk-backed storage. An ephemeral WebKit profile
  // cannot persist IndexedDB blobs across the old and new app sessions.
  const ctx = await (isWebKit ? webkit : chromium).launchPersistentContext('', {
    executablePath: isWebKit ? undefined : process.env.CHROMIUM_PATH || undefined,
    args: isWebKit ? [] : ['--no-sandbox'],
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }
  });
  try {
    // WebKit's service worker may bypass Playwright request interception.
    // Redirect only the provider address in the test page to our HTTP fixture.
    await ctx.addInitScript(() => {
      const fetchFromBrowser = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        if (url.origin === 'https://generativelanguage.googleapis.com') {
          return fetchFromBrowser('/api/test-gemini' + url.pathname + url.search, init);
        }
        return fetchFromBrowser(input, init);
      };
    });
    // Keep browser HTTP and service-worker caches enabled throughout the test.
    let page = await ctx.newPage();
    await page.goto(origin);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.evaluate(async () => {
      const db = await import('./js/db.js');
      db.saveSettings({ readingMode: 'manga_ltr', autoTranslateAhead: false, workerUrl: '', engine: 'gemini', geminiApiKey: 'test-key' });
      const series = await db.saveSeries({ id: 'series', title: 'เรื่องเดิม', lastReadAt: Date.now(), lastChapterId: 'old' });
      await db.saveChapter({ id: 'old', seriesId: series.id, title: 'ตอนเดิม', pageCount: 2, translatedCount: 2, lastPageIndex: 1 });
      const blob = await (await fetch('./assets/demo_page_1.jpg')).blob();
      for (let i = 0; i < 2; i++) {
        await db.savePage({ id: 'old' + i, chapterId: 'old', index: i, imageBlob: blob, translated: true, bubbles: [{xmin:20,ymin:20,xmax:180,ymax:150,thai:'คำแปลเดิม'}] });
      }
      await db.saveGlossaryEntry({seriesId: series.id, source:'Alex', target:'อเล็กซ์'});
    });
    root = path.resolve('web_app');
    // Close the old client so the next load also covers updates while the app is closed.
    await page.close();
    page = await ctx.newPage();
    await page.goto(origin + '/index.html');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    // Wait outside the document while its controller changes and the app reloads.
    const upgradePage = await ctx.newPage();
    await upgradePage.goto(origin + '/upgrade-check.html');
    await upgradePage.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      await reg.update();
      const worker = reg.installing || reg.waiting;
      if (worker && worker.state !== 'activated') await new Promise((resolve, reject) => {
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated') resolve();
          if (worker.state === 'redundant') reject(new Error('Update failed'));
        });
      });
    });
    await upgradePage.close();
    // Closing a client during its controllerchange reload can stall Chromium.
    // Let the new shell load in a fresh tab before closing the previous one.
    const previousClient = page;
    page = await ctx.newPage();
    await page.goto(origin);
    await page.waitForFunction(() => document.getElementById('btnPinChapter'));
    await previousClient.close();
    await page.locator('#btnHeroResume').click();
    await page.waitForFunction(() => document.querySelector('#readerSubtitle').textContent.includes('หน้า 2/2'));
    await page.evaluate(async () => {
      const db = await import('./js/db.js');
      const pages = await db.getPagesByChapter('old');
      if (pages.length !== 2 || pages.some(p => !p.imageBlob.size || p.bubbles[0].thai !== 'คำแปลเดิม')) throw Error('Legacy pages changed');
      if (!(await db.getGlossary('series')).some(g => g.target === 'อเล็กซ์')) throw Error('Glossary lost');
    });
    await page.locator('#btnReaderClose').click();
    await page.evaluate(async () => {
      const db = await import('./js/db.js');
      await db.saveChapter({id:'queue',seriesId:'series',title:'ตอนใหม่',pageCount:20});
      for (let i=0; i<20; i++) await db.savePage({id:'p'+i,index:i,chapterId:'queue',imageUrl:location.origin+'/fixture/'+i+'.jpg'});
      await db.saveSeries({...await db.getSeries('series'),lastChapterId:'queue',lastReadAt:Date.now()});
    });
    await page.reload();
    await page.locator('#btnHeroResume').click();
    await page.locator('#readerProgressStrip').click();
    await page.locator('#btnPinChapter').click();
    await page.waitForFunction(() => document.querySelector('#offlineImageStatus').textContent.includes('20/20'));
    assert.doesNotMatch(await page.locator('#offlineImageStatus').innerText(),/ฉบับแปลออฟไลน์ได้/);
    await page.locator('#btnCloseReaderStatusSheet').click();
    await page.locator('#btnReaderTranslateAll').click();
    await page.waitForFunction(() => document.querySelector('#btnReaderTranslateAll').textContent.includes('API Key'));
    await page.locator('#btnReaderTranslateAll').click();
    await page.locator('#setGeminiKey').fill('replacement-test-key');
    await page.locator('#setGeminiKey').dispatchEvent('change');
    await page.locator('[data-tab="home"]').click();
    await page.locator('#btnHeroResume').click();
    await page.locator('#btnReaderTranslateAll').click();
    try {
      await page.waitForFunction(() => document.querySelector('#readerProgressSummary').textContent.includes('รออินเทอร์เน็ต'));
    } catch (err) {
      console.error('Queue after interruption', { successes, issue, state: await page.evaluate(() => ({
        online: navigator.onLine, summary: document.getElementById('readerProgressSummary').textContent,
        queue: localStorage.getItem('hanru.queue.queue'), subtitle: document.getElementById('readerSubtitle').textContent
      })) });
      throw err;
    }
    assert.equal(successes,8);
    const offlineShell = await page.evaluate(async () => {
      const res = await fetch('./index.html', {cache: 'no-store'});
      return res.ok && (await res.text()).includes('id="btnPinChapter"');
    });
    assert.ok(offlineShell, 'The updated reader shell must be available during the outage');
    await page.close();
    page = await ctx.newPage();
    await page.goto(origin);
    await page.locator('#btnHeroResume').click();
    await page.waitForFunction(() => document.querySelector('#btnReaderTranslateAll').textContent.includes('12 หน้า'));
    issue = 'restored';
    disconnected = false;
    if (!isWebKit) await ctx.setOffline(false);
    await page.waitForFunction(() => document.querySelector('#readerSubtitle').textContent.includes('แปลแล้ว 20/20'), null, {timeout:60000});
    assert.equal(successes,20);
    disconnected = true;
    if (!isWebKit) await ctx.setOffline(true);
    await page.reload();
    await page.locator('#btnHeroResume').click();
    await page.locator('#readerProgressStrip').click();
    await page.waitForFunction(() => document.querySelector('#offlineImageStatus').textContent.includes('อ่านฉบับแปลออฟไลน์ได้'));
    const saved = await page.evaluate(async () => (await (await import('./js/db.js')).getPagesByChapter('queue')).map(p=>[p.bubbles[0].thai, p.imageBlob.size>0]));
    assert.deepEqual(saved, Array.from({length:20},(_,i)=>['แปลหน้า '+(i+1),true]));
    if (!isWebKit) {
      await ctx.grantPermissions(['notifications'], {origin});
      const cdp = await ctx.newCDPSession(page);
      const registration = new Promise(resolve => cdp.on('ServiceWorker.workerRegistrationUpdated', event => {
        const item = event.registrations.find(r=>r.scopeURL === origin+'/');
        if (item) resolve(item.registrationId);
      }));
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.deliverPushMessage', {origin,registrationId:await registration,
        data:JSON.stringify({job:'fixture',chapter:'queue',done:20,total:20})});
      await page.waitForFunction(async()=>{
        const reg = await navigator.serviceWorker.ready;
        const notifications = await reg.getNotifications({tag:'hanru-fixture'});
        return notifications.some(n=>n.title==='Hanru แปลเสร็จแล้ว' && n.data.chapter==='queue');
      });
    }
    console.log('PASS upgrade, library, glossary, position, 429 deadline, key settings, 8+12 queue recovery, offline images and translations');
  } finally { await ctx.close(); server.close(); }
}
main().catch(err=>{console.error(err);process.exit(1);});
