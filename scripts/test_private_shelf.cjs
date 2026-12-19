const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = process.env.TEST_BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    // Keep quota polling independent of the external Worker across reloads.
    // WebKit's service worker can bypass Playwright's network routes.
    await p.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        if (url.pathname === '/quota') {
          window.quotaChecked = true;
          return Promise.resolve(new Response('{}',{status:503}));
        }
        return realFetch(input, init);
      };
    });
    await p.route(/^https:\/\/fonts\./, route => route.abort());
    await p.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await p.evaluate(async () => {
      const db = await import('./js/db.js');
      for (const [id,title,tone] of [['ordinary','หนังสือทั่วไป','natural'],['hidden','ชื่อเรื่องส่วนตัว','adult_18']]) {
        await db.saveSeries({id,title,tone,lastReadAt:Date.now(), lastChapterId:id+'ch'});
        await db.saveChapter({id:id+'ch',seriesId:id,title:title+' ตอนหนึ่ง',sourceUrl:'https://example.test/'+id,pageCount:1});
        await db.saveGlossaryEntry({seriesId:id,source:id,target:title+'คำ'});
      }
      // Recreate a record from before privateShelf existed.
      const legacy=await db.getSeries('hidden');delete legacy.privateShelf;
      const storage=await db.openDB();
      await new Promise(resolve=>{ const tx=storage.transaction('series','readwrite');tx.objectStore('series').put(legacy);tx.oncomplete=resolve; });
      localStorage.setItem('mangathai_x_browser_history_v1',JSON.stringify([{kind:'url',value:'https://example.test/hidden',label:'ชื่อเรื่องส่วนตัว'}]));
      db.saveSettings({tone:'adult_18'});
    });
    await p.reload();
    await p.waitForFunction(()=>document.querySelector('#heroTitle').textContent==='หนังสือทั่วไป');
    assert.equal(await p.locator('option[value=adult_18]').count(),0);
    assert.equal(await p.locator('[data-tone=adult_18]').count(),0);
    assert.equal(await p.locator('body').innerText().then(s=>s.includes('ชื่อเรื่องส่วนตัว')),false);
    await p.locator('[data-tab=library]').click();
    assert.equal(await p.locator('#viewLibrary').innerText().then(s=>s.includes('ชื่อเรื่องส่วนตัว')),false);
    await p.locator('#libraryGlossary').click();
    assert.equal(await p.locator('#viewGlossary').innerText().then(s=>s.includes('ชื่อเรื่องส่วนตัว')),false);
    const exported = await p.evaluate(async()=>{
      const io=await import('./js/library-backup.js');
      return (await io.readLibraryBackup(await io.exportLibrary())).series.map(s=>s.id);
    });
    assert.deepEqual(exported,['ordinary']);
    assert.ok(!(await p.evaluate(()=>localStorage.getItem('mangathai_x_browser_history_v1'))).includes('/hidden'));
    await p.locator('[data-tab=settings]').click();
    await p.locator('#translationMode').selectOption('quality');
    assert.equal(await p.evaluate(async()=> (await import('./js/db.js')).getSettings().translationMode),'quality');
    await p.waitForFunction(()=>window.quotaChecked && document.getElementById('quotaChip')?.textContent === 'AI ?');
    await p.locator('#privateEntry summary').click();
    await p.locator('#enterPrivate').click();
    await p.waitForFunction(()=>document.getElementById('roomTitle').textContent==='ชั้นส่วนตัว');
    await p.waitForFunction(()=>document.getElementById('heroTitle').textContent==='ชื่อเรื่องส่วนตัว');
    assert.equal(await p.locator('#homeToneSelect').inputValue(),'adult_18');
    await p.evaluate(()=>{ Object.defineProperty(document,'hidden',{configurable:true,value:true}); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForFunction(()=>document.getElementById('roomTitle').textContent==='ห้องอ่านของฉัน' && document.getElementById('heroTitle').textContent==='หนังสือทั่วไป');
    assert.equal(await p.locator('[data-tone=adult_18]').count(),0);
    const checks = await p.evaluate(async()=>{
      const db=await import('./js/db.js');
      const {filterBrowserHtml}=await import('./js/browser-tabs.js');
      const series=await db.getSeries('ordinary');
      await db.saveSeries({...series,speakerVoices:[{name:'เอ',voice:'male'}]});
      await db.setTxCache('one','หนึ่ง');
      await db.setTxCache('two','สอง');
      const html='<html><head><script data-mangax-bridge="1">void 0</script></head><body><div class="ad-banner">ad</div><img src="/ads/banner.jpg"><main><img src="/page.jpg"></main><iframe src="/widget"></iframe></body></html>';
      const clean=filterBrowserHtml(html,'https://example.test/','strict');
      return [(await db.getSeries('ordinary')).speakerVoices[0].name,
        await db.getCachedLines(['two','nohit','one']),clean.includes('/page.jpg'),clean.includes('data-mangax-bridge'),
        clean.includes('/ads/banner.jpg'),clean.includes('/widget'),clean.includes('>ad</div>')];
    });
    assert.deepEqual(checks,['เอ',['สอง',undefined,'หนึ่ง'],true,true,false,false,false]);
    // WebKit can skip network interception for service-worker-controlled clients.
    await p.evaluate(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (url, init) => String(url).includes('/browse?')
        ? Promise.resolve(new Response('<html><head><base href="https://comic.example/"></head><body><div class="ad-banner">ad</div><main>Chapter</main><script data-mangax-bridge="1">window.parent.postMessage({type:"mangax:pageinfo",title:"Test",url:"https://comic.example/chapter/1",isChapterPage:true,images:["https://comic.example/a.jpg","https://comic.example/ads/banner.jpg"]},"*");</script></body></html>', {headers:{'Content-Type':'text/html'}}))
        : realFetch(url, init);
    });
    await p.click('[data-tab="browser"]');
    await p.fill('#browserAddressInput','https://comic.example/chapter/1');
    await p.press('#browserAddressInput','Enter');
    const frame=p.frameLocator('#browserWebView iframe:visible');
    await frame.locator('main').waitFor();
    assert.equal(await frame.locator('.ad-banner').count(),0);
    assert.doesNotMatch(await p.locator('#browserWebView iframe:visible').getAttribute('sandbox'),/allow-same-origin|allow-popups/);
    await p.waitForFunction(()=>document.getElementById('browserChapterBannerText').textContent.includes('พบ 1 รูปภาพ'));
    assert.deepEqual(errors,[]);
    console.log('PASS public/private shelves, legacy records, reading history, glossary, backup and auto-exit');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
