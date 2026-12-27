/** Installed-reader storage + real IndexedDB/WebCrypto, synthetic source and mocked network. */
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {fixtureChannel,sealResult}=require('./private_job_test_helpers.cjs');
(async()=>{
 const isWebKit=process.env.TEST_BROWSER==='webkit';
 // Installed iPhone PWAs use disk-backed IDB. Ephemeral WebKit profiles
 // cannot persist Blob/File records (see test_mobile_upgrade).
 const browser=isWebKit?null:await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 const options={viewport:{width:390,height:844},serviceWorkers:'block'};
 const ctx=isWebKit?await webkit.launchPersistentContext('',options):await browser.newContext(options);
 try {
 const channel=fixtureChannel(), jobs=new Map(), receipts=new Map(), reply=new Map(), posted=[];
 let allowReceipt=false;
 await ctx.route('**/js/app.js',route=>route.fulfill({contentType:'text/javascript',body:''}));
 await ctx.route('https://api.github.com/**',async route=>{
   const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'};
   const url=route.request().url();
   if(route.request().method()==='OPTIONS') return route.fulfill({status:204,headers});
   if(route.request().method()==='POST'){
     const input=route.request().postDataJSON().inputs;posted.push(input);
     if(input.job_box){jobs.set(input.job_id,channel.open(input.job_box));receipts.set(input.job_id,JSON.parse(input.job_box));}
     else {assert.equal(input.privacy,'2');assert.equal(input.images,undefined);}
     return route.fulfill({status:204,headers});
   }
   const path=new URL(url).pathname;
   if(!path.includes('/contents/'))return route.fulfill({headers,json:{visibility:'public'}});
   const id=path.match(/([^/]+)\.json$/)?.[1];
   if(path.includes('/channels/'))return route.fulfill({headers,json:{key:channel.key}});
   if(path.includes('/inputs/'))return route.fulfill(allowReceipt&&receipts.has(id)?{headers,json:receipts.get(id)}:{headers,status:404});
   if(path.includes('/results/'))return route.fulfill(reply.has(id)?{headers,json:reply.get(id)}:{headers,status:404});
   return route.fulfill({status:404,headers});
 });
 const origin=process.env.MANGA_TEST_URL||'http://127.0.0.1:4189/';
 let page=await ctx.newPage(); await page.goto(origin);
 await page.evaluate(async()=>{
   const db=await import('./js/db.js');
   db.saveSettings({ghToken:'fixture-token'});
   await db.saveSeries({id:'demo',title:'Synthetic only',lastChapterId:'56'});
   await db.saveChapter({id:'56',seriesId:'demo',title:'56 pages',pageCount:56,translatedCount:43,lastPageIndex:42,sourceUrl:'https://example.invalid/demo'});
   const blob=new Blob(['synthetic-pinned-image'],{type:'image/png'});
   for(let i=0;i<56;i++) await db.savePage({id:'p'+i,chapterId:'56',index:i,imageUrl:'https://example.invalid/p'+i,translated:i<43,ocrVersion:3,engineUsed:'github_cloud',imageBlob:i===42?blob:null,
     bubbles:i<43?[{id:'b'+i,original:'Hello!',thai:i===42?'คำที่แก้เอง':'สวัสดี',manual:i===42,xmin:1,ymin:1,xmax:100,ymax:100}]:[]});
   const api=await import('./js/background-jobs.js');
   await api.startBackground(await db.getChapter('56'),[],'ru',false,()=>{});
   if(api.pendingJob('56')?.phase!=='sending_payload') throw Error('Accepted dispatch is not proof of input receipt');
 });
 assert.equal(posted.length,2);
 assert.ok(!JSON.stringify(posted).includes('example.invalid'));
 const job=[...jobs.values()][0];
 assert.equal(job.images.length,13);
 assert.equal(job.images[0],'https://example.invalid/p43');
 await page.close();allowReceipt=true;page=await ctx.newPage();await page.goto(origin);
 await page.evaluate(async()=>{
   const api=await import('./js/background-jobs.js');await api.collectBackground();
   if(api.pendingJob('56')?.phase!=='submitted')throw Error('Did not resume input confirmation after reopen');
 });
 // Real AES-GCM browser decrypt and DB commit; no live source or service is contacted.
 const result={job:job.job,pages:job.images.map((_,index)=>({index,ok:true,bubbles:[{id:'r'+index,original:'«Я!»',thai:'ฉัน!',xmin:20,ymin:20,xmax:180,ymax:180}]}))};
 reply.set(job.job,sealResult(job,result));
 await page.close();page=await ctx.newPage();await page.goto(origin);
 const verified=await page.evaluate(async()=>{
   const db=await import('./js/db.js'), api=await import('./js/background-jobs.js'), backup=await import('./js/library-backup.js');
   await api.collectBackground();
   const before=await db.getChapter('56'), manual=await db.getPage('p42'), pages=await db.getPagesByChapter('56');
   // Model an exported file that was saved to disk, independent of IDB-backed Blob references.
   const file=await backup.exportLibrary();
   const data=await backup.readLibraryBackup(new Blob([await file.arrayBuffer()]));
   await db.deleteSeries('demo');await backup.restoreLibrary(data);
   const after=await db.getChapter('56'), restored=await db.getPage('p42');
   return {count:before.translatedCount,done:pages.filter(p=>p.translated).length,
    position:before.lastPageIndex,restoredPosition:after.lastPageIndex,manual:manual.bubbles[0].thai,restored:restored.bubbles[0].thai,
    blob:await restored.imageBlob.text(),last:pages.find(p=>p.index===55).bubbles[0].thai,hasJob:!!api.pendingJob('56')};
 });
 assert.deepEqual(verified,{count:56,done:56,position:42,restoredPosition:42,manual:'คำที่แก้เอง',restored:'คำที่แก้เอง',blob:'synthetic-pinned-image',last:'ฉัน!',hasJob:false});
 // A manual edit made while a job is running must win. An unreadable/corrupt
 // encrypted response must leave the existing chapter untouched.
 await page.evaluate(async()=>{
   const db=await import('./js/db.js'),api=await import('./js/background-jobs.js');
   await db.saveChapter({id:'editing',seriesId:'demo',title:'Edit race',pageCount:2});
   for(const i of [0,1])await db.savePage({id:'e'+i,chapterId:'editing',index:i,imageUrl:'https://example.invalid/edit'+i});
   await api.startBackground(await db.getChapter('editing'),[],'en',false,()=>{});
   const prior=await db.getPage('e0');
   await db.savePage({...prior,translated:true,bubbles:[{id:'manual',manual:true,original:'Hello',thai:'ผู้ใช้แก้เอง',xmin:10,ymin:10,xmax:160,ymax:160}]});
 });
 const editJob=[...jobs.values()].at(-1);
 const automatic={job:editJob.job,pages:[0,1].map(index=>({index,ok:true,bubbles:[{id:'auto',original:'Hello',thai:'อัตโนมัติ',xmin:10,ymin:10,xmax:160,ymax:160}]}))};
 reply.set(editJob.job,sealResult(editJob,automatic));
 const edited=await page.evaluate(async()=>{
   const db=await import('./js/db.js'),api=await import('./js/background-jobs.js');await api.collectBackground();
   return [(await db.getPage('e0')).bubbles[0].thai,(await db.getPage('e1')).bubbles[0].thai,(await db.getChapter('editing')).translatedCount];
 });
 assert.deepEqual(edited,['ผู้ใช้แก้เอง','อัตโนมัติ',2]);
 await page.evaluate(async()=>{
   const db=await import('./js/db.js'),api=await import('./js/background-jobs.js');
   await db.saveChapter({id:'tamper',seriesId:'demo',title:'Wrong key',pageCount:1});
   await db.savePage({id:'x',chapterId:'tamper',index:0,imageUrl:'https://example.invalid/x'});
   await api.startBackground(await db.getChapter('tamper'),[],'en',false,()=>{});
 });
 const bad=[...jobs.values()].at(-1);
 reply.set(bad.job,sealResult({...bad,resultKey:require('node:crypto').randomBytes(32).toString('base64')},{job:bad.job,pages:[{index:0,ok:true,bubbles:automatic.pages[0].bubbles}]}));
 assert.deepEqual(await page.evaluate(async()=>{const db=await import('./js/db.js'),api=await import('./js/background-jobs.js');await api.collectBackground();return [(await db.getPage('x')).translated,!!api.pendingJob('tamper')]}),[false,false]);
 console.log('PASS: browser WebCrypto+IndexedDB, interrupted upload receipt, 43/56 recovery, reopen, backup/restore, concurrent manual edit, wrong-key rejection');
 } finally { await ctx.close(); if(browser) await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
