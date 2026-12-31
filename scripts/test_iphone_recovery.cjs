// Local mobile fixture. Run against web_app with Playwright.
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');

(async () => {
  const browser = process.env.TEST_BROWSER === 'webkit' ? await webkit.launch() :
    await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  try {
    const page = await browser.newPage({
      viewport:{width:375,height:812},isMobile:true,hasTouch:true,
      userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack)});
    let reachable = true;
    const quotaRequests = [];
    await page.addInitScript(() => { if (window === window.top) navigator.serviceWorker.register = async () => ({}); });
    await page.route(/^https:/, route => {
      const path = new URL(route.request().url()).pathname;
      const headers = {'Access-Control-Allow-Origin':'*'};
      if (path === '/quota') {
        quotaRequests.push(route.request().url());
        return route.abort();
      }
      if (path === '/health') return reachable ? route.fulfill({headers,json:{status:'online',version:'12.5.0',freeOnly:true,aiConfigured:false,aiQuotaAvailable:false}}) : route.abort();
      if (path === '/browse') return route.fulfill({headers,status:403,body:'Forbidden'});
      return route.abort();
    });
    await page.route('**/js/translator-offline.js',route=>route.fulfill({contentType:'text/javascript',body:`
      export function loadedTesseractLanguage(){return null}
      export function inferLangFromUrl(){return 'en'}
      export async function translatePageOffline(src,options){
        if (options.tone==='adult_18') {
          if (window.hangNext) {
            window.hangNext=false;
            window.waitingForRestart=true;
            return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>{
              window.staleAborted=true;
              reject(new DOMException('cancelled','AbortError'));
            }));
          }
          window.freshRequests.push([options.force,!!options.resume,options.sourceLang]);
          if (window.holdFresh && window.freshRequests.length===1)
            await new Promise(resolve=>window.releaseFresh=resolve);
          if (window.failFreshAt===window.freshRequests.length) throw Error('จำลองการแปลไม่สำเร็จ');
        }
        if (window.dropAfter?.[0] === (window.mockCalls || 0)) {
          window.dropAfter.shift();
          throw Object.assign(new TypeError('Connection lost'), {code:'NETWORK_UNAVAILABLE'});
        }
        window.mockCalls=(window.mockCalls||0)+1;
        return {bubbles:[{id:'a',original:'Hello!',thai:'สวัสดี',xmin:90,ymin:90,xmax:450,ymax:320}],
          width:options.decodedImage.naturalWidth,height:options.decodedImage.naturalHeight};
      }`}));
    await page.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await page.tap('[data-tab="settings"]');
    const card = page.locator('#viewSettings [data-daily-usage]');
    await card.getByText(/ฟรี 100% ไม่จำกัด/).waitFor();
    assert.equal(await card.locator('progress').count(), 0);
    await card.tap();
    await card.getByText(/ฟรี 100% ไม่จำกัด/).waitFor();
    assert.equal(await card.locator('progress').count(), 0);
    assert.deepEqual(quotaRequests, [], 'Expected zero /quota HTTP requests in 100% free mode');
    console.log('PASS free 100% unlimited usage card with zero /quota requests and no progress bar');
    await page.tap('[data-tab="browser"]');
    await page.fill('#browserStartSearchInput','https://fixture.invalid/book');
    await page.press('#browserStartSearchInput','Enter');
    await page.waitForSelector('.browser-blocked-bar');
    const button = page.locator('#btnBrowserTranslatePage');
    assert.match(await button.innerText(),/แปลจากรูป/);
    for (const [width,height] of [[320,568],[390,844],[844,390],[375,812]]) {
      await page.setViewportSize({width,height});
      const b = await button.boundingBox();
      assert.ok(b.x>=0 && b.y+b.height<=height && b.x+b.width<=width && b.height>=36);
      assert.ok(await button.evaluate(el=>el.scrollWidth<=el.clientWidth), 'clipped at '+width);
    }
    const [picker] = await Promise.all([page.waitForEvent('filechooser'),button.tap()]);
    page.on('dialog',dialog=>dialog.accept('Test image'));
    await picker.setFiles('web_app/assets/demo_page_1.jpg');
    await page.waitForSelector('#btnReaderTranslateAll.done');
    await page.tap('#readerProgressStrip');
    await page.locator('#readerStatusSheet [data-daily-usage] strong',{hasText:'1 หน้า'}).waitFor();
    console.log('PASS blocked site → image picker → automatic Thai translation → daily count');

    await page.evaluate(async () => {
      const db = await import('./js/db.js');
      db.saveSettings({readingMode:'webtoon',autoTranslateAhead:false,autoHideReaderBars:false});
      await db.saveSeries({id:'long',sourceLang:'en',title:'Long',lastReadAt:Date.now()+5000,lastChapterId:'tall'});
      await db.saveChapter({id:'tall',seriesId:'long',title:'Tall strip',pageCount:19,translatedCount:0,streamMode:true,sourceUrl:'https://fixture.invalid/19'});
      const c=document.createElement('canvas');
      c.width=320;
      for(let i=0;i<19;i++) {
        c.width=i===0?540:320; c.height=i===0?9400:860;
        c.getContext('2d').fillRect(0,0,c.width,c.height);
        const imageBlob=await new Promise(resolve=>c.toBlob(resolve));
        await db.savePage({id:'p'+i,chapterId:'tall',index:i,width:c.width,height:c.height,imageBlob,translated:false});
      }
    });
    await page.reload();
    await page.tap('#btnHeroResume');
    await page.waitForSelector('.reader-canvas-tile');
    const first = page.locator('.reader-page-card').first();
    const pixels=await first.locator('canvas').evaluateAll(tiles=>tiles.reduce((sum,c)=>sum+c.width*c.height,0));
    assert.ok(pixels<=3600000 && pixels>3000000,'mobile strip budget: '+pixels);
    const initial = (await first.boundingBox()).height;
    for (const index of [2,5,8]) {
      await page.locator('#readerCanvas_'+index).evaluate(c=>c.scrollIntoView({block:'center'}));
      await page.waitForSelector('#readerCanvas_'+index+'[data-painted="1"]');
    }
    await page.waitForSelector('#readerCanvas_0[data-painted="0"]',{state:'attached'});
    assert.ok(Math.abs((await first.boundingBox()).height-initial)<2, 'eviction changed strip height');
    await first.evaluate(el=>el.scrollIntoView({block:'end'}));
    await page.waitForSelector('.reader-canvas-tile');
    assert.ok(Math.abs((await first.boundingBox()).height-initial)<2);
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--safe-top','59px');
      document.documentElement.style.setProperty('--safe-bottom','34px');
      Object.defineProperty(navigator, 'onLine', {value:false, configurable:true});
    });
    reachable = false;
    await page.tap('#btnReaderTranslateAll');
    await page.locator('#readerProgressSummary',{hasText:'รออินเทอร์เน็ต'}).waitFor();
    for (const [width,height] of [[320,568],[430,932],[393,852]]) {
      await page.setViewportSize({width,height});
      await page.waitForFunction(h=>Math.abs(readerOverlay.clientHeight-h)<2,height);
      assert.ok(await page.evaluate(()=>{
        const bar = document.getElementById('readerStreamBar');
        const r = btnReaderTranslateAll.getBoundingClientRect();
        return r.top >= 59 && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===btnReaderTranslateAll
          && bar.scrollWidth<=bar.clientWidth+1 && btnStreamNext.getBoundingClientRect().right<=innerWidth
          && [...bar.querySelectorAll('button')].every(b=>b.scrollWidth<=b.clientWidth+1);
      }), 'toolbar overflow or inaccessible translate button at '+width);
    }
    reachable = true;
    await page.evaluate(()=>{ window.dropAfter=[0,5,12]; });
    await page.tap('#btnReaderTranslateAll');
    await page.waitForSelector('#btnReaderTranslateAll.done',{timeout:30000});
    assert.equal(await page.evaluate(()=>window.mockCalls),19);
    assert.deepEqual(await page.evaluate(()=>window.dropAfter),[]);
    assert.deepEqual(errors,[]);
    console.log('PASS 19-page stream, safe areas, eviction, stale offline hint, three intermittent failures and manual resume');
    await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      await db.saveSeries({id:'private',privateShelf:true,tone:'adult_18',sourceLang:'es',title:'Prueba',lastReadAt:Date.now()+10000,lastChapterId:'spanish'});
      await db.saveChapter({id:'spanish',seriesId:'private',title:'138',pageCount:19,translatedCount:5});
      const old={id:'old',original:'Hasta luego',thai:'แล้วเจอกัน',xmin:100,xmax:800,ymin:60,ymax:130};
      const prior=await db.getPagesByChapter('tall');
      for (const [index,p] of prior.entries()) {
        await db.savePage({id:'es'+index,index,chapterId:'spanish',width:p.width,height:p.height,
          imageBlob:p.imageBlob,translated:index<5,bubbles:index<5?[{...old,manual:index===1}]:[],
          translationDraft:index===5?{ready:[],missing:[old]}:null});
      }
    });
    await page.tap('#btnReaderClose');
    await page.tap('[data-tab="settings"]');
    await page.tap('#privateEntry > summary');
    await page.tap('#privateEntry .care details summary');
    await page.fill('#newPin','123456');
    await page.tap('#changePin');
    await page.waitForFunction(()=>!!localStorage.getItem('hanru.private.pin'));
    await page.fill('#shelfPin','123456');
    await page.tap('#enterPrivate');
    await page.waitForFunction(()=>heroTitle.textContent==='Prueba');
    await page.tap('#btnHeroResume');
    await page.waitForFunction(()=>btnReaderTranslateAll.innerText.includes('14'));
    await page.evaluate(()=>{ window.hangNext=true; window.freshRequests=[]; });
    await page.tap('#btnReaderTranslateAll');
    await page.waitForFunction(()=>window.waitingForRestart);
    const visibility=hidden=>page.evaluate(value=>{
      Object.defineProperty(document,'hidden',{configurable:true,value});
      document.dispatchEvent(new Event('visibilitychange'));
    },hidden);
    await visibility(true);
    await visibility(false);
    await page.waitForSelector('#privateReaderLock[open]');
    assert.equal(await page.locator('#readerOverlay').evaluate(el=>getComputedStyle(el).opacity),'0');
    await page.keyboard.press('Escape');
    await page.fill('#readerUnlockPin','000000');
    await page.tap('#readerUnlockForm button[type=submit]');
    await page.locator('#readerUnlockError',{hasText:'PIN ไม่ถูกต้อง'}).waitFor();
    await page.fill('#readerUnlockPin','123456');
    await page.tap('#readerUnlockForm button[type=submit]');
    await page.waitForSelector('#privateReaderLock',{state:'hidden'});
    await page.tap('#readerMore > summary');
    await page.waitForSelector('#readerMore [data-restart-chapter]');
    await page.tap('#readerMore > summary');
    await page.tap('#readerProgressStrip');
    await page.evaluate(()=>{window.holdFresh=true;window.failFreshAt=2;});
    await page.tap('#readerStatusSheet [data-restart-chapter]');
    await page.waitForFunction(()=>!!window.releaseFresh);
    await page.locator('#readerSubtitle',{hasText:'รอบใหม่ 0/19'}).waitFor();
    const reset=await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      const vault=await import('./js/vault.js');
      const pages=await db.getPagesByChapter('spanish');
      const backups=(await vault.listArchive()).filter(x=>x.title.includes('ก่อนแปลใหม่'));
      return [(await db.getChapter('spanish')).translatedCount,
        pages.filter(p=>!p.translated && !p.bubbles.length && !p.translationDraft && p.imageBlob?.size && p.translationRunAt).length,
        backups.length,(await vault.archiveItem(backups.find(x=>x.title.endsWith('หน้า 2')).id)).data.bubbles[0].manual];
    });
    assert.deepEqual(reset,[0,19,6,true]);
    await page.waitForSelector('#readerCanvas_0[data-painted="1"]');
    assert.equal(await page.locator('#readerCanvas_0').evaluate(c=>c._page.bubbles.length),0);
    await page.tap('#readerProgressStrip');
    await page.locator('#translationRound',{hasText:'0/19'}).waitFor();
    assert.equal(await page.locator('#readerStatusPageGrid .is-done').count(),0);
    await page.evaluate(()=>window.releaseFresh());
    await page.waitForFunction(()=>btnReaderTranslateAll.textContent.includes('แปลต่อ 1 หน้า'),null,{timeout:30000});
    assert.match(await page.locator('#translationRound').textContent(),/18\/19/);
    const failed=await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      const p=await db.getPage('es1');
      return [p.translated,p.bubbles.length,(await db.getChapter('spanish')).translatedCount];
    });
    assert.deepEqual(failed,[false,0,18]);
    assert.match(await page.locator('#readerStatusPageGrid .status-page-tile').nth(1).innerText(),/จำลองการแปลไม่สำเร็จ/);
    if (process.env.ROUND_SHOT) {
      await page.waitForSelector('#toast.show',{state:'hidden'});
      await page.locator('#readerStatusPageGrid .status-page-tile').nth(1).scrollIntoViewIfNeeded();
      await page.screenshot({path:process.env.ROUND_SHOT});
    }
    await page.tap('#btnCloseReaderStatusSheet');
    await page.tap('#btnReaderTranslateAll');
    await page.waitForSelector('#btnReaderTranslateAll.done',{timeout:30000});
    const fresh=await page.evaluate(async()=>{
      const pages=await (await import('./js/db.js')).getPagesByChapter('spanish');
      return [window.staleAborted,window.freshRequests,pages.filter(p=>p.translated && !p.translationDraft && p.bubbles[0]?.thai==='สวัสดี').length];
    });
    assert.equal(fresh[0],true);
    assert.ok(fresh[1].length===20 && fresh[1].every(([force,resume,lang])=>force && !resume && lang==='es'));
    assert.equal(fresh[2],19);
    await page.tap('#btnReaderClose');
    const restored=await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      const vault=await import('./js/vault.js');
      const backup=(await vault.listArchive()).find(x=>x.title.endsWith('ก่อนแปลใหม่ หน้า 2'));
      await vault.undoEdit(backup.id);
      const p=await db.getPage('es1');
      return [p.bubbles[0].thai,p.bubbles[0].manual,(await p.imageBlob.arrayBuffer()).byteLength>0];
    });
    assert.deepEqual(restored,['แล้วเจอกัน',true,true]);
    assert.deepEqual(errors,[]);
    console.log('PASS private 18+ reader, PIN after app switch, stalled 5/19, cleared 19 pages, failed page stayed untranslated, fresh resume, manual edit recovery');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
