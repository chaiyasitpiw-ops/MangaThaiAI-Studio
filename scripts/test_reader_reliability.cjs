/** Run against a local server serving web_app; requires Playwright and Chromium. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const {fixtureChannel,sealResult,eventually}=require('./private_job_test_helpers.cjs');

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      serviceWorkers: 'block'
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/js/app.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.route(/^https:\/\/fonts\./, route => route.abort());
    const jobInputs = [];
    const channel = fixtureChannel();
    const inputsById = new Map();
    const receipts = new Map();
    const pendingReplies = new Map();
    await page.route('https://api.github.com/**', async route => {
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (route.request().method() === 'POST') {
        const inputs = route.request().postDataJSON().inputs;
        if (inputs.job_box) {
          const payload=channel.open(inputs.job_box);
          inputsById.set(inputs.job_id,payload); receipts.set(inputs.job_id,JSON.parse(inputs.job_box));
          jobInputs.push({job_id:inputs.job_id,images:JSON.stringify(payload.images)});
        } else assert.equal(inputs.images,undefined);
        return route.fulfill({ status: 204, headers });
      }
      if (!route.request().url().includes('/contents/')) return route.fulfill({headers,json:{visibility:'public'}});
      if (route.request().url().includes('/channels/')) return route.fulfill({headers,json:{key:channel.key}});
      if (route.request().url().includes('/inputs/')) { const name=new URL(route.request().url()).pathname.match(/inputs\/(.+)\.json$/)[1]; return route.fulfill(receipts.has(name)?{headers,json:receipts.get(name)}:{headers,status:404}); }
      const id = new URL(route.request().url()).pathname.match(/results\/(.+)\.json$/)[1];
      return new Promise(resolve => {
        pendingReplies.set(id, async pages => {
          try { await route.fulfill({ json: sealResult(inputsById.get(id),{ job: id, pages }), headers }); } catch { /* request aborted on switch */ }
          resolve();
        });
      });
    });
    await page.addInitScript(() => {
      const set = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) => set(fn, ms === 8000 ? 10 : ms, ...args);
    });
    await page.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await page.evaluate(async () => {
      const db = await import(new URL('js/db.js', location.href));
      const { createReaderEditor } = await import(new URL('js/reader-editor.js', location.href));
      db.saveSettings({ ghToken: 'fixture-not-a-real-token', readingMode: 'manga_ltr' });
      window.toasts = [];
      window.chapters = {};
      window.db = db;
      const series = await db.saveSeries({ id: 'fixture', title: 'Fixture' });
      for (const [id, pageCount] of [['A', 3], ['B', 2]]) {
        window.chapters[id] = await db.saveChapter({ id, seriesId: series.id, title: id, pageCount });
        for (let i = 0; i < pageCount; i++) {
          await db.savePage({ id: id + i, chapterId: id, index: i,
            imageUrl: new URL('assets/demo_page_1.jpg?' + id + i, location.href).href });
        }
      }
      const reader = createReaderEditor({ showToast: message => window.toasts.push(message) });
      window.openFixtureChapter = id => reader.openChapter(series, window.chapters[id]);
      await window.openFixtureChapter('A');
    });
    const more = page.locator('#readerMore summary');
    // A configured cloud account must not squeeze the title out of a phone header.
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.locator('#readerTitle').evaluate(el => el.clientWidth >= 100));
      assert.ok(await page.locator('.reader-top-main').evaluate(el => el.scrollWidth <= el.clientWidth));
    }
    await more.click();
    await page.locator('#btnReaderAddressToggle').click();
    assert.equal(await page.locator('#readerAddressStrip').isVisible(), false);
    await page.evaluate(() => window.openFixtureChapter('A'));
    assert.equal(await page.locator('#readerAddressStrip').isVisible(), false);
    await more.click();
    await page.locator('#btnReaderAddressToggle').click();
    assert.equal(await page.locator('#readerAddressStrip').isVisible(), true);
    await more.click();
    const autoHide = page.locator('#btnReaderAutoHide');
    assert.equal(await autoHide.getAttribute('aria-checked'), 'false');
    await autoHide.tap();
    await page.waitForSelector('#readerOverlay.chrome-hidden', { timeout: 6000 });
    assert.equal(await page.evaluate(() => window.toasts.shift()), 'แตะกลางภาพเพื่อแสดงแถบเครื่องมือ');
    await page.locator('#readerCanvas_0').tap();
    await more.click();
    assert.equal(await autoHide.getAttribute('aria-checked'), 'true');
    await autoHide.tap();
    assert.equal(await page.evaluate(() => window.db.getSettings().autoHideReaderBars), false);
    const translateOnCloud = async () => {
      await more.click();
      page.once('dialog', dialog=>dialog.accept());
      await page.locator('#btnBackgroundJob').click();
      await page.waitForFunction(()=>document.getElementById('btnBackgroundJob').textContent.includes('ปิดแอปได้'));
      await page.evaluate(async()=>{ (await import('./js/background-jobs.js')).collectBackground(); });
      assert.equal(await page.locator('#readerMore').evaluate(menu => menu.open), false);
    };
    const bubble = { id: 'b', xmin: 50, ymin: 50, xmax: 250, ymax: 200, thai: 'เจอกันพรุ่งนี้' };
    const waitForRequest = async n => {
      for (let attempts = 0; attempts < 150; attempts++) {
        const job = jobInputs[n]?.job_id;
        if (pendingReplies.has(job)) return job;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('Cloud request missing: ' + n);
    };

    await translateOnCloud();
    const old = await waitForRequest(0);
    await page.evaluate(() => window.openFixtureChapter('B'));
    await pendingReplies.get(old)([{index:0,ok:false}]);
    await page.waitForFunction(()=>!localStorage.getItem('hanru.background.A'));
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPagesByChapter('B')).map(p => p.translated)), [false, false]);
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPagesByChapter('A')).map(p=>p.translated)), [false,false,false]);
    await page.evaluate(() => window.openFixtureChapter('A'));

    await translateOnCloud();
    const partial = await waitForRequest(1);
    const stamp = { xmin: 650, ymin: 900, xmax: 800, ymax: 940 };
    await pendingReplies.get(partial)([{ index: 0, ok: true, bubbles: [bubble], watermarks: [stamp] }, { index: 1, ok: false }]);
    await eventually(()=>page.evaluate(async () => (await window.db.getPage('A0')).translated && !localStorage.getItem('hanru.background.A')));
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPagesByChapter('A')).map(p => p.translated)), [true, false, false]);
    assert.match(await page.locator('#readerSubtitle').textContent(), /1\/3/);
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPage('A0')).watermarks), [stamp]);

    // Go directly to incomplete pages, skipping page 1 and wrapping to page 2.
    for (const n of [2, 3, 2]) {
      await page.locator('#readerProgressStrip').click();
      await page.locator('#btnStatusNextMissing').click();
      await page.waitForFunction(pageNumber => document.querySelector('#readerSubtitle').textContent.startsWith('หน้า ' + pageNumber + '/3'), n);
    }

    await translateOnCloud();
    const retry = await waitForRequest(2);
    assert.deepEqual(JSON.parse(jobInputs[2].images).map(url => url.split('?')[1]), ['A1', 'A2']);
    await pendingReplies.get(retry)([{ index: 0, ok: true, bubbles: [bubble] }, { index: 1, ok: true, bubbles: [bubble] }]);
    await page.waitForFunction(() => document.getElementById('readerSubtitle').textContent.includes('3/3') && !localStorage.getItem('hanru.background.A'));
    assert.deepEqual(await page.evaluate(async () => (await window.db.getPagesByChapter('A')).map(p => p.translated)), [true, true, true]);
    await page.locator('#readerProgressStrip').click();
    assert.equal(await page.locator('#btnStatusNextMissing').isVisible(), false);
    await page.locator('#btnCloseReaderStatusSheet').click();
    await page.locator('#btnReaderPrevPage').click();
    assert.deepEqual(errors, []);
    await page.locator('#btnReaderEditPage').click();
    await page.locator('#edOriginalText').fill('I almost won.');
    let correctedRequest;
    await page.route('**/test-worker/translate', route => {
      correctedRequest = route.request().postDataJSON();
      return route.fulfill({json:{model:'fixture', translations:['เกือบชนะแล้ว']}});
    });
    await page.evaluate(() => window.db.saveSettings({workerUrl:location.origin + '/test-worker'}));
    await page.locator('#edTranslateSource').click();
    await page.waitForFunction(() => document.getElementById('edBubbleText').value === 'เกือบชนะแล้ว');
    assert.match(correctedRequest.items[0], /almost won/i);
    await page.locator('#edBubbleText').fill('ชนะแล้ว');
    assert.match(await page.locator('#edMeaning').innerText(), /เกือบ/);
    await page.locator('#edCompare').click();
    for (const sel of await page.locator('#edReview select').all()) await sel.selectOption('4');
    await page.getByText('ดูผลเปรียบเทียบ', {exact:true}).click();
    assert.match(await page.locator('#edReview').innerText(), /ความหมาย 4\/5/);
    await page.getByText('กลับไปแก้ข้อความ', {exact:true}).click();
    await page.locator('#editorInspectorForm summary').click();
    await page.locator('#edRole').selectOption('thought');
    await page.locator('#edSpeaker').fill('มิน');
    await page.locator('#edListener').fill('ครู');
    assert.match(await page.locator('#edConfidence').textContent(), /ความมั่นใจโดยประมาณ/);
    await page.locator('#edSpeakerVoice').selectOption('male');
    await page.locator('#edPersonality').fill('พูดสั้น สุภาพกับครู');
    await page.locator('#edSaveSpeakerVoice').click();
    await eventually(()=>page.evaluate(async () => (await window.db.getSeries('fixture')).speakerVoices?.[0]?.personality === 'พูดสั้น สุภาพกับครู'));
    page.once('dialog', dialog=>dialog.accept());
    await page.locator('#edPortrait').click();
    await page.locator('#editorStageBox').evaluate(stage=>{
      const {left,top} = stage.getBoundingClientRect();
      for (const [type,offset] of [['pointerdown',20],['pointermove',80],['pointerup',80]]) {
        stage.dispatchEvent(new PointerEvent(type,{clientX:left+offset,clientY:top+offset,bubbles:true}));
      }
    });
    await page.locator('#edPortraitList img').waitFor({timeout:5000});
    const ref = await page.evaluate(async () => (await window.db.getSeries('fixture')).portraits[0]);
    assert.equal(ref.name,'มิน');
    assert.ok(ref.jpeg.startsWith('/9j/'));
    await page.locator('#edPortraitList button').click();
    await page.locator('#edPortraitList img').waitFor({state:'detached',timeout:5000});
    await page.locator('#edRegister').fill('แทนตัวว่าผม');
    await page.locator('#edRememberVoice').click();
    await page.locator('#btnEditorSave').click();
    await page.waitForFunction(() => !document.getElementById('editorOverlay').classList.contains('open'));
    const review = await page.evaluate(async () => {
      const b = (await window.db.getPage('A0')).bubbles[0];
      return [b.original, b.role, b.languageReview.currentScores, (await window.db.getVoicePairs('fixture'))[0].register,
        (await window.db.getGlossary('fixture')).length];
    });
    assert.deepEqual(review, ['I almost won.', 'thought', [4,4], 'แทนตัวว่าผม', 0]);
    await page.locator('#readerProgressStrip').click();
    assert.match(await page.locator('#qualityReport').innerText(), /ควรตรวจ 1 กล่อง/);
    await page.getByRole('button', {name:'ตรวจความหมาย 1 จุด'}).first().click();
    await page.waitForSelector('#editorOverlay.open');
    await page.locator('#btnEditorCancel').click();

    // Simulate an image decoder that never resolves. A new page must enter the actual OCR queue after timeout.
    const imageRequest = page.waitForRequest('**/stalled-image.jpg');
    let releaseImage;
    const released = new Promise(resolve=>{ releaseImage=resolve; });
    await page.route('**/stalled-image.jpg', async route => { await released; await route.abort(); });
    await page.evaluate(async()=>{
      const {translatePageOffline} = await import('./js/translator-offline.js');
      window.stallController = new AbortController();
      window.stallCode = translatePageOffline('stalled-image.jpg',{signal:window.stallController.signal}).catch(e=>e.code);
    });
    await imageRequest;
    assert.equal(await page.evaluate(()=>{ window.stallController.abort(); return window.stallCode; }), 'TIMEOUT');
    const cacheRetry = await page.evaluate(async()=>{
      const {translateSingleClient,translatePageOffline} = await import('./js/translator-offline.js');
      const realFetch=window.fetch;
      const jpg=await (await realFetch('./assets/demo_page_1.jpg')).blob();
      // No OCR required for a saved page whose only remaining operation is draft validation.
      const empty=await translatePageOffline(jpg,{resume:{version:'github_cloud',missing:[],ready:[]}});
      // A real device translator would invalidate the simulated failed response.
      const origTranslator = Object.getOwnPropertyDescriptor(window, 'Translator');
      Object.defineProperty(window,"Translator",{configurable:true,value:undefined});
      const replies=['Retry the translation','ลองแปลอีกครั้ง'];
      window.fetch=async(url)=>{
        const s=String(url);
        if (s.includes('api.mymemory.translated.net')) return Response.json({responseData:{translatedText:''}});
        if (s.includes('translate.googleapis.com')) return Response.json([[[replies.shift()]]]);
        return realFetch(url);
      };
      try {
        const ask=()=>translateSingleClient('Retry the translation','en','natural',[]);
        return [empty.bubbles.length,await ask(),await ask()];
      } finally {
        window.fetch=realFetch;
        if (origTranslator) Object.defineProperty(window, 'Translator', origTranslator);
        else delete window.Translator;
      }
    });
    releaseImage();
    assert.deepEqual(cacheRetry,[0,'Retry the translation','ลองแปลอีกครั้ง']);
    const imageRecovery = await page.evaluate(async () => {
      const {fetchReaderImage, IMAGE_CACHE_NAME} = await import('./js/url-fetcher.js');
      const {loadImageElement} = await import('./js/canvas-renderer.js');
      const originalFetch = window.fetch;
      const cached = await caches.open(IMAGE_CACHE_NAME);
      const url = 'https://slow.example/chapter/1.jpg';
      const jpeg = await (await originalFetch('./assets/demo_page_1.jpg')).blob();
      await cached.put(url,new Response(new Blob(['x'.repeat(900)],{type:'image/jpeg'})));
      let direct=0,worker=0,cancelled=false;
      window.fetch = async (input,opts)=>{
        if (input===url) {
          direct++;
          return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>{
            cancelled=true;
            reject(new Error('cancelled'));
          }));
        }
        if (input.startsWith(location.origin+'/image?')) { worker++; return new Response(jpeg); }
        throw Error('Unexpected fallback');
      };
      try {
        const start=performance.now();
        const load=()=>fetchReaderImage(url,'',location.origin,loadImageElement);
        const [a,b] = await Promise.all([load(),load()]);
        return {direct,worker,cancelled,shared:a.decodedImage===b.decodedImage && a.decodedImage.naturalWidth>0,
          beforeTimeout:performance.now()-start < 3400};
      } finally {window.fetch=originalFetch;}
    });
    assert.deepEqual(imageRecovery,{direct:1,worker:1,cancelled:true,shared:true,beforeTimeout:true});
    const lang = await page.evaluate(async () => {
      const { meaningChecks, readingOrder } = await import('./js/scene-language.js');
      const { translatePageOffline } = await import('./js/translator-offline.js');
      const pairs = await window.db.getVoicePairs('fixture');
      const workerUrl = location.origin;
      const missing = ['Great.', 'My phone broke.', 'Great.'].map((original,i) => ({
        id:'region'+i, xmin:20, xmax:200, ymin:10+120*i, ymax:100+120*i, original, shape:'transparent'
      }));
      const version = JSON.stringify(['en','natural','auto',pairs,workerUrl,'paddle',[]]);
      const realFetch = window.fetch;
      const calls = [];
      const image = await (await realFetch('./assets/demo_page_1.jpg')).blob();
      window.fetch = async (url, init) => {
        if (String(url) !== workerUrl+'/translate') return realFetch(url, init);
        const body = JSON.parse(init.body);
        calls.push(body);
        return Response.json({ model:'scene-fixture', translations: body.items.map(t => t === 'Great.' ? 'ดีจัง' : 'มือถือพัง') });
      };
      try {
        const options = { sourceLang:'en', workerUrl, voices:pairs, resume:{ version, ready:[], missing } };
        const result = await translatePageOffline(image,options);
        await window.db.saveGlossaryEntry({seriesId:'fixture',source:'Min',target:'มีน'});
        await window.db.saveGlossaryEntry({seriesId:'fixture',source:'Min',target:'มิน'});
        const one = await window.db.getPage('B0');
        await window.db.savePage({...one, bubbles:[{...missing[0], original:'Min',thai:'มีน'}]});
        await window.db.applyNameToSeries('fixture','Min','มิน');
        return {
          thai: result.bubbles.map(b => b.thai), items:calls[0].items, context:calls[0].prevContext,
          meaning: [meaningChecks('I helped you.', 'คุณช่วยผม'), meaningChecks('Not yet', 'เสร็จแล้ว'),
            meaningChecks('15 days', '๑๕ วัน'), meaningChecks('15 days', '๕ วัน')],
          rtl: readingOrder([{id:1,xmin:10,xmax:30,ymin:0,ymax:50},{id:2,xmin:60,xmax:90,ymin:3,ymax:50}],true).map(b=>b.id),
          names: (await window.db.getGlossary('fixture')).map(g => g.target),
          savedName: (await window.db.getPage('B0')).bubbles[0].thai
        };
      } finally { window.fetch = realFetch; }
    });
    assert.deepEqual(lang.thai, ['ดีจัง','มือถือพัง','ดีจัง']);
    assert.deepEqual(lang.items, ['Great.','My phone broke.']);
    assert.ok(lang.context.some(line => line.includes('มิน → ครู')));
    assert.deepEqual(lang.meaning, [['ผู้กระทำและผู้รับการกระทำ'],['ยังไม่','คำปฏิเสธ'],[],['จำนวนหรือตัวเลข']]);
    assert.deepEqual(lang.rtl,[2,1]);
    assert.deepEqual(lang.names,['มิน']);
    assert.equal(lang.savedName,'มิน');
    assert.deepEqual(errors, []);
    console.log('PASS: contextual repeat lines, voice memory, RTL reading order, editable OCR, series names, meaning flags, and blind reader scoring');
    const importPage = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block'
    });
    const appUrl = process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/';
    const imageOrigin = 'https://fixture-images.test';
    const chapterUrl = 'https://fixture-chapter.test/chapter/42';
    const requestedImages = [];
    await importPage.route(/^https:\/\/fonts\./, route => route.abort());
    await importPage.route('https://**.workers.dev/extract?*', route => route.fulfill({
      status: 503, json: { error: 'temporarily unavailable' }, headers: { 'Access-Control-Allow-Origin': '*' }
    }));
    await importPage.route(chapterUrl, route => route.fulfill({
      contentType: 'text/html', headers: { 'Access-Control-Allow-Origin': '*' },
      body: `<title>Fixture chapter 42</title><img src="${imageOrigin}/other.jpg"><div class="reading-content">
        <div><img src="/loading.gif" data-src="${imageOrigin}/page-1.jpg"></div>
        <div><img data-src="${imageOrigin}/page-2.jpg"></div>
        <div><img data-src="${imageOrigin}/page-3.jpg"></div>
      </div>`
    }));
    await importPage.route(imageOrigin + '/**', async route => {
      requestedImages.push(route.request().url());
      return route.fulfill({ path: 'web_app/assets/demo_page_1.jpg', headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await importPage.route('**/js/translator-offline.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: `export function loadedTesseractLanguage(){return null}
        export function inferLangFromUrl(){return 'en'}
        export async function translatePageOffline(){return {bubbles:[{id:'fixture',xmin:10,ymin:10,xmax:80,ymax:80,thai:'ทดสอบ'}]}}`
    }));
    await importPage.goto(appUrl);
    assert.equal(await importPage.locator('#heroContinueSection').isVisible(), false);
    assert.equal(await importPage.locator('#offlineLibraryCard').isVisible(), false);
    assert.equal(await importPage.locator('#btnFetchUrl').isDisabled(), true);
    await importPage.locator('#homeUrlInput').fill('ดวลเดือด');
    assert.equal(await importPage.locator('#btnFetchUrl').innerText(), 'ค้นหา');
    await importPage.locator('#homeUrlInput').fill('https://fixture-chapter.test');
    assert.equal(await importPage.locator('#btnFetchUrl').innerText(), 'เปิดเว็บไซต์');
    await importPage.locator('#homeUrlInput').fill(chapterUrl);
    assert.equal(await importPage.locator('#btnFetchUrl').innerText(), 'แปลตอนนี้');
    await importPage.locator('#btnFetchUrl').click();
    await importPage.waitForFunction(() => document.querySelector('#readerSubtitle').textContent.includes('3/3'));
    const savedChapter = await importPage.evaluate(async () => {
      const db = await import(new URL('js/db.js', location.href));
      const series = (await db.getAllSeries()).find(s => s.title === 'Fixture chapter 42');
      const chapter = await db.getChapter(series.lastChapterId);
      const pages = await db.getPagesByChapter(chapter.id);
      return { ordered: pages.map(p => p.imageUrl), translated: pages.every(p => p.translated) };
    });
    assert.deepEqual(savedChapter.ordered, [1, 2, 3].map(i => `${imageOrigin}/page-${i}.jpg`));
    assert.equal(savedChapter.translated, true);
    assert.ok(requestedImages.some(url => url.endsWith('/page-1.jpg')));
    await importPage.locator('#btnReaderClose').click();
    await importPage.locator('#homeUrlInput').fill(chapterUrl + '?utm_source=share#page2');
    await importPage.locator('#btnFetchUrl').click();
    await importPage.waitForFunction(() => document.querySelector('#readerOverlay.open') && document.querySelector('#readerSubtitle').textContent.includes('3/3'));
    assert.equal(await importPage.evaluate(async () => {
      const db = await import('./js/db.js');
      const [series] = await db.getAllSeries();
      return (await db.getChaptersBySeries(series.id)).length;
    }), 1);
    await importPage.locator('#readerProgressStrip').click();
    await importPage.locator('.status-tile-retry').first().click();
    await importPage.waitForFunction(() => document.querySelector('.status-tile-retry')?.textContent === 'แปลหน้านี้ใหม่');
    const vision = await importPage.evaluate(async () => {
      const { createCloudPagePlan } = await import('./js/translation-reliability.js');
      const { eraseWatermarksOnCanvas } = await import('./js/canvas-renderer.js');
      const { polishThaiDialogue } = await import('./js/slang.js');
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 400;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 320, 400);
      ctx.fillStyle = 'black';
      ctx.fillRect(36, 44, 48, 12);
      ctx.fillRect(36, 85, 48, 12);
      const watermark = { xmin: 100, ymin: 100, xmax: 300, ymax: 150 };
      const caption = { xmin: 100, ymin: 200, xmax: 300, ymax: 250, shape: 'transparent',
        original: 'That night', thai: 'คืนนั้น' };
      const [result,invalid,blank] = createCloudPagePlan([{}, {}, {}], {pages:[
        {index:0,ok:true,bubbles:[caption],watermarks:[watermark]},
        {index:1,ok:true,bubbles:[]},
        {index:2,ok:true,bubbles:[],verifiedBlank:true}
      ]});
      const erased = eraseWatermarksOnCanvas(ctx,result.watermarks,canvas.width,canvas.height);
      return {shape:result.bubbles[0].shape,thai:result.bubbles[0].thai,erased,
        stampPixel:ctx.getImageData(60,50,1,1).data[0], captionPixel:ctx.getImageData(60,90,1,1).data[0],
        invalid:invalid.bubbles,blank:blank.bubbles,polite:polishThaiDialogue('ขอบคุณมากครับ','natural',false)};
    });
    assert.equal(vision.shape, 'transparent');
    assert.equal(vision.thai, 'คืนนั้น');
    assert.equal(vision.erased, 1);
    assert.ok(vision.stampPixel > 128);
    assert.equal(vision.captionPixel, 0);
    assert.equal(vision.invalid,null);
    assert.deepEqual(vision.blank,[]);
    assert.equal(vision.polite, 'ขอบคุณมากครับ');
    const fullPage = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block'
    });
    await fullPage.route(/^https:\/\/fonts\./, route => route.abort());
    await fullPage.route('**/js/app.js', route => route.fulfill({contentType:'text/javascript', body:''}));
    await fullPage.route('**/js/translator-offline.js', route => route.fulfill({contentType:'text/javascript',body:`
      export function inferLangFromUrl(){return 'en'}
      window.attempts=[]; window.resumedDraft=false;
      export async function translatePageOffline(src,opts) {
        const [page]=new Uint8Array(await src.slice(-1).arrayBuffer());
        const attempt=window.attempts.filter(i=>i===page).length+1;
        window.attempts.push(page);
        if(window.holdNext) {
          window.holdNext=false;
          await new Promise(resolve=>window.releasePage=resolve);
        }
        const bubble={id:'fixture'+page,xmin:10,ymin:10,xmax:300,ymax:300,thai:'คำแปลภาษาไทย '+page};
        if(page===0 && attempt>1) window.resumedDraft=opts.resume?.missing[0].id==='pending';
        if(page===0 && attempt<3) return {bubbles:[bubble],draft:{version:'fixture',ready:[bubble],missing:[{id:'pending',original:'Hello'}]}};
        if(page>0 && page<=5 && attempt===1) throw Object.assign(new Error('HTTP 503'),{status:503});
        if(window.emptyPage===page && !(window.rescue && opts.detailedScan && opts.force)) {
          return {bubbles:[],noStoryText:window.noStoryText || opts.ocrEngine==='paddle'};
        }
        if(window.unreadable===page) throw Object.assign(new Error('unreadable'),{code:'OCR_RETRYABLE'});
        return {bubbles:[bubble]};
      }
    `}));
    await fullPage.goto(appUrl);
    await fullPage.evaluate(async()=>{
      const db=await import(new URL('js/db.js',location.href));
      const {createReaderEditor}=await import(new URL('js/reader-editor.js',location.href));
      db.saveSettings({readingMode:'manga_ltr',autoTranslateAhead:false});
      const series=await db.saveSeries({id:'whole',title:'Whole'});
      const chapter=await db.saveChapter({id:'whole',seriesId:series.id,pageCount:21});
      const jpeg=await (await fetch('assets/demo_page_1.jpg')).blob();
      for(let i=0;i<21;i++) await db.savePage({id:'p'+i,chapterId:chapter.id,index:i,imageBlob:new Blob([jpeg,Uint8Array.of(i)],{type:'image/jpeg'})});
      window.testMessages=[];
      const reader=createReaderEditor({showToast:m=>window.testMessages.push(m)});
      await reader.openChapter(series,chapter);
    });
    await fullPage.locator('#btnReaderTranslateAll').click();
    await fullPage.waitForFunction(()=>document.querySelector('#readerSubtitle').textContent.includes('21/21'));
    const coverage=await fullPage.evaluate(async()=>{
      const db=await import(new URL('js/db.js',location.href));
      return {attempts:window.attempts,resumedDraft:window.resumedDraft,pages:(await db.getPagesByChapter('whole')).map(p=>[p.id,p.translated,p.bubbles[0]?.id,p.translationDraft])};
    });
    assert.deepEqual(coverage.attempts,[...Array.from({length:21},(_,i)=>i),0,1,2,3,4,5,0]);
    assert.equal(coverage.resumedDraft,true);
    assert.deepEqual(coverage.pages,Array.from({length:21},(_,i)=>['p'+i,true,'fixture'+i,null]));
    await fullPage.reload();
    await fullPage.evaluate(async()=>{
      const db=await import('./js/db.js');
      const {createReaderEditor}=await import('./js/reader-editor.js');
      const series=await db.getSeries('whole');
      const chapter=await db.getChapter('whole');
      const pages=await db.getPagesByChapter('whole');
      for(const i of [6,7,8]) await db.savePage({...pages[i],translated:false,bubbles:[]});
      window.unreadable=6; window.emptyPage=7;
      window.testMessages=[];
      await createReaderEditor({showToast:m=>window.testMessages.push(m)}).openChapter(series,chapter);
    });
    await fullPage.locator('#btnReaderTranslateAll').click();
    await fullPage.waitForFunction(()=>document.querySelector('#readerProgressSummary').textContent.includes('ลองใหม่อัตโนมัติ 1 หน้า'));
    assert.match(await fullPage.locator('#readerProgressSummary').innerText(), /รอตรวจ 1 หน้า/);
    assert.equal(await fullPage.locator('#readerEtaLine').isVisible(), false);
    assert.equal(await fullPage.evaluate(()=>window.testMessages.some(m=>m.includes('เหลือหน้า'))),false);
    assert.deepEqual(await fullPage.evaluate(()=>window.attempts),[6,7,7,8,6,6]);
    assert.equal(await fullPage.evaluate(async()=>(await import('./js/db.js')).getChapterQueue('whole').reason),'retry');
    assert.match(await fullPage.locator('#readerSubtitle').innerText(),/19\/21/);
    assert.deepEqual(await fullPage.evaluate(async()=>{
      const db=await import('./js/db.js');
      const pages=await db.getPagesByChapter('whole');
      return [db.getChapterQueue('whole').retryIds, pages[7].reviewEmpty, pages[8].translated];
    }),[['p6'],true,true]);
    await fullPage.evaluate(()=>{
      window.unreadable=null; window.rescue=true;
      window.holdNext=true;
    });
    const queueButton=fullPage.locator('#btnReaderTranslateAll');
    await fullPage.locator('#readerProgressStrip').click();
    assert.match(await fullPage.locator('#btnStatusTranslateMissing').innerText(), /สแกนละเอียด.*2 หน้า/);
    assert.match(await fullPage.locator('#readerStatusVerdictSub').innerText(), /ไม่พบข้อความ 1 หน้า/);
    await fullPage.locator('.status-page-tile').nth(7).getByText('ลากกรอบแปล').click();
    await fullPage.locator('#editorOverlay.open #btnEdRegionScan.accent').waitFor();
    await fullPage.locator('#btnEditorCancel').click();
    await fullPage.locator('#readerProgressStrip').click();
    await fullPage.locator('#btnStatusTranslateMissing').click();
    await fullPage.waitForFunction(()=>Boolean(window.releasePage));
    await queueButton.click();
    await queueButton.click();
    await fullPage.evaluate(()=>window.releasePage());
    await fullPage.waitForFunction(()=>window.testMessages.some(m=>m.includes('แปลครบทั้งหมด 21 หน้า')));
    assert.deepEqual(await fullPage.evaluate(()=>window.attempts),[6,7,7,8,6,6,6,7]);
    assert.match(await fullPage.locator('#readerSubtitle').innerText(),/21\/21/);
    // An already-started chapter must resume its saved retries on each new reader instance.
    await fullPage.evaluate(async()=>{
      const db=await import('./js/db.js');
      const pages=await db.getPagesByChapter('whole');
      await db.savePage({...pages[6],translated:false,bubbles:[]});
      db.setChapterQueue('whole',{reason:'retry',until:Date.now()+30000,retryRound:1});
    });
    for(let n=0;n<3;n++) {
      await fullPage.reload();
      await fullPage.evaluate(async last=>{
        const db=await import('./js/db.js');
        if(last) db.setChapterQueue('whole',{...db.getChapterQueue('whole'),until:Date.now()});
        const {createReaderEditor}=await import('./js/reader-editor.js');
        await createReaderEditor({showToast:()=>{}}).openChapter(await db.getSeries('whole'),await db.getChapter('whole'));
      },n===2);
      if(n<2) assert.deepEqual(await fullPage.evaluate(()=>window.attempts),[]);
    }
    await fullPage.waitForFunction(()=>document.querySelector('#readerSubtitle').textContent.includes('แปลแล้ว 21/21'));
    assert.deepEqual(await fullPage.evaluate(()=>window.attempts),[6]);
    await fullPage.reload();
    await fullPage.evaluate(async()=>{
      const db=await import('./js/db.js');
      const {createReaderEditor}=await import('./js/reader-editor.js');
      const series=await db.getSeries('whole');
      const pages=await db.getPagesByChapter('whole');
      const chapter=await db.saveChapter({id:'empty',seriesId:series.id,title:'Empty',pageCount:1});
      await db.saveChapter({id:'after',seriesId:series.id,title:'After',pageCount:1});
      for(const [idx,id] of [[7,'empty'],[8,'after']]) {
        await db.savePage({id,chapterId:id,index:0,imageBlob:pages[idx].imageBlob});
      }
      window.emptyPage=7;
      window.noStoryText=true;
      window.done=0;
      window.reader=createReaderEditor({showToast:m=>{if(m.includes('แปลครบทั้งหมด 1 หน้า')) window.done++;}});
      await window.reader.openChapter(series,chapter,{autoTranslateMissing:true,remaining:['after']});
    });
    await fullPage.waitForFunction(()=>window.done===2);
    assert.deepEqual(await fullPage.evaluate(()=>window.attempts),[7,7,8]);
    assert.deepEqual(await fullPage.evaluate(async()=>{
      const db=await import('./js/db.js');
      const chapter=await db.getChapter('empty');
      await window.reader.openChapter(await db.getSeries('whole'),chapter);
      const [page]=await db.getPagesByChapter('empty');
      return [page.reviewEmpty,page.translated,chapter.translatedCount,db.getChapterQueue('empty')];
    }),[false,true,1,null]);
    await fullPage.locator('#readerProgressStrip').click();
    assert.match(await fullPage.locator('#readerStatusVerdictSub').innerText(), /100%.*ไม่มีบทพูด 1 หน้า/);
    assert.equal(await fullPage.locator('#btnStatusTranslateMissing').isVisible(),false);
    await fullPage.locator('#btnStatusRecheckZero').click();
    assert.deepEqual(await fullPage.evaluate(()=>window.attempts),[7,7,8]);
    await fullPage.reload();
    await fullPage.evaluate(async()=>{
      const db=await import('./js/db.js');
      const {createReaderEditor}=await import('./js/reader-editor.js');
      const pages=await db.getPagesByChapter('whole');
      await db.savePage({...pages[6],translated:false,bubbles:[]});
      db.setChapterQueue('whole',{reason:'retry',until:Date.now(),retryRound:1,retryIds:['p6']});
      window.unreadable=6;
      window.testMessages=[];
      const reader=createReaderEditor({showToast:m=>window.testMessages.push(m)});
      await reader.openChapter(await db.getSeries('whole'),await db.getChapter('whole'));
    });
    await fullPage.waitForFunction(()=>document.querySelector('#readerProgressSummary').textContent.includes('เหลือหน้า 7 · แตะเพื่อตรวจ'));
    assert.equal(await fullPage.evaluate(async()=>(await import('./js/db.js')).getChapterQueue('whole').reason),'paused');
    assert.deepEqual(await fullPage.evaluate(()=>window.attempts),[6,6,6]);
    assert.match(await fullPage.locator('#readerSubtitle').innerText(),/20\/21/);
    assert.deepEqual(await fullPage.evaluate(async()=>{
      const db=await import('./js/db.js');
      const chapter=await db.saveChapter({id:'illustration',seriesId:'whole',pageCount:1});
      const imageUrl='assets/demo_page_1.jpg';
      const page=await db.savePage({id:'art',chapterId:chapter.id,index:0,imageUrl,reviewEmpty:true});
      for (let i=0;i<2;i++) await db.saveBrowserPage(page.id,imageUrl,{bubbles:[],verifiedBlank:true},'smart_auto');
      const saved=await db.getPage(page.id);
      return [saved.translated,saved.reviewEmpty,saved.engineUsed,(await db.getChapter(chapter.id)).translatedCount];
    }),[true,false,'verified_blank',1]);
    const detectGuard = await page.evaluate(async () => {
      const { detectSpeechBubbles } = await import('./js/translator-offline.js');
      const skin = document.createElement('canvas');
      skin.width = 720; skin.height = 1400;
      const sctx = skin.getContext('2d');
      sctx.fillStyle = '#e4c4b5';
      sctx.fillRect(0, 0, 720, 1400);
      // Dark hair/silhouette edge + stylized pink SFX strokes on skin artwork
      sctx.fillStyle = '#181417';
      sctx.fillRect(0, 0, 720, 180);
      sctx.fillRect(0, 180, 90, 900);
      sctx.strokeStyle = '#c46a8e';
      sctx.lineWidth = 8;
      for (let i = 0; i < 6; i++) {
        sctx.beginPath();
        sctx.moveTo(180 + i * 60, 260);
        sctx.lineTo(210 + i * 60, 390);
        sctx.lineTo(175 + i * 60, 520);
        sctx.stroke();
        sctx.beginPath();
        sctx.moveTo(140, 320 + i * 95);
        sctx.lineTo(620, 340 + i * 95);
        sctx.stroke();
      }
      const skinOpen = detectSpeechBubbles(skin).filter(r => r.priority === 2);

      const bubbleCanvas = document.createElement('canvas');
      bubbleCanvas.width = 720; bubbleCanvas.height = 1200;
      const bctx = bubbleCanvas.getContext('2d');
      bctx.fillStyle = '#405060';
      bctx.fillRect(0, 0, 720, 1200);
      bctx.fillStyle = '#ffffff';
      bctx.strokeStyle = '#111111';
      bctx.lineWidth = 6;
      bctx.beginPath();
      bctx.ellipse(360, 420, 150, 95, 0, 0, Math.PI * 2);
      bctx.fill();
      bctx.stroke();
      // Draw dense paired letter-like strokes so 10x10 active tiles see horizontal (>=3) and vertical (>=2) transitions
      bctx.fillStyle = '#111111';
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 7; col++) {
          const bx = 266 + col * 28;
          const by = 374 + row * 32;
          bctx.fillRect(bx, by, 4, 6);
          bctx.fillRect(bx + 8, by, 4, 6);
          bctx.fillRect(bx, by + 10, 4, 6);
          bctx.fillRect(bx + 8, by + 10, 4, 6);
        }
      }
      const realBubbles = detectSpeechBubbles(bubbleCanvas);
      return { skinOpenCount: skinOpen.length, realBubbleCount: realBubbles.length };
    });
    // Real canvas regression: a 65%-wide box on a tall strip used to
    // replace the artwork even if the stored background was simply wrong.
    const canvasGuard = await page.evaluate(async () => {
      const { drawBubbleOnCanvas } = await import('./js/canvas-renderer.js');
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 4000;
      const ctx = canvas.getContext('2d', {willReadFrequently:true});
      const box = {xmin:350, xmax:995, ymin:100, ymax:228, shape:'rounded',
        bgColor:'#ffffff', textColor:'#111111', thai:'ทดสอบ'};
      const changed = b => {
        for (let y=360; y<960; y+=10) {
          ctx.fillStyle = y%20 ? '#e4c4b5' : '#405060';
          ctx.fillRect(0,y,600,10);
        }
        const pixels = () => ctx.getImageData(200,380,400,560).data;
        const before = pixels();
        drawBubbleOnCanvas(ctx,b,canvas.width,canvas.height);
        const after = pixels();
        let count = 0;
        for (let i=0; i<after.length; i+=4) if (before[i]!==after[i]) count++;
        return count;
      };
      return {
        legacy: changed({...box,id:'sb_0',bgColor:'#e4c4b5',original:'소유 4'}),
        white: changed({...box,id:'px_1'}),
        badLine: changed({...box,id:'px_2',eraseLines:[box]}),
        manual: changed({...box,manualBg:true})
      };
    });
    assert.equal(canvasGuard.legacy,0);
    assert.ok(canvasGuard.white > 0 && canvasGuard.white < 10000);
    assert.equal(canvasGuard.badLine,canvasGuard.white);
    assert.ok(canvasGuard.manual > 150000);
    console.log('PASS: oversized auto boxes preserve artwork and outlined text, manual fills remain available');
    const cleanupGuard = await fullPage.evaluate(async () => {
      const db = await import('./js/db.js');
      const { createReaderEditor } = await import('./js/reader-editor.js');
      const series = await db.getSeries('whole');
      const ch = await db.saveChapter({ id: 'corrupted_legacy', seriesId: series.id, title: 'Legacy', pageCount: 1 });
      const demo = (await db.getPagesByChapter('whole'))[0];
      await db.savePage({
        id: 'corrupted_p0', chapterId: ch.id, index: 0, imageBlob: demo.imageBlob,
        width: 720, height: 5600, translated: true, ocrVersion: 3, engineUsed: 'smart_auto',
        translationDraft: {
          ready: [{id:'sb_0',xmin:70,xmax:920,ymin:200,ymax:340,shape:'rounded',bgColor:'#e4c4b5'}],
          missing: [{id:'pending',xmin:30,xmax:160,ymin:500,ymax:520,original:'Hello'}]
        },
        bubbles: [
          { id: 'sb_0', xmin: 70, xmax: 920, ymin: 200, ymax: 340, shape: 'rounded', bgColor: '#e4c4b5', textColor: '#111111', original: '소유 4', thai: 'แสดงความเป็นเจ้าของ 4' },
          { id: 'manual_1', xmin: 100, xmax: 350, ymin: 400, ymax: 440, shape: 'ellipse', bgColor: '#ffffff', textColor: '#111111', original: '야', thai: 'นี่!', manual: true }
        ]
      });
      await createReaderEditor({ showToast: () => {} }).openChapter(series, ch);
      const cleaned = await db.getPage('corrupted_p0');
      return {
        translated: cleaned.translated,
        reviewEmpty: cleaned.reviewEmpty,
        draftIds: [...cleaned.translationDraft.ready,...cleaned.translationDraft.missing].map(b=>b.id),
        remainingIds: (cleaned.bubbles || []).map(b => b.id)
      };
    });
    assert.deepEqual({ ...detectGuard, ...cleanupGuard }, {
      skinOpenCount: 0,
      realBubbleCount: 1,
      translated: false,
      reviewEmpty: false,
      draftIds: ['pending'],
      remainingIds: ['manual_1']
    });
    console.log('PASS: skin-colored artwork yields 0 openBoxes, real bubble detected, corrupted legacy sb_0 auto-cleaned on open');
    console.log('PASS: detailed retry rescues an empty page, persistent OCR errors pause for manual review');
    console.log('PASS: a verified illustration stays complete after reopening and the next chapter completes');
    console.log('PASS: a pending retry survives three reloads and finishes only the remaining page without a tap');
    console.log('PASS: rapid pause and resume finishes without a spurious second-tab lock');
    console.log('PASS: one click recovers partial drafts and five transient failures; unreadable and empty pages do not block later pages');
    console.log('PASS: pasted cross-origin chapter; Worker unavailable; all three nested lazy images in order; explicit translate action processes every page');
    console.log('PASS: mobile viewport; chapter switch, partial results, retry only missing pages, and IndexedDB persistence');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
