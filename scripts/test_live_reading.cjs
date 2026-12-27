/** Browser fixture; real reader/IDB, deterministic mock OCR+translation, no real chapter. */
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {eventually}=require('./private_job_test_helpers.cjs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await page.route(/^https:\/\/fonts\./,r=>r.abort());
  await page.route('**/js/app.js',r=>r.fulfill({contentType:'text/javascript',body:''}));
  await page.route('**/js/translator-offline.js',r=>r.fulfill({contentType:'text/javascript',body:`
    export function inferLangFromUrl(){return 'en'}
    window.liveCalls=[];window.livePrefetch=[];
    export async function translatePageOffline(src,opts){
      const [i]=new Uint8Array(await src.slice(-1).arrayBuffer());
      window.liveCalls.push({i,live:!!opts.liveRead});
      const first={id:'first'+i,original:'Hello!',thai:'สวัสดี '+i,xmin:20,ymin:20,xmax:300,ymax:250};
      const second={id:'second'+i,original:'I will go.',thai:'ฉันจะไป',xmin:350,ymin:20,xmax:700,ymax:250};
      if(i===0 && window.holdLive){
        window.holdLive=false;
        await opts.onCheckpoint({version:'fixture',ready:[first],missing:[{...second,thai:''}],watermarks:[]});
        await new Promise(resolve=>window.releaseLive=resolve);
        const next=await opts.nextImage?.();
        window.livePrefetch.push(next?.naturalWidth??null);
      }
      return {bubbles:[first,second],width:opts.decodedImage.naturalWidth,height:opts.decodedImage.naturalHeight};
    }
  `}));
  await page.goto(process.env.MANGA_TEST_URL||'http://127.0.0.1:4189/');
  await page.evaluate(async()=>{
    const db=await import('./js/db.js'), {createReaderEditor}=await import('./js/reader-editor.js');
    db.saveSettings({readingMode:'manga_ltr',autoTranslateAhead:false,wifiOnly:false,translationMode:'balanced'});
    const series=await db.saveSeries({id:'live',title:'Synthetic live reading'});
    for(const chapterId of ['live','full']){
      await db.saveChapter({id:chapterId,seriesId:series.id,title:chapterId,pageCount:15});
      for(let i=0;i<15;i++){
        const canvas=document.createElement('canvas');canvas.width=200+i;canvas.height=300;
        canvas.getContext('2d').fillRect(0,0,200,300);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        await db.savePage({id:chapterId+i,chapterId,index:i,imageBlob:new Blob([blob,Uint8Array.of(i)],{type:'image/png'})});
      }
    }
    window.liveReader=createReaderEditor({showToast:()=>{}});
    window.liveOpen=async id=>window.liveReader.openChapter(series,await db.getChapter(id));
    await window.liveOpen('live');
    window.holdLive=true;
  });
  await page.locator('#btnReaderRealtimeScan').click();
  await page.waitForFunction(()=>!!window.releaseLive);
  await eventually(()=>page.evaluate(async()=>{const db=await import('./js/db.js');const p=await db.getPage('live0');return !p.translated&&p.translationDraft?.ready?.length===1&&document.getElementById('readerCanvas_0')?.dataset.bubblesSig.includes(':0:1:');}));
  // Move well beyond the old page while its second bubble is still pending.
  for(let i=0;i<8;i++) await page.locator('#btnReaderNextPage').click();
  await page.evaluate(()=>window.releaseLive());
  await eventually(()=>page.evaluate(()=>window.liveCalls.length>=2&&window.livePrefetch.length===1));
  const live=await page.evaluate(()=>({calls:window.liveCalls.slice(0,2),next:window.livePrefetch[0]}));
  assert.deepEqual(live.calls,[{i:0,live:true},{i:8,live:true}]);assert.equal(live.next,208);
  await page.locator('#btnReaderRealtimeScan').click();
  await page.evaluate(async()=>{window.liveCalls=[];window.livePrefetch=[];window.releaseLive=null;window.holdLive=true;await window.liveOpen('full');});
  await page.locator('#btnReaderTranslateAll').click();
  await page.waitForFunction(()=>!!window.releaseLive);
  for(let i=0;i<8;i++)await page.locator('#btnReaderNextPage').click();
  await page.evaluate(()=>window.releaseLive());
  await eventually(()=>page.evaluate(async()=>{const db=await import('./js/db.js');return (await db.getPagesByChapter('full')).filter(p=>p.translated).length===15;}));
  const full=await page.evaluate(()=>({calls:window.liveCalls.map(c=>c.i),next:window.livePrefetch[0]}));
  assert.deepEqual(full.calls.slice(0,2),[0,8]);assert.equal(full.next,208);
  assert.equal(new Set(full.calls).size,15);assert.equal(full.calls.length,15);
  console.log('PASS: actual reader fixture displays 1/2 Thai lines before completion; jump 0→8 prioritizes new visible page and OCR prefetch; full queue still completes 15/15 exactly once');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
