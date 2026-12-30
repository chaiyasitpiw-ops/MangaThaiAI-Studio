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
    // The home button must open an independent private chapter even if a
    // higher-ranked general copy already exists. Only OCR and HTTP are stubbed.
    const sourceUrl=process.env.HANRU_FIXTURE_URL || 'https://submanhwa-mock.example/serie/demo/138';
    await page.close();
    const home=await browser.newPage({viewport:{width:1917,height:885},serviceWorkers:'block'});
    home.setDefaultTimeout(12000);
    home.on('pageerror',err=>errors.push(err.message));
    const requests=[];
    await home.route('https://**',route=>route.abort());
    await home.route('**/fixture/health',route=>route.fulfill({json:{status:'online'}}));
    await home.route('**/fixture/translate',route=>{
      const {items,tone,sl}=route.request().postDataJSON();
      requests.push({tone,sl});
      return route.fulfill({json:{translations:items.map(()=>'คุณมาเร็วมากเลย'),model:'fixture'}});
    });
    await home.addInitScript(()=>{
      window.Worker=class {
        terminate(){}
        postMessage({warm,bitmap}) {
          bitmap?.close();
          const regions=[{id:'box',original:'Llegaste muy rápido',xmin:120,xmax:700,ymin:30,ymax:145,confidence:.99}];
          queueMicrotask(()=>this.onmessage?.({data:warm?{warmed:true}:{result:{regions,watermarks:[]}}}));
        }
      };
    });
    await home.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await home.evaluate(async sourceUrl=>{
      const db=await import('./js/db.js');
      db.saveSettings({workerUrl:location.origin+'/fixture',autoHideReaderBars:false});
      const imageBlob=await (await fetch('./assets/demo_page_1.jpg')).blob();
      await db.saveSeries({id:'general',title:'Demo',privateShelf:false,tone:'natural',memory:'general'});
      await db.saveChapter({id:'first',seriesId:'general',title:'138',sourceUrl,importKey:db.chapterSourceKey(sourceUrl),
        pageCount:19,translatedCount:19,journal:{notes:['general'],visits:[]}});
      for(let index=0;index<19;index++) await db.savePage({id:'old'+index,chapterId:'first',index,imageBlob,
        translated:true,bubbles:[{manual:true,original:'Buenos días',thai:'คำแปลเก่า'}]});
    },sourceUrl);
    await home.click('[data-tab=settings]');
    await home.click('#privateEntry > summary');
    await home.click('#enterPrivate');
    await home.waitForFunction(()=>document.getElementById('roomTitle').textContent==='ชั้นส่วนตัว');
    const submit=async link=>{
      await home.fill('#homeUrlInput',link);
      assert.equal(await home.innerText('#btnFetchUrl'),'แปลตอนนี้');
      await home.click('#btnFetchUrl');
      await home.waitForSelector('#readerOverlay.open');
      await home.waitForSelector('#btnReaderTranslateAll.done',{timeout:45000});
      assert.match(await home.innerText('#readerSubtitle'),/19\/19/);
      await home.click('#btnReaderClose');
    };
    await submit(sourceUrl);
    assert.ok(requests.length && requests.every(r=>r.sl==='es' && r.tone==='adult_18'));
    const count=requests.length;
    await submit(sourceUrl+'/?utm_source=fixture#page2');
    assert.equal(requests.length,count);
    const checks=await home.evaluate(async sourceUrl=>{
      const db=await import('./js/db.js');
      const {chapter,series}=await db.findSavedChapter(sourceUrl);
      const pages=await db.getPagesByChapter(chapter.id);
      const again=await db.importChapter({sourceUrl,images:['unused']},{title:'Demo',privateShelf:true});
      return [series.privateShelf,series.memory,chapter.id!=='first',chapter.journal.notes.length,
        (await db.getChaptersBySeries(series.id)).length,again.chapter.id===chapter.id,
        pages.filter(p=>p.translated && p.imageBlob && p.bubbles[0]?.thai!=='คำแปลเก่า').length,
        (await db.getPage('old0')).bubbles[0].thai,(await db.getSeries('general')).privateShelf];
    },sourceUrl);
    assert.deepEqual(checks,[true,'',true,0,1,true,19,'คำแปลเก่า',false]);
    await home.click('#leavePrivate');
    await home.waitForFunction(()=>document.getElementById('roomTitle').textContent==='ห้องอ่านของฉัน');
    assert.equal(await home.evaluate(async url=>(await (await import('./js/db.js')).findSavedChapter(url)).chapter.id,sourceUrl),'first');
    assert.deepEqual(errors,[]);
    console.log('PASS home link, independent private Spanish translation 19/19, reopen and general copy intact');
  } finally {
    await browser.close();
  }
})();
