const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
  const apple=process.env.TEST_BROWSER==='webkit';
  const browser=apple?null:await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  const options={viewport:{width:375,height:812},isMobile:true,hasTouch:true,serviceWorkers:'block'};
  const ctx=apple ? await webkit.launchPersistentContext('',options) : await browser.newContext(options);
  try {
    const page=await ctx.newPage();
    await page.addInitScript(()=>{
      // Keep the settings health probe independent of external CORS and network access.
      const originalFetch=window.fetch.bind(window);
      window.fetch=(input,init)=>{
        const target=new URL(input instanceof Request ? input.url : input,location.href);
        if (target.pathname==='/health') return Promise.resolve(Response.json({
          status:'online',version:'test',aiConfigured:false,aiQuotaAvailable:false
        }));
        return originalFetch(input,init);
      };
      Object.defineProperty(globalThis,'Translator',{configurable:true,value:{
        availability:async pair=>pair.sourceLanguage==='en' && pair.targetLanguage==='th'?'available':'unavailable',
        create:async()=>({translate:async text=>text==='Thank you'?'ขอบคุณมาก':'',destroy(){window.released=true;}})
      }});
    });
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message); console.error(e.stack);});
    page.on('requestfailed',r=>{if (r.resourceType()==='image') console.log('Image load failed',new URL(r.url()).protocol,r.failure()?.errorText);});
    page.setDefaultTimeout(9500);
    const url=process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/';
    // Only intercept external HTTP. Blob URLs must reach WebKit's image loader.
    await page.route(target=>/^https?:$/.test(target.protocol) && target.origin!==new URL(url).origin,route=>route.abort());
    const waitForPaint=async()=>{
      try {
        await page.waitForSelector('#readerCanvas_0[data-painted="1"]');
      } catch (error) {
        console.error('Reader state',await page.evaluate(async()=>{
          const db=await import('./js/db.js');
          const [stored]=await db.getPagesByChapter('now');
          const c=document.getElementById('readerCanvas_0');
          return {subtitle:document.getElementById('readerSubtitle')?.textContent,canvas:c?.outerHTML,
            size:stored?.imageBlob?.size,visible:document.body.innerText.slice(-350)};
        }));
        throw error;
      }
    };
    await page.goto(url);
    await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      db.saveSettings({readingMode:'webtoon',autoTranslateAhead:false,autoHideReaderBars:false,learnEdits:true});
      const c=document.createElement('canvas');c.width=400;c.height=2400;
      const ctx=c.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,400,2400);
      ctx.fillStyle='#234';ctx.fillRect(0,0,400,1180);ctx.fillRect(0,1220,400,1180);
      const imageBlob=await new Promise(resolve=>c.toBlob(resolve));
      await db.saveSeries({id:'reader12',sourceLang:'en',title:'ทดสอบ',lastReadAt:Date.now(),lastChapterId:'now'});
      await db.saveChapter({id:'now',seriesId:'reader12',title:'ตอนที่ 10',pageCount:1,translatedCount:1});
      await db.savePage({id:'line',chapterId:'now',index:0,imageBlob,translated:true,width:400,height:2400,ocrVersion:3,
        bubbles:[{id:'b1',speaker:'มิน',listener:'เรน',original:'Thank you',thai:'ขอบคุณ',xmin:100,ymin:20,xmax:700,ymax:110}]});
    });
    await page.reload();
    await page.click('#btnHeroResume');
    await waitForPaint();
    await page.evaluate(()=>document.getElementById('openEase').click());
    await page.selectOption('#seriesQuality','quality');
    await page.selectOption('#artMode','labels');
    await page.check('#seriesOled');
    await page.click('#easePanels');
    await page.waitForFunction(()=>document.getElementById('guidedMeta').innerText.includes('ช่องภาพ 1/2'));
    await page.click('#guidedClose');
    const study=async()=>{
      await page.evaluate(()=>document.getElementById('openEase').click());
      await page.click('[data-ease-tab="study"]');
    };
    await study();
    await page.click('#repair summary');
    await page.click('#repairDevice');
    await page.waitForFunction(()=>document.getElementById('repairThai').value==='ขอบคุณมาก' && window.released);
    assert.equal(await page.innerText('#studyThai'),'ขอบคุณ');
    assert.equal(await page.evaluate(async()=>(await (await import('./js/db.js')).getPagesByChapter('now'))[0].bubbles[0].thai),'ขอบคุณ');
    await page.fill('#repairThai','ขอบใจนะ');
    await page.click('#repairSave');
    await page.waitForFunction(()=>document.getElementById('studyThai').innerText==='ขอบใจนะ');
    await page.click('#studyHide');
    await page.waitForSelector('#ease',{state:'hidden'});
    await study();
    assert.match(await page.innerText('#studyHide'),/แสดง/);
    await page.click('#studyCast');
    await page.waitForFunction(()=>document.getElementById('worldBody').innerText.includes('พบครั้งแรก'));
    await page.evaluate(()=>document.querySelector('dialog[open]').close());
    await page.evaluate(()=>document.getElementById('readerStage').scrollTop=850);
    await page.waitForFunction(()=>document.getElementById("readerStage").scrollTop>750);
    await page.evaluate(async()=>{const db=await import("./js/db.js"); for(let i=0;i<50;i++){if((await db.getChapter("now")).pageOffset>.25)return; await new Promise(r=>setTimeout(r,100));}throw Error("offset not saved");});
    await page.reload();
    await page.click('#btnHeroResume');
    await waitForPaint();
    await page.waitForFunction(()=>document.getElementById('readerStage').scrollTop>750);
    assert.deepEqual(await page.evaluate(()=>['seriesQuality','artMode','seriesOled'].map(id=>{const e=document.getElementById(id);return e.type==='checkbox'?e.checked:e.value;})),['quality','labels',true]);
    assert.deepEqual(errors,[]);
    console.log('PASS v12 mobile reader settings, panel navigation, edits, art, cast and webtoon position');
  } finally { await ctx.close(); await browser?.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
