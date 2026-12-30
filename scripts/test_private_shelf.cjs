const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = process.env.TEST_BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    // Keep Worker health polling independent of the external network across reloads on WebKit.
    await p.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        if (url.pathname === '/health') return Promise.resolve(Response.json({ version: 'test' }));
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
        await db.savePage({chapterId:id+'ch',index:0,bubbles:[]});
        await db.saveGlossaryEntry({seriesId:id,source:id,target:title+'คำ'});
      }
      // Recreate a record from before privateShelf existed.
      const legacy=await db.getSeries('hidden');delete legacy.privateShelf;
      const storage=await db.openDB();
      await new Promise(resolve=>{ const tx=storage.transaction('series','readwrite');tx.objectStore('series').put(legacy);tx.oncomplete=resolve; });
      localStorage.setItem('mangathai_x_browser_history_v1',JSON.stringify([{kind:'url',value:'https://example.test/hidden',label:'ชื่อเรื่องส่วนตัว'}]));
      db.saveSettings({tone:'adult_18'});
    });
    // Exercise the shelf switch with the offline shell installed, including on
    // WebKit where reloading during installation can cancel the worker request.
    await p.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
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
    assert.equal(await p.locator('#quotaChip, #setGeminiKey').count(),0);
    await p.evaluate(async()=>{
      const db = await import('./js/db.js');
      db.saveSettings({sourceLang:'en', searchHistory:['general query'], privateHistory:['private query'],privateAutoBackground:false});
      await db.setTxCache('same','public');
      await db.setOcrCache('same','public OCR');
      await db.saveGlossaryEntry({source:'term',target:'public'});
      db.setChapterQueue('ordinarych',{reason:'paused'});
    });
    await p.locator('#privateEntry > summary').click();
    await p.locator('#enterPrivate').click();
    await p.waitForFunction(()=>document.getElementById('roomTitle').textContent==='ชั้นส่วนตัว');
    await p.waitForFunction(()=>document.getElementById('heroTitle').textContent==='ชื่อเรื่องส่วนตัว');
    assert.equal(await p.locator('#homeToneSelect').inputValue(),'adult_18');
    assert.deepEqual(await p.evaluate(async()=>{
      const db=await import('./js/db.js');
      const before=db.getSettings();
      const snapshot = [before.sourceLang,before.translationMode,before.searchHistory,
        await db.getTxCache('same'),await db.getOcrCache('same'),(await db.getAllSeries()).map(s=>s.id)];
      db.saveSettings({sourceLang:'es',translationMode:'fast',autoBackground:true});
      await db.setTxCacheBatch([{key:'same',value:'private'}]);
      await db.setOcrCache('same','private OCR');
      await db.saveGlossaryEntry({source:'term',target:'private'});
      db.setChapterQueue('hiddench',{reason:'paused'});
      return snapshot;
    }),['auto','balanced',['private query'],null,null,['hidden']]);
    await p.click('#btnHeroResume');
    await p.waitForSelector('#readerOverlay.open');
    await p.evaluate(()=>{
      for(const value of [true,false]) {
        Object.defineProperty(document,'hidden',{configurable:true,value});
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
    await p.waitForSelector('#privateReaderLock[open]');
    assert.equal(await p.locator('#readerUnlockPin').isVisible(),false);
    await p.click('#readerUnlockForm button[type=submit]');
    await p.waitForSelector('#privateReaderLock',{state:'hidden'});
    await p.click('#btnReaderClose');
    await p.waitForSelector('#readerOverlay',{state:'hidden'});
    console.log('PASS private reader stays locked across app switch and resumes without a PIN when none is set');
    // The current shelf's legacy record must still win when the other
    // shelf has an indexed entry with more pages translated.
    const matches=await p.evaluate(async()=>{
      const db=await import('./js/db.js');
      const url='https://example.test/hidden';
      await db.saveChapter({id:'other',seriesId:'ordinary',title:'Public',sourceUrl:url,
        importKey:db.chapterSourceKey(url),translatedCount:20,pageCount:20});
      const saved=await db.findSavedChapter(url+'/?utm_source=reader#page4');
      const opened=await db.importChapter({sourceUrl:url,images:['unused']},{title:'Test'});
      const link='https://example.test/ordinary';
      const imports=await Promise.all([1,2].map(()=>db.importChapter(
        {sourceUrl:link,images:['https://example.test/image']},{title:'ชื่อเรื่องส่วนตัว'})));
      return [saved.chapter.id,opened.chapter.id,imports[0].chapter.id===imports[1].chapter.id,
        imports.every(r=>r.series.id==='hidden'),imports.filter(r=>r.reused).length];
    });
    assert.deepEqual(matches,['hiddench','hiddench',true,true,1]);
    console.log('PASS legacy shelf lookup, concurrent same-link imports and separate owners');
    await p.evaluate(()=>{ Object.defineProperty(document,'hidden',{configurable:true,value:true}); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForFunction(()=>document.getElementById('roomTitle').textContent==='ห้องอ่านของฉัน' && document.getElementById('heroTitle').textContent==='หนังสือทั่วไป');
    assert.equal(await p.locator('[data-tone=adult_18]').count(),0);
    assert.deepEqual(await p.evaluate(async()=>{
      const db=await import('./js/db.js');
      const prefs=db.getSettings();
      return [prefs.sourceLang,prefs.translationMode,prefs.searchHistory,prefs.autoBackground,
        await db.getTxCache('same'),await db.getOcrCache('same'),await db.getCachedTranslationCount(),
        (await db.getGlossary()).filter(g=>g.source==='term').map(g=>g.target)];
    }),['en','quality',['general query'],false,'public','public OCR',1,['public']]);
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
        ? Promise.resolve(new Response('<html><head><base href="https://comic.example/"></head><body><div class="ad-banner">ad</div><main>Chapter</main><script data-mangax-bridge="1">window.addEventListener("message",e=>{if(e.data.type==="mangax:collectForTranslate")parent.postMessage({type:"mangax:translatePayload",reqId:e.data.reqId,images:["https://comic.example/a.jpg","https://comic.example/b.jpg"],texts:[]},"*")});window.parent.postMessage({type:"mangax:pageinfo",title:"Test",url:"https://comic.example/chapter/1",isChapterPage:true,images:["https://comic.example/a.jpg","https://comic.example/ads/banner.jpg"]},"*");</script></body></html>', {headers:{'Content-Type':'text/html'}}))
        : realFetch(url, init);
    });
    await p.click('[data-tab="browser"]');
    await p.fill('#browserStartSearchInput','https://comic.example/chapter/1');
    await p.press('#browserStartSearchInput','Enter');
    const frame=p.frameLocator('#browserWebView iframe:visible');
    await frame.locator('main').waitFor();
    assert.equal(await frame.locator('.ad-banner').count(),0);
    assert.doesNotMatch(await p.locator('#browserWebView iframe:visible').getAttribute('sandbox'),/allow-same-origin|allow-popups/);
    await p.waitForFunction(()=>document.getElementById('browserChapterBannerText').textContent.includes('พบ 1 รูปภาพ'));
    // Page one finishes. On page two one region fails twice, then the banner
    // retry should request just that crop and update the existing archive.
    await p.evaluate(async()=>{
      const db = await import('./js/db.js');
      db.saveSettings({translationMode:'fast',economy:true});
      const image = await (await fetch('./assets/demo_page_1.jpg')).blob();
      const c = document.createElement('canvas');
      c.width = 240; c.height = 320;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#336699';
      ctx.fillRect(0, 0, c.width, c.height);
      const image2 = await new Promise(r => c.toBlob(r, 'image/jpeg'));
      const realFetch = window.fetch;
      // This fixture needs every fallback to fail on the second page,
      // including Chromium's optional on-device translation provider.
      Object.defineProperty(window,'Translator',{configurable:true,value:undefined});
      window.visionRequests = 0;
      window.ocrPage = 0;
      window.Worker = class {
        postMessage({bitmap}) {
          bitmap.close();
          const pg = ++window.ocrPage;
          const suffix = pg === 1 ? '' : ` ${pg}`;
          const box = {xmin:100,ymin:100,xmax:400,ymax:230,original:'Hello'+suffix,confidence:.99};
          this.onmessage({data:{result:{regions:[box,{...box,ymin:500,ymax:680,original:'Wait'+suffix}]}}});
        }
        terminate(){}
      };
      window.fetch = async (url,init)=>{
        const s = String(url);
        if (s.startsWith('https://comic.example/')) return new Response(s.endsWith('b.jpg') ? image2 : image);
        if (s.startsWith('https://translate.googleapis.com/')) return new Response('[]');
        if (s.includes('api.mymemory.translated.net')) return Response.json({responseData:{translatedText:''}});
        if (!s.endsWith('/translate')) return realFetch(url,init);
        const n = ++window.visionRequests;
        const {items,webPageText} = JSON.parse(init.body);
        if (!webPageText) throw Error('Expected basic translation only');
        const translations = items.map(text => /wait/i.test(text) ? n===1 || n>=4 ? 'รอก่อน' : '' : 'สวัสดี');
        return new Response(JSON.stringify({model:n===1?'gtx-web':'fixture',translations}));
      };
    });
    await p.click('#btnBrowserTranslatePage');
    const banner = p.locator('#btnBrowserTranslateBanner');
    try {
      await banner.filter({hasText:'แปลส่วนที่เหลือ'}).waitFor();
    } catch (err) {
      console.error('Retry fixture',await p.evaluate(()=>({
        scans:window.ocrPage, requests:window.visionRequests,
        banner:document.querySelector('#btnBrowserTranslateBanner').textContent,
        progress:document.querySelector('#browserChapterBannerText').textContent,
        toast:document.querySelector('#toast').textContent
      })),errors);
      throw err;
    }
    const readProgress = () => p.evaluate(async()=>{
      const db = await import('./js/db.js');
      const {chapter} = await db.findSavedChapter('https://comic.example/chapter/1');
      const pages = await db.getPagesByChapter(chapter.id);
      return [window.visionRequests,chapter.translatedCount,pages[1].bubbles.map(b=>b.thai),
        pages[1].translationDraft?.missing.length || 0];
    });
    assert.deepEqual(await readProgress(),[3,1,['สวัสดี'],1]);
    await banner.click();
    await banner.filter({hasText:'ต้นฉบับ'}).waitFor();
    assert.deepEqual(await readProgress(),[4,2,['สวัสดี','รอก่อน'],0]);
    // Clear the general shelf via Settings, then verify the private
    // records using the quick switch rather than an unscoped DB lookup.
    await p.click('#btnBrowserClose');
    await p.click('[data-tab=settings]');
    p.once('dialog',async d=>{assert.match(d.message(),/ชั้นทั่วไป/); await d.accept();});
    await p.click('#btnClearStorage');
    await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('ล้างคลังของชั้นทั่วไป'));
    assert.deepEqual(await p.evaluate(async()=>{
      const db=await import('./js/db.js');
      return [(await db.getAllSeries()).length,(await db.getGlossary()).length,
        await db.getCachedTranslationCount(),await db.getOcrCache('same'),db.getChapterQueue('ordinarych')];
    }),[0,0,0,null,null]);
    await p.click('#chooseShelf');
    await p.click('#shelfSwitchForm [type=submit]');
    await p.waitForSelector('#leavePrivate');
    assert.deepEqual(await p.evaluate(async()=>{
      const db=await import('./js/db.js');
      const prefs=db.getSettings();
      return [prefs.sourceLang,prefs.translationMode,prefs.autoBackground,(await db.getAllSeries()).map(s=>s.id),
        await db.getTxCache('same'),await db.getOcrCache('same'),await db.getCachedTranslationCount(),
        (await db.getGlossary()).filter(g=>g.source==='term').map(g=>g.target),
        (await db.getPagesByChapter('hiddench')).length,db.getChapterQueue('hiddench')?.reason];
    }),['es','fast',true,['hidden'],'private','private OCR',1,['private'],1,'paused']);
    assert.deepEqual(errors,[]);
    console.log('PASS isolated settings, search history, cache, queues, glossary and single-shelf clearing');
    console.log('PASS public/private shelves, legacy records, reading history, glossary, backup and auto-exit');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
