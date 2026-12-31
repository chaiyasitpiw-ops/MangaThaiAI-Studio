// Offline six-page regression. The browser decodes and stores actual images.
// The image server, OCR and translation provider are fixtures.
const assert = require('node:assert/strict');
const {eventually} = require('./private_job_test_helpers.cjs');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage({serviceWorkers:'block', viewport:{width:390,height:844}});
    const url = process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/';
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    page.setDefaultTimeout(15000);
    await page.route(u => /^https?:$/.test(u.protocol) && u.origin !== new URL(url).origin, r => r.abort());
    await page.route('**/js/app.js', r => r.fulfill({contentType:'text/javascript', body:''}));
    await page.route('**/js/ocr-dispatch.js', r => r.fulfill({contentType:'text/javascript', body:`
      export function releaseOcrWorker() {}
      export function workerLanguage() {return 'es'}
      export async function scanPage(img) {
        window.scans.push(img.naturalWidth);
        return {regions:[{id:'b1',original:'No te preocupes.',confidence:.98,xmin:180,xmax:820,ymin:300,ymax:560}],watermarks:[]};
      }
    `}));
    await page.goto(url);
    const pngs = await page.evaluate(async () => {
      const db = window.db = await import('./js/db.js');
      const {createReaderEditor} = await import('./js/reader-editor.js');
      const {fetchReaderImage} = await import('./js/url-fetcher.js');
      const {loadImageElement} = await import('./js/canvas-renderer.js');
      window.scans = [];
      window.toasts = [];
      const worker = 'https://worker.example';
      db.saveSettings({workerUrl:worker, autoTranslateAhead:false, autoBackground:false, economy:true, readingMode:'manga_ltr'});
      const pages = [];
      const blobs = [];
      for(let i=0; i<6; i++) {
        const c = document.createElement('canvas');
        c.width = 520+i; c.height = 680;
        const g = c.getContext('2d');
        g.fillStyle='white'; g.fillRect(0,0,c.width,c.height);
        g.font='bold 32px sans-serif'; g.fillStyle='black'; g.fillText('No te preocupes.',120,300);
        blobs.push(await new Promise(resolve => c.toBlob(resolve)));
        pages.push(c.toDataURL().split(',')[1]);
      }
      const fetch = window.fetch.bind(window);
      window.fetch = async (request,opts) => {
        const u = new URL(request,location.href);
        if (u.origin === location.origin) return fetch(request,opts);
        if (u.pathname === '/translate') return Response.json({translations:['ไม่ต้องห่วง'],model:'gtx-web'});
        if (u.pathname === '/extract') return Response.json({images:window.fresh});
        if (u.hostname === 'direct.example' && opts.referrerPolicy === 'no-referrer' && opts.mode === 'cors')
          return new Response(blobs[0].slice(0,blobs[0].size,'application/octet-stream'));
        if (u.hostname === 'cdn.example' && u.search === '?new')
          return new Response(blobs[Number(u.pathname[1])-1]);
        return new Response('blocked',{status:403});
      };
      const a = await fetchReaderImage('https://direct.example/p1.png','',worker,loadImageElement);
      if(a.blob.type !== 'image/png' || a.decodedImage.naturalWidth !== 520) throw Error('binary image fallback');
      const reader = createReaderEditor({showToast:t => window.toasts.push(t)});
      window.openTest = async (id, partial) => {
        const sourceUrl = 'https://reader.example/serie/story/' + id;
        const series = await db.saveSeries({id:'series'+id, title:'Prueba', sourceLang:'es'});
        const chapter = await db.saveChapter({id,seriesId:series.id,title:'Capítulo '+id,sourceUrl,pageCount:6});
        window.fresh = [];
        for(let i=0;i<6;i++) {
          const base = 'https://cdn.example/' + (i+1) + '.png';
          window.fresh.push(base+'?new');
          await db.savePage({id:id+'_'+i,chapterId:id,index:i,referer:sourceUrl,
            imageUrl:base+(partial && i===5?'?new':'?old'),bubbles:[]});
        }
        await reader.openChapter(series, chapter);
      };
      await window.openTest('136',true);
      return pages;
    });
    const status = async () => {
      await page.locator('#readerProgressStrip').click();
      await page.locator('#imageRecovery').waitFor({state:'visible'});
    };
    const complete = async id => {
      await eventually(()=>page.evaluate(async id => (await db.getPagesByChapter(id)).filter(p=>p.translated).length===6,id),15000).catch(async e=>{
        console.error(errors,await page.evaluate(async id=>[toasts,scans,(await db.getPagesByChapter(id)).map(p=>p.imageUrl),document.getElementById('readerSubtitle').textContent],id));
        throw e;
      });
      const rows = await page.evaluate(async id => (await db.getPagesByChapter(id)).map(p=>[p.width,p.bubbles[0]?.thai]),id);
      assert.deepEqual(rows, Array.from({length:6},(_,i)=>[520+i,'ไม่ต้องห่วง']));
    };
    await status();
    await page.click('#btnPinChapter');
    await eventually(()=>page.evaluate(async () => (await db.getPagesByChapter('136'))[5].imageBlob?.size>0));
    if(process.env.SAMPLE_PNG) await page.locator('#readerStatusSheet .status-sheet').screenshot({path:process.env.SAMPLE_PNG});
    await page.evaluate(()=>fresh.reverse());
    await page.click('#refreshImageLinks');
    await page.waitForFunction(()=>toasts.some(t=>t.includes('ลำดับ')));
    assert.ok(await page.evaluate(async()=> (await db.getPagesByChapter('136'))[0].imageUrl.endsWith('?old')));
    await page.evaluate(()=>fresh.reverse());
    await page.click('#refreshImageLinks');
    await complete('136');
    console.log('PASS skipped broken images while saving, rejected reordered pages, refreshed stale links and completed 6/6');
    await page.evaluate(()=>openTest('137',false));
    await status();
    const images = pngs.map((b,i)=>({name:(i+1)+'.png',mimeType:'image/png',buffer:Buffer.from(b,'base64')})).reverse();
    await page.click('#attachChapterImages');
    await page.setInputFiles('#chapterImages',images.slice(1));
    await page.waitForFunction(()=>toasts.some(t=>t.includes('พบ 5 หน้า')));
    assert.ok(await page.evaluate(async()=> (await db.getPagesByChapter('137')).every(p=>!p.imageBlob)));
    await page.click('#attachChapterImages');
    await page.setInputFiles('#chapterImages',images);
    await complete('137');
    assert.ok(await page.evaluate(async()=> (await db.getPagesByChapter('137')).every(p=>p.imageBlob?.size>0)));
    assert.deepEqual(errors,[]);
    console.log('PASS rejected incomplete file selection, repaired 6/6 in numeric order, verified saved Thai text and images');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
