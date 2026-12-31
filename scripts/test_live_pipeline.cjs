/** Actual translator pipeline; only OCR worker and free text endpoint use timed fixtures. */
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 try {
  async function scenario(prefetch,restart=false){
   const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
   try{
    await ctx.route('**/js/app.js',r=>r.fulfill({contentType:'text/javascript',body:''}));
    await ctx.route('**/js/ocr-dispatch.js',r=>r.fulfill({contentType:'text/javascript',body:`
      export function releaseOcrWorker(){} export function workerLanguage(){return 'en'}
      export async function scanPage(img){
        const i=img.naturalWidth-240;window.trace.push({kind:'ocr-start',i,t:performance.now()});
        await new Promise(r=>setTimeout(r,160));
        window.trace.push({kind:'ocr-end',i,t:performance.now()});
        return {regions:[{id:'b'+i,original:['Hello there','Good morning','Where are you','See you later'][i],xmin:10,ymin:10,xmax:300,ymax:200,confidence:.98}],watermarks:[]};
      }
    `}));
    const page=await ctx.newPage();
    await page.addInitScript(()=>{
      window.trace=[];const native=window.fetch.bind(window);
      window.fetch=async(input,options)=>{
        if(String(input)==='https://speed.invalid/translate'){
          const i=['Hello there','Good morning','Where are you','See you later'].indexOf(JSON.parse(options.body).items[0]);
          window.trace.push({kind:'translate-start',i,t:performance.now()});
          await new Promise(r=>setTimeout(r,220));
          window.trace.push({kind:'translate-end',i,t:performance.now()});
          return Response.json({model:'gtx-web',translations:['สวัสดีค่ะ']});
        }
        return native(input,options);
      };
    });
    await page.goto(process.env.MANGA_TEST_URL||'http://127.0.0.1:4189/');
    return await page.evaluate(async({prefetch,restart})=>{
      const {translatePageOffline}=await import('./js/translator-offline.js');
      const imgs=[];
      for(let i=0;i<4;i++){
        const c=document.createElement('canvas');c.width=240+i;c.height=360;
        const ctx=c.getContext('2d');ctx.fillStyle=['#abaaaa','#bbccbb','#ffffff','#444444'][i];ctx.fillRect(0,0,c.width,c.height);
        const im=new Image();im.src=c.toDataURL();await im.decode();imgs.push(im);
      }
      const common={sourceLang:'en',tone:'natural',workerUrl:'https://speed.invalid',liveRead:true,seriesTitle:'fixture only',chapterTitle:'fixture',mode:'balanced'};
      if (restart) {
        // Leave cached text, cached OCR and one speculative scan from an older round.
        await translatePageOffline(null,{...common,decodedImage:imgs[0],nextImage:async()=>imgs[1],force:true,freshRun:1});
        window.trace=[];
      }
      const t=performance.now(),out=[];
      for(let i=0;i<imgs.length;i++){
        const result=await translatePageOffline(null,{decodedImage:imgs[i],nextImage:prefetch&&i+1<imgs.length?async()=>imgs[i+1]:null,...common,force:restart,freshRun:restart?2:undefined});
        out.push(result.bubbles[0]?.thai);
      }
      return {ms:performance.now()-t,trace:window.trace,out};
    },{prefetch,restart});
   }finally{await ctx.close();}
  }
  const before=await scenario(false),after=await scenario(true);
  const fresh=await scenario(true,true);
  for(const r of [before,after,fresh]){assert.equal(r.out.length,4);assert.ok(r.out.every(t=>typeof t==='string'&&/[ก-๙]/.test(t)));assert.equal(r.trace.filter(e=>e.kind==='ocr-start').length,4);assert.equal(r.trace.filter(e=>e.kind==='translate-start').length,4);}
  const event=(r,kind,i)=>r.trace.find(e=>e.kind===kind&&e.i===i).t;
  assert.ok(event(before,'ocr-start',1)>=event(before,'translate-end',0));
  assert.ok(event(after,'ocr-start',1)<event(after,'translate-end',0));
  assert.deepEqual(fresh.out,before.out);
  for(let i=0;i<3;i++){
    assert.ok(event(fresh,'ocr-start',i+1)<event(fresh,'translate-end',i));
    assert.ok(event(fresh,'translate-start',i+1)>=event(fresh,'translate-end',i));
  }
  console.log('PASS restart: scans and translates every page again, overlaps only OCR, keeps Thai dialogue in order');
  console.log('PASS pipeline: 4/4 pages; one OCR per page; next OCR overlaps current translation only with live prefetch');
  console.log('FIXTURE ONLY',JSON.stringify({beforeMs:Math.round(before.ms),afterMs:Math.round(after.ms),restartMs:Math.round(fresh.ms),reduction:Math.round((1-after.ms/before.ms)*100)}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
