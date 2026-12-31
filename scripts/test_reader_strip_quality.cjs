// Exercise the real reader and canvas with a deterministic fine-line strip.
// The translation is held between the first Thai checkpoint and completion.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:3,
      userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.route('https://**',r=>r.abort());
    await page.route('**/js/app.js',r=>r.fulfill({contentType:'text/javascript',body:''}));
    await page.route('**/js/translator-offline.js',r=>r.fulfill({contentType:'text/javascript',body:`
      export function inferLangFromUrl(){return 'en'}
      export async function translatePageOffline(src,opts) {
        const a={id:'a',original:'Wait!',thai:'เดี๋ยว!',xmin:530,xmax:900,ymin:28,ymax:34};
        const b={...a,id:'b',original:'Hello!',thai:'สวัสดี',ymin:525,ymax:532};
        await opts.onCheckpoint({ready:[a],missing:[{...b,thai:''}],watermarks:[]});
        await new Promise(resolve=>window.finish=resolve);
        return {bubbles:[a,b],width:960,height:14400};
      }`}));
    await page.goto(process.env.MANGA_TEST_URL||'http://127.0.0.1:4189/');
    await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      const {createReaderEditor}=await import('./js/reader-editor.js');
      db.saveSettings({readingMode:'webtoon',autoTranslateAhead:false,autoHideReaderBars:false,eraseWatermarks:false});
      const series=await db.saveSeries({id:'strip',title:'ทดสอบความคมชัด',sourceLang:'en'});
      const chapter=await db.saveChapter({id:'test',seriesId:series.id,title:'เส้นทดสอบ',pageCount:1});
      const c=document.createElement('canvas');c.width=960;c.height=14400;
      const ctx=c.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#111';
      for(let x=0;x<320;x+=4)ctx.fillRect(x,0,2,c.height);
      ctx.font='bold 34px sans-serif';
      for(let y=0;y<c.height;y+=680)ctx.fillText('เส้นละเอียด · 960 px',410,y+360);
      const imageBlob=await new Promise(r=>c.toBlob(r));
      await db.savePage({id:'strip1',chapterId:'test',index:0,imageBlob,width:c.width,height:c.height});
      c.width=c.height=0;
      const reader=createReaderEditor({showToast(){}});
      await reader.openChapter(series,chapter);
      window.quality=()=>{
        const tiles=[...document.querySelectorAll('#readerPages .reader-canvas')];
        const visible=tiles.filter(c=>c.getBoundingClientRect().top<innerHeight && c.getBoundingClientRect().bottom>0);
        const content=visible.map(c=>{
          if(!c.width)return [0,0];
          const data=c.getContext('2d').getImageData(0,1,Math.floor(c.width/3),1).data;
          let edges=0;
          for(let i=4;i<data.length;i+=4) if(Math.abs(data[i]-data[i-4])>150)edges++;
          return [c.width,edges];
        });
        return {content,allocated:tiles.reduce((n,c)=>n+c.width*c.height,0),height:Math.round(tiles.reduce((n,c)=>n+c.getBoundingClientRect().height,0))};
      };
    });
    const record=async label=>{
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
      const result=await page.evaluate(()=>window.quality());
      console.log(label,JSON.stringify(result));
      if(process.env.STRIP_SHOTS) await page.screenshot({path:process.env.STRIP_SHOTS+'-'+label+'.png'});
      if(!process.env.BASELINE) {
        assert.ok(result.content.length && result.content.every(([w,edges])=>w===960 && edges===159));
        assert.ok(result.allocated<=4800000);
      }
      return result;
    };
    await page.waitForSelector('#readerCanvas_0[data-painted="1"]');
    const start=await record('before');
    await page.click('#btnReaderTranslateAll');
    await page.waitForFunction(()=>window.finish && readerCanvas_0.dataset.bubblesSig.includes(':0:1:'));
    const during=await record('during');
    await page.evaluate(()=>readerStage.scrollTop=readerStage.scrollHeight*.49);
    await record('middle');
    await page.evaluate(()=>window.finish());
    await page.waitForSelector('#btnReaderTranslateAll.done');
    const after=await record('after');
    await page.evaluate(()=>readerStage.scrollTop=readerStage.scrollHeight);
    await record('end');
    await page.evaluate(()=>readerStage.scrollTop=0);
    await record('return');
    assert.ok(Math.abs(start.height-during.height)<3&&Math.abs(after.height-start.height)<3);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
