/** Actual in-app browser/calendar controls, synthetic local records only. */
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
(async()=>{
 const name=process.env.TEST_BROWSER||'chromium';
 const browser=await (name==='webkit'?webkit:chromium).launch(name==='webkit'?{}:{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  try{
   const page=await ctx.newPage();
   const base=process.env.MANGA_TEST_URL||'http://127.0.0.1:4189/';
   const origin=new URL(base).origin;
   await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.fulfill({status:200,body:'',contentType:'text/html'}));
   await page.route('**/js/app.js',r=>r.fulfill({contentType:'text/javascript',body:''}));
   let approve=false;
   page.on('dialog',d=>approve?d.accept():d.dismiss());
   await page.goto(base);
   const fixture=await page.evaluate(async()=>{
     const db=await import('./js/db.js');
     const day=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
     const now=new Date(), today=day(now);now.setDate(now.getDate()-1);const yesterday=day(now);
     const mainKey='mangathai_x_browser_history_v1', tabsKey='mangathai_x_browser_tabs_v1';
     const privateKey='hanru_private_history';
     const old='https://old.example.test/hidden';
     const recent=[{kind:'url',value:old,label:'Old example'}];
     localStorage.setItem(mainKey,JSON.stringify(recent));
     localStorage.setItem(privateKey,JSON.stringify([{kind:'url',value:'https://private.example.test/',label:'Private'}]));
     db.saveSettings({searchHistory:[old],privateHistory:['private import']});
     localStorage.setItem(tabsKey,JSON.stringify({activeTabId:'home',tabs:[
       {id:'home',mode:'home',history:[{mode:'web',url:old},{mode:'home',url:'',query:''}],historyIndex:1},
       {id:'current',mode:'web',url:'https://current.example.test/',title:'Current',history:[{mode:'web',url:old},{mode:'web',url:'https://current.example.test/'}],historyIndex:1,searchResults:[{title:'old result'}],searchTerm:'old search'}
     ]}));
     localStorage.setItem('hanru.daily.main',JSON.stringify({[today]:{ch:2},[yesterday]:{ch:1}}));
     localStorage.setItem('hanru.daily.private',JSON.stringify({[today]:{privateCh:4}}));
     const s=await db.saveSeries({id:'history-series',title:'Saved title',lastChapterId:'ch',lastReadAt:Date.now()});
     const c=await db.saveChapter({id:'ch',seriesId:s.id,title:'Saved chapter',createdAt:10000,pageCount:3,lastPageIndex:2,translatedCount:1});
     await db.savePage({id:'saved-page',chapterId:c.id,index:2,imageUrl:'https://current.example.test/p3.jpg',translated:true, bubbles:[{id:'b',original:'Hello',thai:'สวัสดี',manual:true,xmin:1,ymin:1,xmax:500,ymax:400}]});
     const {createBrowserTabs}=await import('./js/browser-tabs.js');
     const {readingLibrary}=await import('./js/reading-library.js');
     window.histBrowser=createBrowserTabs({showToast:()=>{}});
     window.histBrowser.openBrowser();
     readingLibrary([s], new Map([[s.id,[c]]]), {openChapter(){}});
     document.getElementById('readingDate').value=today;document.getElementById('readingDate').onchange();
     return {today,yesterday,mainKey,tabsKey,privateKey,old};
   });
   const click=async id=>{await page.evaluate(id=>document.getElementById(id).click(),id);};
   const raw=key=>page.evaluate(key=>localStorage.getItem(key),key);
   await click('btnBrowserClearRecent');
   assert.ok((await raw(fixture.mainKey)).includes(fixture.old),'cancel must retain data');
   approve=true;
   await click('btnBrowserClearRecent');
   assert.equal(await raw(fixture.mainKey),null);
   let tabs=JSON.parse(await raw(fixture.tabsKey));assert.equal(tabs.tabs.length,2);
   assert.ok(tabs.tabs.every(t=>t.history.length===1&&t.historyIndex===0));
   assert.ok(!JSON.stringify(tabs).includes('old.example.test'));
   assert.ok(!JSON.stringify(tabs).includes('old result'));
   assert.equal(tabs.tabs.find(t=>t.id==='current').url,'https://current.example.test/');
   assert.equal(await page.locator('.browser-history-item').count(),0);
   assert.ok((await raw(fixture.privateKey)).includes('Private'));
   assert.deepEqual(await page.evaluate(async()=>{const d=await import('./js/db.js');return [d.getSettings().searchHistory,d.getSettings().privateHistory,
     JSON.parse(localStorage.getItem('hanru.private.settings.v1')).searchHistory]}),[[],undefined,['private import']]);
   await page.evaluate(()=>window.histBrowser.openUrl('https://new.example.test/'));
   assert.ok((await raw(fixture.mainKey)).includes('new.example.test'));
   assert.ok(!(await raw(fixture.mainKey)).includes('old.example.test'));
   // Calendar: selected date only, followed by all; library itself unchanged.
   approve=false;await click('btnClearReadingDay');
   assert.ok(JSON.parse(await raw('hanru.daily.main'))[fixture.today]);
   approve=true;await click('btnClearReadingDay');
   let log=JSON.parse(await raw('hanru.daily.main'));assert.equal(log[fixture.today],undefined);assert.equal(log[fixture.yesterday].ch,1);
   await click('btnClearReadingHistory');
   assert.equal(await raw('hanru.daily.main'),null);
   assert.ok((await raw('hanru.daily.private')).includes('privateCh'));
   assert.match(await page.locator('#readingLog').textContent(),/ไม่มีประวัติ/);
   const preserved=await page.evaluate(async()=>{const d=await import('./js/db.js');return [(await d.getSeries('history-series')).lastChapterId,(await d.getChapter('ch')).lastPageIndex,(await d.getPage('saved-page')).bubbles[0].thai,(await d.getPage('saved-page')).bubbles[0].manual]});
   assert.deepEqual(preserved,['ch',2,'สวัสดี',true]);
   // A new reading action produces new history. Private shelf clear is scoped.
   await page.evaluate(async()=>{const d=await import('./js/db.js');const {recordReading}=await import('./js/reading-library.js');recordReading(await d.getChapter('ch'),2);sessionStorage.setItem('hanru.enterPrivate','1');});
   await page.reload();
   await page.evaluate(async()=>{
     const {createBrowserTabs}=await import('./js/browser-tabs.js');
     const {clearReadingHistory}=await import('./js/reading-library.js');
     const b=createBrowserTabs({showToast:()=>{}});
     b.openBrowser();b.clearBrowsingHistory();clearReadingHistory();
   });
   assert.equal(await raw(fixture.privateKey),null);
   assert.equal(await raw('hanru.daily.private'),null);
   assert.ok((await raw(fixture.mainKey)).includes('new.example.test'));
   assert.ok((await raw('hanru.daily.main')).includes('ch'));
   assert.deepEqual(await page.evaluate(async()=>{const d=await import('./js/db.js');return d.getSettings().searchHistory}),[]);
   console.log('PASS history controls:',name,'cancel, clear web/search/back entries, current tabs retained, selected day/all, shelf isolation, saved translation and reading position intact');
  }finally{await ctx.close();}
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
