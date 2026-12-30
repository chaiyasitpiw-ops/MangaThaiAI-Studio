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
    let quota = {available:true,remaining:7241,limit:10000};
    await page.addInitScript(() => { if (window === window.top) navigator.serviceWorker.register = async () => ({}); });
    await page.route(/^https:/, route => {
      const path = new URL(route.request().url()).pathname;
      const headers = {'Access-Control-Allow-Origin':'*'};
      if (path === '/quota') return route.fulfill({headers,json:quota});
      if (path === '/health') return reachable ? route.fulfill({headers,json:{status:'online',aiConfigured:true}}) : route.abort();
      if (path === '/browse') return route.fulfill({headers,status:403,body:'Forbidden'});
      return route.abort();
    });
    await page.route('**/js/translator-offline.js',route=>route.fulfill({contentType:'text/javascript',body:`
      export function loadedTesseractLanguage(){return null}
      export function inferLangFromUrl(){return 'en'}
      export async function translatePageOffline(src,options){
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
    await card.getByText(/7,241/).waitFor();
    assert.equal(await card.locator('progress').getAttribute('value'),'7241');
    quota = {available:false};
    await card.tap();
    await card.getByText(/ไม่แจ้ง/).waitFor();
    assert.equal(await card.locator('progress').isVisible(),false);
    quota = {available:true,remaining:0,limit:10000};
    await card.tap();
    await card.getByText(/เหลือ 0 /).waitFor();
    console.log('PASS quota remaining, unavailable and zero');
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
        c.height=i===0?9400:860;
        c.getContext('2d').fillRect(0,0,c.width,c.height);
        const imageBlob=await new Promise(resolve=>c.toBlob(resolve));
        await db.savePage({id:'p'+i,chapterId:'tall',index:i,width:c.width,height:c.height,imageBlob,translated:false});
      }
    });
    await page.reload();
    await page.tap('#btnHeroResume');
    await page.waitForSelector('.reader-canvas-tile');
    const first = page.locator('.reader-page-card').first();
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
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
