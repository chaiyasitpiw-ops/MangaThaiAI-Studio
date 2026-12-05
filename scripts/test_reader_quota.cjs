/** Playwright + Chromium; serve web_app at MANGA_TEST_URL (default 127.0.0.1:4189). */
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, args:['--no-sandbox']});
  try {
    const page = await browser.newPage({ viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block' });
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    await page.route('**/js/app.js', route=>route.fulfill({contentType:'text/javascript',body:''}));
    await page.route(/^https:\/\/fonts\./, route=>route.abort());
    const url = 'https://fixture-worker.test';
    const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'};
    const retryAt = Date.now() + 3600000;
    let stage = 'first';
    let calls = 0;
    await page.route(url+'/**', async route=>{
      if (route.request().method()==='OPTIONS') return route.fulfill({status:204,headers});
      assert.equal(new URL(route.request().url()).pathname,'/ocr');
      assert.equal(route.request().postDataJSON().scanStoryText,true);
      calls++;
      if (stage==='first' && calls===2) return route.fulfill({status:429,json:{code:'AI_DAILY_QUOTA',retryAt},headers});
      return route.fulfill({json:{storyScan:{status:'no_dialogue',blocks:[]}},headers});
    });
    await page.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await page.evaluate(async ({url}) => {
      const db=await import('./js/db.js');
      const {createReaderEditor}=await import('./js/reader-editor.js');
      db.saveSettings({engine:'offline',workerUrl:url,spaceUrl:'',readingMode:'manga_ltr'});
      const series=await db.saveSeries({id:'quota-series',title:'Quota fixture'});
      const chapter=await db.saveChapter({id:'quota-chapter',seriesId:series.id,title:'Chapter',pageCount:3});
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=256;
      const c=canvas.getContext('2d'); c.fillStyle='#939393'; c.fillRect(0,0,256,256);
      const imageBlob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      for(let i=0;i<3;i++) await db.savePage({id:'quota'+i,chapterId:chapter.id,index:i,imageBlob});
      window.toasts=[];
      window.done=async()=> (await db.getPagesByChapter(chapter.id)).map(p=>p.translated);
      const reader=createReaderEditor({showToast:m=>window.toasts.push(m)});
      await reader.openChapter(series,chapter);
    }, {url});
    const translate=page.locator('#btnReaderTranslateAll');
    await translate.click();
    await page.waitForFunction(()=>window.toasts.some(m=>m.includes('โควตาแปลฟรีหมด')));
    assert.deepEqual(await page.evaluate(()=>window.done()),[true,false,false]);
    assert.equal(calls,2,'Page three must not hit the exhausted provider');
    await translate.click();
    await page.waitForFunction(()=>window.toasts.filter(m=>m.includes('โควตาแปลฟรีหมด')).length===2);
    assert.equal(calls,2,'Retry button must not send requests until reset');
    stage='after';
    await page.evaluate(time=>{Date.now=()=>time+1;},retryAt);
    await translate.click();
    await page.waitForFunction(()=>window.toasts.some(m=>m.includes('ตรวจและแปลครบ 3 หน้า')));
    assert.deepEqual(await page.evaluate(()=>window.done()),[true,true,true]);
    assert.equal(calls,4,'Resume should only run the remaining two pages');
    assert.deepEqual(errors,[]);
    console.log('PASS: first page survives daily quota, no repeat before reset, resume remaining pages only.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
