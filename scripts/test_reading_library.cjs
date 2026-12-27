const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {fixtureChannel}=require('./private_job_test_helpers.cjs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try {
  const page=await browser.newPage({viewport:{width:375,height:810},serviceWorkers:'block'});
  const jobs=[],errors=[],payloads=new Map(),receipts=new Map();
  const channel=fixtureChannel();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.route('https://api.github.com/**',route=>{
    const r=route.request(), headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'};
    if (r.method()==='OPTIONS') return route.fulfill({headers,status:204});
    if(r.method()==='POST') {
      const input=r.postDataJSON().inputs;
      if(input.job_box){
        const payload=channel.open(input.job_box);
        payloads.set(input.job_id,payload);receipts.set(input.job_id,JSON.parse(input.job_box));
        assert.ok(!JSON.stringify(input).includes('example.test'));
      } else {
        assert.equal(input.privacy,'2');assert.equal(input.images,undefined);assert.equal(input.referer,undefined);
        jobs.push(input);
      }
      return route.fulfill({headers,status:204});
    }
    if(r.url().includes('/channels/'))return route.fulfill({headers,json:{key:channel.key}});
    if(r.url().includes('/inputs/')){
      const job=new URL(r.url()).pathname.match(/inputs\/(.+)\.json$/)[1];
      return route.fulfill(receipts.has(job)?{headers,json:receipts.get(job)}:{headers,status:404});
    }
    if(r.url().includes('/contents/')) return route.fulfill({headers,status:404});
    return route.fulfill({headers,json:{visibility:'public'}});
  });
  await page.addInitScript(()=>{
    Object.defineProperty(window,'Notification',{configurable:true,value:{permission:'granted',requestPermission:async()=>'granted'}});
    const registration={pushManager:{getSubscription:async()=>null,subscribe:async()=>({toJSON:()=>({endpoint:'https://fcm.googleapis.com/fcm/send/fixture',keys:{auth:'test',p256dh:'test'}})})}};
    Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{ready:Promise.resolve(registration),addEventListener(){},register:async()=>registration}});
  });
  await page.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
  const check=await page.evaluate(async()=>{
    const db=await import('./js/db.js');
    const {recordReading}=await import('./js/reading-library.js');
    const {enhanceArt,moodFont}=await import('./js/reading-art.js');
    const {soundEffect}=await import('./js/genre-guides.js');
    const canvas=document.createElement('canvas');canvas.width=canvas.height=144;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#aaa';ctx.fillRect(0,0,144,144);ctx.fillStyle='#aea';ctx.fillRect(5,5,1,1);
    enhanceArt(ctx);
    db.saveSettings({ghToken:'test',backgroundNotify:true,wifiOnly:true});
    for(const id of ['alpha','beta']) {
      await db.saveSeries({id,title:id,category:'นิยาย',rating:id==='alpha'?5:0,review:'รีวิว',readingStatus:'later'});
      for(let i=0;i<4;i++){
        const chapter=await db.saveChapter({id:id+i,seriesId:id,title:id+i,createdAt:i+1,sourceUrl:'https://example.test/'+id+i,pageCount:1});
        await db.savePage({id:id+i+'p',index:0,chapterId:chapter.id,imageUrl:chapter.sourceUrl+'.jpg'});
        if (i===0) recordReading(chapter,0);
      }
    }
    return [soundEffect('BOOM!'),moodFont({mood:'โกรธ'}),ctx.getImageData(5,5,1,1).data[1],(await db.getSeries('alpha')).review,db.allowPrefetch()];
  });
  assert.deepEqual(check,['ตูม!','kanit',250,'รีวิว',false]);
  await page.reload();
  await page.waitForFunction(()=>document.querySelectorAll('#queueBooks input').length===2);
  assert.match(await page.locator('#personalPicks').textContent(),/beta/);
  assert.match(await page.locator('#readingLog').textContent(),/alpha0/);
  await page.click('[data-tab=library]');
  await page.click('#aheadQueue > summary');
  for (const input of await page.locator('#queueBooks input').all()) await input.check();
  await page.click('#queuePin');
  await page.waitForFunction(()=>document.getElementById('queueResult').textContent.includes('Wi-Fi'));
  await page.click('#queueSend');
  await page.waitForFunction(()=>document.getElementById('queueResult').textContent.includes('ส่งแล้ว 5'));
  assert.equal(jobs.length,5);
  assert.equal(jobs.at(-1).notify,'true');
  assert.equal(jobs.filter(j=>j.notify==='true').length,1);
  assert.deepEqual(JSON.parse(jobs[4].group).map(j=>j.id),jobs.slice(0,4).map(j=>j.job_id));
  assert.equal(payloads.size,5);
  assert.equal(new Set(jobs.slice(0,2).map(j=>payloads.get(j.job_id).referer.slice(0,-1))).size,2);
  assert.deepEqual(jobs.map(j=>payloads.get(j.job_id).images.length),[1,1,1,1,1]);
  assert.ok([...payloads.values()].every(p=>p.resultKey));
  assert.deepEqual(errors,[]);
  console.log('PASS reading calendar, local picks, art filter, SFX, Wi-Fi guard, combined five-chapter queue');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
