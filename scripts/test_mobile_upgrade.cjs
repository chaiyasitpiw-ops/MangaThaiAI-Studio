// Exercise a real service-worker upgrade on the same origin, keeping the browser's storage.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { createHash } = require('node:crypto');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

async function main() {
  const previous = process.env.PREVIOUS_WEB_APP;
  assert.ok(previous, 'PREVIOUS_WEB_APP must point to the previously deployed web_app');
  const expectedImageHash = createHash('sha256').update(await readFile(path.join(previous, 'assets/demo_page_1.jpg'))).digest('hex');
  let root = previous;
  let ctx, successes = 0, issue = 'quota', retryAt = 0, fixtureError;
  let networkCut = false, blockedRequests = 0, interruptionAttempts = 0;
  const providerReplies = [];
  const mime = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json',
    '.jpg': 'image/jpeg', '.png': 'image/png', '.css': 'text/css' };
  const server = createServer(async (req, res) => {
    if (networkCut) {
      blockedRequests++;
      return req.socket.destroy();
    }
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/api/__test__/gemini' && req.method === 'POST') {
      req.resume();
      const send = (status, body, headers = {}) => res.writeHead(status, {
        'Content-Type':'application/json', 'Cache-Control':'no-store', ...headers
      }).end(JSON.stringify(body));
      try {
        if (issue === 'quota') {
          providerReplies.push(429);
          retryAt = Date.now() + 2000;
          issue = 'key';
          return send(429, {error:{message:'Quota'}}, {'Retry-After':'2'});
        }
        if (issue === 'key') {
          assert.ok(Date.now() >= retryAt - 50, 'Retried before server deadline');
          issue = '';
          providerReplies.push(400);
          return send(400, {error:{message:'API key not valid',details:[{reason:'API_KEY_INVALID'}]}});
        }
        if (successes === 8 && issue !== 'restored') {
          // Drop the provider response before an offline event is emitted.
          interruptionAttempts++;
          return res.destroy();
        }
        successes++;
        const bubble = {xmin:30,ymin:30,xmax:200,ymax:150,thai:'แปลหน้า '+successes};
        return send(200, {candidates:[{content:{parts:[{text:JSON.stringify({bubbles:[bubble]})}]}}]});
      } catch (err) {
        fixtureError = err;
        return send(500, {error:{message:'Fixture failed'}});
      }
    }
    let file = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (file.startsWith('fixture/')) file = 'assets/demo_page_1.jpg';
    try {
      const body = await readFile(path.join(root, file));
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)], 'Cache-Control': 'no-store' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const isWebKit = process.env.TEST_BROWSER === 'webkit';
  const engine = isWebKit ? webkit : chromium;
  const profile = await mkdtemp(path.join(tmpdir(), 'hanru-upgrade-'));
  const contextOptions = { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
    ...(isWebKit ? { headless:process.env.HANRU_WEBKIT_WINDOWED !== '1' } : { executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] }) };
  async function openProfile() {
    // WebKit's nonpersistent Linux test context can reject IndexedDB Blobs even
    // though normal profiles can persist them. Keep the real legacy JPEG fixture.
    const context = await engine.launchPersistentContext(profile, contextOptions);
    // WebKit may bypass context routing for requests from a controlled page.
    // Redirect only the fake provider to local HTTP, leaving real SW/offline behavior intact.
    await context.route(/^https:\/\//, route => route.abort());
    await context.addInitScript(() => {
      // During a WebKit cold navigation the fixture server cuts transport.
      // Represent that same loss of connection to app code until the test restores it.
      if (localStorage.getItem('__hanruFixtureNetworkCut') === '1') {
        const online = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine').get;
        Object.defineProperty(navigator, 'onLine', {configurable:true, get() {
          return localStorage.getItem('__hanruFixtureNetworkCut') !== '1' && online.call(this);
        }});
      }
      const native = window.fetch.bind(window);
      window.fetch = (input, options) => {
        const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
        if (url.hostname === 'generativelanguage.googleapis.com') {
          return native('/api/__test__/gemini', options);
        }
        return native(input, options);
      };
    });
    return context;
  }
  try {
    ctx = await openProfile();
    let page = await ctx.newPage();
    await page.goto(origin);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    console.log('Previous release controls the page');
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
    console.log('Legacy library and JPEGs saved');
    // Simulate a cold restart, not just closing one tab in a live browser.
    await ctx.close();
    ctx = null;
    root = path.resolve('web_app');
    ctx = await openProfile();
    page = await ctx.newPage();
    await page.goto(origin + '/fixture/upgrade.jpg');
    console.log('Browser restarted with the same profile');
    await page.evaluate(async () => {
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
    await page.goto(origin);
    await page.waitForFunction(() => document.getElementById('btnPinChapter'));
    console.log('New release active');
    await page.locator('#btnHeroResume').click();
    await page.waitForFunction(() => document.querySelector('#readerSubtitle').textContent.includes('หน้า 2/2'));
    await page.evaluate(async expected => {
      const db = await import('./js/db.js');
      const pages = await db.getPagesByChapter('old');
      if (pages.length !== 2 || pages.some(p => !p.imageBlob?.size || p.bubbles[0].thai !== 'คำแปลเดิม')) throw Error('Legacy pages changed');
      for (const p of pages) {
        const digest = await crypto.subtle.digest('SHA-256', await p.imageBlob.arrayBuffer());
        const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
        if (p.imageBlob.type !== 'image/jpeg' || actual !== expected) throw Error('Legacy JPEG bytes changed on upgrade');
      }
      if (!(await db.getGlossary('series')).some(g => g.target === 'อเล็กซ์')) throw Error('Glossary lost');
    }, expectedImageHash);
    console.log('Verified original JPEG bytes, glossary, and position');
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
    console.log('Pinned all images without claiming offline translation');
    await page.locator('#btnCloseReaderStatusSheet').click();
    await page.locator('#btnReaderTranslateAll').click();
    try {
      await page.waitForFunction(() => document.querySelector('#btnReaderTranslateAll').textContent.includes('API Key'));
    } catch (err) {
      console.error('Provider fixture before transport test', { providerReplies, issue, successes });
      throw fixtureError || err;
    }
    assert.deepEqual(providerReplies, [429, 400], 'Both quota and invalid-key responses must come from the local provider fixture');
    await page.locator('#btnReaderTranslateAll').click();
    await page.locator('#setGeminiKey').fill('replacement-test-key');
    await page.locator('#setGeminiKey').dispatchEvent('change');
    await page.locator('[data-tab="home"]').click();
    await page.locator('#btnHeroResume').click();
    await page.locator('#btnReaderTranslateAll').click();
    try {
      await page.waitForFunction(() => document.querySelector('#readerProgressSummary').textContent.includes('รออินเทอร์เน็ต'));
    } catch (err) {
      console.error('Queue after provider transport rejection', { providerReplies, successes, issue, interruptionAttempts,
        state: await page.evaluate(() => ({
          online: navigator.onLine, summary: document.getElementById('readerProgressSummary').textContent,
          queue: localStorage.getItem('hanru.queue.queue')
        }))
      });
      throw fixtureError || err;
    }
    assert.equal(successes, 8);
    assert.ok(interruptionAttempts > 0, 'A mock provider request must actually lose transport');
    assert.equal(await page.evaluate(() => navigator.onLine), true, 'Pause must precede the browser offline event');
    console.log('Paused after eight pages despite navigator.onLine remaining true');
    if (isWebKit) {
      // The Playwright WebKit offline emulator rejects new-page navigations
      // before the service worker runs. Keep actual HTTP transport cut instead.
      await page.evaluate(() => localStorage.setItem('__hanruFixtureNetworkCut','1'));
      networkCut = true;
    } else {
      await ctx.setOffline(true);
    }
    await page.close();
    page = await ctx.newPage();
    await page.goto(origin);
    await page.locator('#btnHeroResume').click();
    await page.waitForFunction(() => document.querySelector('#btnReaderTranslateAll').textContent.includes('12 หน้า'));
    issue = 'restored';
    if (isWebKit) {
      assert.ok(blockedRequests > 0, 'The service worker must serve the app while HTTP is cut');
      networkCut = false;
      await page.evaluate(() => {
        localStorage.removeItem('__hanruFixtureNetworkCut');
        window.dispatchEvent(new Event('online'));
      });
    } else {
      await ctx.setOffline(false);
    }
    await page.waitForFunction(() => document.querySelector('#readerSubtitle').textContent.includes('แปลแล้ว 20/20'), null, {timeout:60000});
    if (fixtureError) throw fixtureError;
    assert.equal(successes,20);
    const blockedBeforeReload = blockedRequests;
    if (isWebKit) {
      await page.evaluate(() => localStorage.setItem('__hanruFixtureNetworkCut','1'));
      networkCut = true;
    } else {
      await ctx.setOffline(true);
    }
    await page.reload();
    await page.locator('#btnHeroResume').click();
    await page.locator('#readerProgressStrip').click();
    await page.waitForFunction(() => document.querySelector('#offlineImageStatus').textContent.includes('อ่านฉบับแปลออฟไลน์ได้'));
    const saved = await page.evaluate(async () => (await (await import('./js/db.js')).getPagesByChapter('queue')).map(p=>[p.bubbles[0].thai, p.imageBlob.size>0]));
    assert.deepEqual(saved, Array.from({length:20},(_,i)=>['แปลหน้า '+(i+1),true]));
    if (isWebKit) assert.ok(blockedRequests > blockedBeforeReload, 'Reload must work with no HTTP response');
    console.log('PASS upgrade, library, glossary, position, 429 deadline, key settings, 8+12 queue recovery, offline images and translations');
  } finally {
    try { await ctx?.close(); }
    finally { server.close(); await rm(profile, { recursive:true, force:true }); }
  }
}
main().catch(err=>{console.error(err);process.exit(1);});
