/** Mobile reader, portable library, and cloud job recovery on a fresh client. */
const assert = require('node:assert/strict');
const {fixtureChannel,sealResult,eventually}=require('./private_job_test_helpers.cjs');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined, args:['--no-sandbox']});
  const ctx = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  const origin = process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/';
  const errors = [];
  ctx.on('page', p=>p.on('pageerror',e=>errors.push(e.message)));
  let visibility = 'private', job, envelope, payload, inputReceipt, channelJob, channelAvailable = false, resultAvailable = false;
  const dispatches = [];
  const channel = fixtureChannel();
  const channelKey = channel.key;
  await ctx.route('https://api.github.com/**', route=>{
    if (route.request().method()==='OPTIONS') return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}});
    const headers = {'Access-Control-Allow-Origin':'*'};
    if (route.request().method()==='POST') {
      const inputs = route.request().postDataJSON().inputs;
      dispatches.push(inputs.job_id);
      if (route.request().url().includes('hanru_notify.yml')) {channelJob = inputs.job_id; envelope=inputs.push_box; inputReceipt=JSON.parse(inputs.job_box); payload=channel.open(inputs.job_box); assert.ok(!JSON.stringify(inputs).includes('example.test'));}
      else job = inputs;
      return route.fulfill({status:204,headers});
    }
    if (!route.request().url().includes('/contents/')) return route.fulfill({headers,json:{visibility}});
    if (route.request().url().includes('/channels/')) return route.fulfill(channelAvailable ? {headers,json:{key:channelKey}} : {headers,status:404});
    if (route.request().url().includes('/inputs/')) return route.fulfill(inputReceipt ? {headers,json:inputReceipt} : {headers,status:404});
    if (!resultAvailable || !job) return route.fulfill({headers,status:404});
    return route.fulfill({headers,json:sealResult(payload,{job:job.job_id,pages:[{index:0,ok:true,bubbles:[{id:'new',xmin:5,ymin:5,xmax:300,ymax:300,thai:'คำแปลใหม่'}]}]})});
  });
  try {
    let page = await ctx.newPage();
    await page.goto(origin);
    await page.evaluate(async()=>{
      const db = await import('./js/db.js');
      db.saveSettings({ghToken:'test-token',readingMode:'webtoon',autoTranslateAhead:false});
      const image = await (await fetch('./assets/demo_page_1.jpg')).blob();
      await db.saveSeries({id:'hundred',title:'Long',lastReadAt:Date.now(),lastChapterId:'long'});
      await db.saveChapter({id:'long',seriesId:'hundred',title:'100 pages',lastPageIndex:50,pageCount:100,translatedCount:99,sourceUrl:'https://example.test/test-long'});
      const bubble = {id:'b',original:'Hello',thai:'หวัดดี',xmin:100,ymin:100,xmax:700,ymax:500};
      for(let i=0;i<100;i++) await db.savePage({id:'t'+i,chapterId:'long',index:i,imageUrl:location.origin+'/assets/demo_page_1.jpg',
        imageBlob:i===1?image:null,width:640,height:900,translated:i!==99,bubbles:i===99?[]:[bubble]});
      await db.saveVoicePair('hundred','A','B','เพื่อนสนิท');
      await db.saveGlossaryEntry({seriesId:'hundred',source:'Tom',target:'ทอม'});
    });
    await page.reload();
    await page.locator('#btnHeroResume').click();
    await page.waitForSelector('#readerCanvas_50[data-painted="1"]');
    const canvas=page.locator('#readerCanvas_50');
    await canvas.scrollIntoViewIfNeeded();
    const box=await canvas.boundingBox(), x=box.x+box.width*.3,y=box.y+box.height*.25;
    await page.mouse.move(x,y); await page.mouse.down();
    await page.waitForSelector('.reader-peek');
    await page.mouse.up();
    await page.waitForSelector('.reader-peek',{state:'detached'});
    const edit=page.getByRole('button',{name:'แก้ตรงนี้'});
    await edit.click();
    await page.waitForFunction(()=>document.querySelector('#editorOverlay.open #edOriginalText')?.value==='Hello');
    await page.locator('#btnEditorCancel').click();
    for(const i of [75,4,97]) {
      await page.locator('#readerCanvas_'+i).scrollIntoViewIfNeeded();
      await page.waitForSelector('#readerCanvas_'+i+'[data-painted="1"]');
    }
    assert.ok(await page.locator('.reader-canvas[data-painted="1"]').count()<=8);
    await page.evaluate(async()=>{
      (await import('./js/db.js')).saveSettings({backgroundNotify:true,autoBackground:true});
    });
    const mockPush = () => {
      Object.defineProperty(window,'Notification',{configurable:true,value:{permission:'granted',requestPermission:async()=>'granted'}});
      const registration = {pushManager:{getSubscription:async()=>null,subscribe:async()=>({toJSON:()=>({endpoint:'https://fcm.googleapis.com/fcm/send/example',keys:{auth:'test',p256dh:'test'}})})}};
      Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{ready:Promise.resolve(registration),addEventListener(){},register:async()=>registration}});
    };
    const blocked = await page.evaluate(async()=>{
      const {startBackground,pendingJob}=await import('./js/background-jobs.js');
      try { await startBackground({id:'long'},[],'en',false,()=>{}); }
      catch(e) { return !pendingJob('long') && e.message.includes('สาธารณะ'); }
    });
    assert.equal(blocked,true);
    assert.equal(dispatches.length,0);
    visibility = 'public';
    await page.evaluate(mockPush);
    await ctx.addInitScript(mockPush);
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('#btnReaderTranslateAll').click();
    await page.waitForFunction(()=>document.getElementById('btnBackgroundJob').textContent.includes('เปิดแอปไว้'));
    assert.equal(dispatches.length,1);
    assert.equal(job.notify,'true');
    assert.equal(channelJob,undefined);
    assert.equal(job.push_box,undefined); assert.equal(job.images,undefined); assert.equal(job.privacy,'2');
    await page.close();
    channelAvailable=true;
    page=await ctx.newPage(); await page.goto(origin);
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('hanru.background.long'))?.phase==='submitted');
    await page.close();
    page=await ctx.newPage(); await page.goto(origin);
    await page.locator('#btnHeroResume').click();
    await page.waitForFunction(()=>document.getElementById('btnBackgroundJob').textContent.includes('พร้อมแจ้งเตือน'));
    assert.deepEqual(dispatches,[channelJob,channelJob]);
    assert.equal(payload.images.length,1); assert.equal(payload.referer,'https://example.test/test-long');
    assert.equal(channelJob,job.job_id);
    const device=channel.open(envelope);
    assert.equal(device.chapterId,'long');
    assert.equal(device.subscription.keys.auth,'test');
    assert.equal(Buffer.from(device.d,'base64url').length,32);
    await page.close();
    resultAvailable=true;
    page=await ctx.newPage(); await page.goto(origin);
    await eventually(()=>page.evaluate(async()=> (await (await import('./js/db.js')).getPage('t99')).translated));
    const archive=await page.evaluate(async()=>{
      const db=await import('./js/db.js'), io=await import('./js/library-backup.js');
      const file=await io.exportLibrary();
      const data=await io.readLibraryBackup(file);
      const duplicate=await io.restoreLibrary(data,true);
      const count=data.chapters.length;
      const position=(await db.getChapter('long')).lastPageIndex;
      await db.deleteSeries('hundred');
      const preview=await io.restoreLibrary(data,true);
      await io.restoreLibrary(data);
      const restored=await db.getPage('t1'), chapter=await db.getChapter('long');
      return {newItems:preview-duplicate, total:count, image:restored.imageBlob.size, text:restored.bubbles[0].thai,
        position,restoredPosition:chapter.lastPageIndex,translated:chapter.translatedCount, again:await io.restoreLibrary(data,true),
        term:(await db.getGlossary('hundred'))[0].target,voice:(await db.getVoicePairs('hundred'))[0].register};
    });
    assert.equal(archive.newItems,1);assert.equal(archive.again,0);
    assert.ok(archive.image>100);assert.equal(archive.translated,100);assert.equal(archive.position,archive.restoredPosition);
    assert.equal(archive.text,'หวัดดี');assert.equal(archive.term,'ทอม');assert.equal(archive.voice,'เพื่อนสนิท');
    assert.deepEqual(errors,[]);
    console.log('PASS: 100-page scroll, hold-to-peek, region edit, closed-client result recovery and portable library restore');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
