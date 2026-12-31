// Deterministic latency fixture. Run against web_app on port 4189.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { readFile } = require('node:fs/promises');
const path = require('node:path');

async function main() {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, args:['--no-sandbox']});
  try {
    const page = await browser.newPage({serviceWorkers:'block'});
    await page.route('**/js/*.js', async route => {
      const file = path.basename(route.request().url());
      if (file === 'app.js') return route.fulfill({contentType:'text/javascript',body:''});
      if (file === 'ocr-dispatch.js') return route.fulfill({contentType:'text/javascript',body:`
        export async function scanPage(img) {
          const n = img.naturalWidth - 200;
          const stats = window.stats;
          stats.scans.push(n);
          stats.maxOCR = Math.max(stats.maxOCR, ++stats.ocr);
          if (stats.requests) stats.overlaps++;
          await new Promise(resolve => setTimeout(resolve, 90));
          stats.ocr--;
          return {regions:[{id:'b'+n,xmin:10,xmax:400,ymin:10,ymax:200,confidence:0.96,original:'Read this sentence '+n}]};
        }
        export function warmOcrWorker() {}
        export async function releaseOcrWorker() {}
        export function workerLanguage() { return null; }
        export async function scanRegion() { return []; }
      `});
      if (process.env.BENCH_ROOT) {
        const body = await readFile(path.join(process.env.BENCH_ROOT,'js',file));
        return route.fulfill({contentType:'text/javascript',body});
      }
      return route.continue();
    });
    await page.route('https://**', route => route.abort());
    await page.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await page.evaluate(async () => {
      window.db = await import('./js/db.js');
      const {createReaderEditor} = await import('./js/reader-editor.js');
      window.reader = createReaderEditor({showToast:console.log});
      window.series = await db.saveSeries({id:'speed',title:'Fixture',sourceLang:'en'});
      const realFetch = window.fetch;
      window.fetch = async (url, init) => {
        if (url !== location.origin + '/translate') return realFetch(url,init);
        const input = JSON.parse(init.body);
        const n = Number(input.items[0].split(' ').at(-1));
        stats.calls.push(n);
        if (stats.ocr) stats.overlaps++;
        stats.maxRequests = Math.max(stats.maxRequests, ++stats.requests);
        await new Promise(resolve => setTimeout(resolve, input.items.length > 1 ? (n === 0 ? 500 : 400) : 110));
        stats.requests--;
        return Response.json({model:'fixture',translations:input.items.map(text=>'ข้อความที่ '+text.split(' ').at(-1))});
      };
    });
    for (const economy of [false,true]) {
      await page.evaluate(async economy => {
        db.saveSettings({workerUrl:location.origin,engine:'offline',sourceLang:'en',autoTranslateAhead:false,readingMode:'manga_ltr',economy});
        window.stats={calls:[],scans:[],requests:0,ocr:0,maxRequests:0,maxOCR:0,overlaps:0};
        const id = economy ? 'low' : 'normal';
        const chapter = await db.saveChapter({id,seriesId:series.id,title:id,pageCount:8});
        for (let i=0;i<8;i++) {
          const canvas = document.createElement('canvas');
          canvas.width=200+i+(economy?10:0);
          canvas.height=300;
          canvas.getContext('2d').fillRect(0,0,100,100);
          await db.savePage({id:id+i,index:i,chapterId:id,imageBlob:await new Promise(r=>canvas.toBlob(r))});
        }
        await reader.openChapter(series,chapter);
        stats.start=performance.now();
        document.querySelector('#btnReaderTranslateAll').click();
      }, economy);
      await page.waitForFunction(()=>document.querySelector('#readerSubtitle').textContent.includes('8/8') && stats.calls.length===8);
      const result = await page.evaluate(async economy => {
        const elapsed = Math.round(performance.now()-stats.start);
        const pages = await db.getPagesByChapter(economy?'low':'normal');
        return {...stats,elapsed,translations:pages.map(p=>p.translated && p.bubbles[0].thai)};
      },economy);
      console.log({economy,ms:result.elapsed,overlaps:result.overlaps});
      const order = Array.from({length:8},(_,i)=>i+(economy?10:0));
      assert.deepEqual(result.scans,order);
      assert.deepEqual(result.calls,order);
      assert.deepEqual(result.translations,order.map(n=>'ข้อความที่ '+n));
      assert.equal(result.maxRequests,1);
      assert.equal(result.maxOCR,1);
      if (economy) assert.equal(result.overlaps,0);
      else if (!process.env.BENCH_ROOT) assert.ok(result.overlaps>0);
      // Two batches, the second response arrives first. Match by source index.
      const dense = await page.evaluate(async economy => {
        const {translatePageOffline} = await import('./js/translator-offline.js');
        stats.calls = [];
        stats.maxRequests = 0;
        const missing = Array.from({length:40},(_,i)=>({
          id:'d'+i, original:'Another dialogue line '+i, xmin:10,xmax:400,ymin:i*24,ymax:i*24+20
        }));
        const start = performance.now();
        const result = await translatePageOffline(null, {
          decodedImage:{naturalWidth:500,naturalHeight:2000}, economy, force:true,
          workerUrl:location.origin, sourceLang:'en', resume:{version:'github_cloud',ready:[],missing}
        });
        return {ms:Math.round(performance.now()-start),peak:stats.maxRequests,calls:stats.calls,
          translations:result.bubbles.map(b=>b.thai)};
      },economy);
      console.log({economy,denseMs:dense.ms,peak:dense.peak});
      assert.deepEqual(dense.calls,[0,20]);
      assert.equal(dense.peak,economy || process.env.BENCH_ROOT ? 1 : 2);
      assert.deepEqual(dense.translations,Array.from({length:40},(_,i)=>'ข้อความที่ '+i));
      await page.click('#btnReaderClose');
    }
    const es=await page.evaluate(async()=>{
      const {translatePageOffline,translateSingleClient}=await import('./js/translator-offline.js');
      const values=new Map([['¿Lo sabes?','รู้ไหม?'],['Sí.','ใช่'],['¿Te gusta?','ชอบไหม?'],
        ['¿Ya llegaste?','ถึงหรือยัง?'],['No.','ไม่'],['Tenía una cita,','ฉันมีนัด'],
        ['así que pasé de camino al salir temprano.','เลยผ่านมาตอนกลับบ้านแต่เช้า']]);
      const requests=[];
      window.fetch=async(url,init)=>{
        const items=JSON.parse(init.body).items;
        requests.push(items);
        return Response.json({model:'gtx',translations:items.map(src=>values.get(src))});
      };
      const run=async (texts,previousTurn)=>{
        const missing=texts.map((original,i)=>({original,id:'es'+i,xmin:10,xmax:300,ymin:i*100,ymax:i*100+40}));
        const page=await translatePageOffline(null,{sourceUrl:'https://submanhwa.com/serie/example/138',workerUrl:location.origin,
          decodedImage:{naturalWidth:640,naturalHeight:1200},resume:{ready:[],missing},previousTurn});
        return page.bubbles.map(b=>b.thai);
      };
      const lines=await run(['¿Lo sabes?','Sí.','¿Te gusta?','Sí.','Tenía una cita,','así que pasé de camino al salir temprano.']);
      const neutral=await translateSingleClient('Sí.','es','natural',[],location.origin);
      const continued=await run(['No.'],{original:'¿Ya llegaste?',thai:'ถึงหรือยัง?'});
      return {lines,neutral,continued,requests};
    });
    assert.deepEqual(es.lines,['รู้ไหม?','รู้','ชอบไหม?','ชอบ','พอดีมีนัดน่ะ','ออกมาเร็วหน่อย ก็เลยแวะมาระหว่างทาง']);
    assert.deepEqual(es.continued,['ยังไม่ถึง']);
    assert.equal(es.neutral,'ใช่');
    assert.equal(es.requests.flat().filter(s=>s==='Sí.').length,1);
    console.log('PASS Spanish question context, deduplicated replies, neutral cache, split clauses and previous page');
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
