/** Real Chromium/WebKit JS execution, deterministic model/image/network fixture. */
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
(async()=>{
 const name=process.env.TEST_BROWSER||'chromium';
 const browser=await (name==='webkit'?webkit:chromium).launch(name==='webkit'?{}:{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  async function scenario(warm){
   const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
   try{
    await ctx.route('**/js/app.js',r=>r.fulfill({contentType:'text/javascript',body:''}));
    const page=await ctx.newPage();
    await page.addInitScript(()=>{
      window.trace=[];
      const mark=(kind,extra={})=>window.trace.push({kind,t:performance.now(),...extra});
      // Deterministic worker protocol fixture; not a measurement of a real OCR model.
      window.Worker=class{
        constructor(){this.alive=true;this.model=null;mark('worker');}
        terminate(){this.alive=false;mark('terminate');}
        postMessage(data){
          const emit=value=>{if(this.alive)this.onmessage?.({data:value});};
          (async()=>{
            if(this.model!==data.langKey){
              mark('model-start',{lang:data.langKey});
              await new Promise(r=>setTimeout(r,210));
              if(!this.alive)return;
              this.model=data.langKey;mark('model-end');
            }
            if(data.warm){mark('warm-done');emit({warmed:true});return;}
            const i=data.bitmap.width-310;mark('ocr-start',{i});
            await new Promise(r=>setTimeout(r,100));
            mark('ocr-end',{i});emit({result:{regions:[{id:'box'+i,original:i?'Where are you?':'Hello there',xmin:10,ymin:20,xmax:400,ymax:200,confidence:.99}],watermarks:[]}});
          })();
        }
      };
      if(typeof OffscreenCanvas==='undefined')window.OffscreenCanvas=class{};
      window.createImageBitmap=async img=>({width:img.naturalWidth,height:img.naturalHeight,close(){}});
      const native=window.fetch.bind(window);
      window.fetch=async(input,options)=>{
        if(String(input)==='https://iphone-speed.invalid/translate'){
          mark('translate-start');await new Promise(r=>setTimeout(r,110));mark('translate-end');
          return Response.json({model:'gtx-web',translations:JSON.parse(options.body).items.map(()=> 'สวัสดีค่ะ')});
        }
        return native(input,options);
      };
    });
    await page.goto(process.env.MANGA_TEST_URL||'http://127.0.0.1:4189/');
    return await page.evaluate(async(warm)=>{
      const {translatePageOffline,warmReaderOcr}=await import('./js/translator-offline.js');
      const {releaseOcrWorker,workerLanguage}=await import('./js/ocr-dispatch.js');
      const opts={sourceLang:'en',workerUrl:'https://iphone-speed.invalid',tone:'natural',mode:'balanced',liveRead:true,seriesTitle:'synthetic fixture'};
      const start=performance.now(),out=[];
      for(let i=0;i<2;i++){
        if(warm)warmReaderOcr(opts);
        window.trace.push({kind:'image-start',i,t:performance.now()});
        await new Promise(r=>setTimeout(r,180));
        const c=document.createElement('canvas');c.width=310+i;c.height=480;c.getContext('2d').fillRect(0,0,c.width,c.height);
        const img=new Image();img.src=c.toDataURL();await img.decode();
        window.trace.push({kind:'image-end',i,t:performance.now()});
        const result=await translatePageOffline(null,{...opts,decodedImage:img});
        out.push(result.bubbles[0]?.thai);
      }
      const elapsed=performance.now()-start;
      const loaded=workerLanguage();
      releaseOcrWorker();
      // An aborted warm-up must release the old worker and never block a new chapter.
      const ctrl=new AbortController();
      const cancelled=warmReaderOcr({...opts,signal:ctrl.signal});
      await new Promise(r=>setTimeout(r,25)); ctrl.abort();
      const cancelledResult=await cancelled;
      const fresh=await warmReaderOcr({...opts,sourceLang:'ru'});
      const recovered=workerLanguage();
      releaseOcrWorker();
      return {elapsed,out,loaded,trace:window.trace,cancelledResult,fresh,recovered};
    },warm);
   }finally{await ctx.close();}
  }
  const base=await scenario(false), fast=await scenario(true);
  for(const result of [base,fast]){
    assert.deepEqual(result.out,['สวัสดีค่ะ','สวัสดีค่ะ']);
    assert.equal(result.loaded,'en');
    assert.equal(result.cancelledResult,false);assert.equal(result.fresh,true);assert.equal(result.recovered,'ru');
    assert.equal(result.trace.filter(e=>e.kind==='ocr-start').length,2);
    const beforeTerminate=result.trace.slice(0,result.trace.findIndex(e=>e.kind==='terminate'));
    assert.equal(beforeTerminate.filter(e=>e.kind==='model-start').length,1);
    assert.equal(beforeTerminate.filter(e=>e.kind==='worker').length,1);
  }
  const event=(r,kind,i)=>r.trace.find(e=>e.kind===kind&&(i===undefined||e.i===i)).t;
  assert.ok(event(base,'model-start')>=event(base,'image-end',0));
  assert.ok(event(fast,'model-start')<event(fast,'image-end',0));
  assert.ok(event(fast,'ocr-start',0)>=event(fast,'model-end'));
  assert.ok(fast.elapsed<base.elapsed,'warm-up failed to overlap image loading');
  console.log('PASS iPhone-style fixture:',name,'2/2 pages with same Thai, one OCR per page, one model load, cancelled warm-up recovers language change');
  console.log('FIXTURE ONLY',JSON.stringify({beforeMs:Math.round(base.elapsed),afterMs:Math.round(fast.elapsed),reduction:Math.round((1-fast.elapsed/base.elapsed)*100)}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
