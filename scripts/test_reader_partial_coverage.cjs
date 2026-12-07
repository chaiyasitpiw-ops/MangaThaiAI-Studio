/** Playwright + Chromium; serve web_app at MANGA_TEST_URL (default 127.0.0.1:4189). */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    await page.route('**/js/app.js', route=>route.fulfill({contentType:'text/javascript',body:''}));
    await page.route(/^https:\/\/fonts\./, route=>route.abort());
    const url='https://coverage-fixture.test';
    const host=process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/';
    const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'};
    const line={text:'The door is locked.',bbox:[100,100,450,300]};
    const caption={text:'You have found 12 potions.',bbox:[480,550,870,700]};
    const removable={text:'Take the shield.',bbox:[220,760,480,870]};
    let scans=0, translations=0, cropCalls=0, phase=0;
    await page.route(url+'/**', async route=>{
      if (route.request().method()==='OPTIONS') return route.fulfill({status:204,headers});
      if (new URL(route.request().url()).pathname==='/translate') {
        translations++;
        const body=route.request().postDataJSON().q;
        const translated=body.split('[[[B]]]').map(text=>text.includes('12') ? 'คุณพบยา 12 ขวด'
          : /shield/i.test(text) ? 'หยิบโล่ไป' : 'ประตูล็อกอยู่').join('\n[[[B]]]\n');
        return route.fulfill({json:{translated},headers});
      }
      if (!route.request().postDataJSON().scanStoryText) {
        cropCalls++;
        if (phase===3) return route.fulfill({status:503,json:{error:'fixture timeout'},headers});
        return route.fulfill({json:{text:''},headers});
      }
      scans++;
      const rows=[{status:'uncertain',blocks:[line,caption,removable]}, {status:'uncertain',blocks:[]},
        {status:'complete',blocks:[line,caption,removable]},
        {status:'complete',blocks:[line]}];
      return route.fulfill({json:{storyScan:rows[phase]},headers});
    });
    async function open(makeFixture=false) {
      await page.goto(host);
      await page.evaluate(async ({url,makeFixture})=>{
        const db=await import('./js/db.js');
        const {createReaderEditor}=await import('./js/reader-editor.js');
        db.saveSettings({engine:'offline',workerUrl:url,spaceUrl:'',readingMode:'manga_ltr'});
        if (makeFixture) {
          const series=await db.saveSeries({id:'coverage-series',title:'Coverage'});
          const chapter=await db.saveChapter({id:'coverage-chapter',seriesId:series.id,title:'Chapter',pageCount:1});
          const canvas=document.createElement('canvas'); canvas.width=canvas.height=256;
          const ctx=canvas.getContext('2d'); ctx.fillStyle='#939393'; ctx.fillRect(0,0,256,256);
          const imageBlob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
          await db.savePage({id:'coverage0',chapterId:chapter.id,index:0,imageBlob});
        }
        const series=await db.getSeries('coverage-series');
        const chapter=await db.getChapter('coverage-chapter');
        window.saved=async()=> (await db.getPagesByChapter(chapter.id))[0];
        window.toasts=[];
        const reader=createReaderEditor({showToast:m=>window.toasts.push(m)});
        await reader.openChapter(series,chapter);
      },{url,makeFixture});
    }
    const read=()=>page.evaluate(()=>window.saved());
    const translate=()=>page.locator('[data-action="translate"]').click();
    await open(true);
    await translate();
    await page.waitForFunction(()=>window.toasts.some(m=>m.includes('ยังอ่านข้อความไม่ครบ')));
    const first=await read();
    assert.equal(first.translated,false);
    assert.equal(first.translationDraft.coverageUncertain,true);
    assert.deepEqual(first.bubbles.map(b=>b.thai),['ประตูล็อกอยู่','คุณพบยา 12 ขวด','หยิบโล่ไป']);
    assert.match(await page.locator('#readerSubtitle').textContent(),/0\/1/);
    assert.equal(translations,1);

    // Reload and another uncertain response with no usable OCR must not erase results.
    phase=1;
    await open();
    assert.match(await page.locator('#pgStatus_0').textContent(),/บันทึกคำแปลแล้ว 3 ข้อความ/);
    await translate();
    await page.waitForFunction(()=>window.toasts.some(m=>m.includes('ยังอ่านข้อความไม่ครบ')));
    assert.deepEqual((await read()).bubbles,first.bubbles);
    assert.equal(translations,1);
    assert.equal(scans,2);

    await page.locator('[data-action="edit"]').click();
    await page.locator('#edBubbleText').fill('ประตูถูกล็อก');
    await page.locator('.bubble-box').nth(2).click();
    await page.locator('#btnEdDeleteBubble').click();
    await page.locator('#btnEditorSave').click();
    await page.waitForFunction(()=>window.toasts.some(m=>m.includes('บันทึกการแก้ไข')));
    assert.match(await page.locator('#readerSubtitle').textContent(),/0\/1/);
    assert.equal((await read()).bubbles[0].thai,'ประตูถูกล็อก');

    // A confirmed scan completes the page, retaining the edit and the cached caption.
    phase=2;
    await open();
    await translate();
    await page.waitForFunction(()=> document.querySelector('#pgStatus_0')?.textContent.includes('แปลแล้ว ('));
    const last=await read();
    assert.equal(last.translationDraft,null);
    assert.deepEqual(last.bubbles.map(b=>b.thai),['ประตูถูกล็อก','คุณพบยา 12 ขวด']);
    assert.equal(scans,3,'OCR must re-run after coverage uncertainty, including after reload');
    assert.equal(translations,2,'Unedited caption should come from the previous draft');
    assert.deepEqual(errors,[]);
    phase=3;
    await open();
    await page.evaluate(async () => {
      const db=await import('./js/db.js');
      const original=await window.saved();
      const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#6186a8';ctx.fillRect(0,0,256,256);
      ctx.fillStyle='#fff';ctx.fillRect(35,50,175,95);
      ctx.fillStyle='#000';ctx.font='20px sans-serif';ctx.fillText('The door is locked.',44,102);
      const imageBlob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      await db.savePage({...original,imageBlob,bubbles:[],translated:false,translationOutcome:null,
        translationDraft:null,manuallyEdited:false});
    });
    await open();
    const cropsBefore=cropCalls;
    await translate();
    await page.waitForFunction(()=>window.toasts.some(m=>m.includes('ยังอ่านข้อความไม่ครบ')));
    assert.ok(cropCalls>cropsBefore,'Fixture should exercise the crop failure after story OCR');
    const cropPartial=await read();
    assert.equal(cropPartial.translated,false);
    assert.equal(cropPartial.translationDraft.coverageUncertain,true);
    assert.deepEqual(cropPartial.bubbles.map(b=>b.thai),['ประตูล็อกอยู่']);
    console.log('PASS: story-scan Thai survives a transient failure in the independent crop OCR.');
    console.log('PASS: partial Thai persists through reload and empty rescans; confirmed coverage completes the page without losing manual edits or restoring intentionally removed text.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
