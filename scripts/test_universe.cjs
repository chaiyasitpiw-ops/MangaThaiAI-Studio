// All fixtures, dialogue and speech are local. Run against web_app on port 4189.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, args:['--no-sandbox']});
  const p = await browser.newPage({serviceWorkers:'block', isMobile:true, hasTouch:true, viewport:{width:375,height:812}});
  const errors = [];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(7000);
  try {
    await p.route('https://**',route=>route.abort());
    await p.addInitScript(()=>{
      window.spoken = [];
      window.localThai = true;
      Object.defineProperty(window,'speechSynthesis',{ configurable:true,value:{
        cancel(){},
        getVoices(){ return [{lang:'th-TH',voiceURI:'v1',localService:window.localThai}]; },
        speak(u){ window.spoken.push(u.text); setTimeout(()=>u.onend?.(),10); }
      }});
      window.SpeechSynthesisUtterance = class { constructor(text){this.text=text;} };
    });
    await p.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await p.evaluate(async()=>{
      const db = await import('./js/db.js');
      db.saveSettings({readingMode:'manga_ltr',autoTranslateAhead:false,autoHideReaderBars:false});
      const imageBlob = await (await fetch('./assets/demo_page_1.jpg')).blob();
      await db.saveSeries({id:'test',title:'โลกจำลอง',lastReadAt:Date.now(),lastChapterId:'now'});
      const make = async (id, no, createdAt, lines, visits) => {
        await db.saveChapter({id,seriesId:'test',title:'ตอนที่ '+no,createdAt,pageCount:lines.length,
          translatedCount:lines.length,journal:{visits,notes:[]}});
        for (const [index,thai] of lines.entries()) {
          await db.savePage({id:id+index,chapterId:id,index,imageBlob,translated:true,ocrVersion:3,
            bubbles:[{id:'bubble'+index, speaker:index?'เมย์':'เรน',listener:index?'เรน':'เมย์',thai,
              original:'Hello',xmin:120,xmax:710,ymin:240,ymax:440},
              {hidden:true,thai:'ซ่อนข้อความ',speaker:'คนลับ'}]});
        }
      };
      await make('old',1,1,['กุญแจเก่า','หน้านี้ถูกข้าม'],['old0']);
      await make('next',3,2,['เฉลยตอนหน้า'],['next0']);
      await make('now',2,3,['คุณกำลังทำอะไรอยู่?','ฝนตกแล้ว'],['now1']);
    });
    await p.reload();
    await p.click('#btnHeroResume');
    await p.waitForSelector('#readerCanvas_0[data-painted="1"]');
    const open = async()=>{
      await p.click('#readerMore summary');
      await p.click('#openWorld');
      await p.waitForSelector('#worldBody label');
    };
    const tab = async name => {
      await p.click('[data-world="'+name+'"]');
      await p.waitForFunction(()=>!document.getElementById('worldBody').textContent.includes('กำลังรวบรวม'));
    };
    const action = text => p.locator('#worldBody').getByRole('button',{name:text,exact:true}).click();
    const close = ()=>p.click('#worldClose');
    const content = ()=>p.innerText('#worldBody');
    await open();
    await p.evaluate(async()=>{
      const {toneIdeas,sceneMood} = await import('./js/scene-effects.js');
      const {readerRank} = await import('./js/story-journal.js');
      if (readerRank(10).level!==2 || readerRank(20).level!==3) throw Error('rank');
      if (sceneMood([{hidden:true,thai:'ฝนตก'},{mood:'โกรธ'}])!=='fire') throw Error('mood');
      if (toneIdeas({thai:'คุณกำลังทำอะไรอยู่?',mood:'โกรธ'})[0][0]!=='หนักแน่น') throw Error('tone');
    });
    await p.locator('#worldBody input[type=checkbox]').first().check();
    await p.waitForSelector('#sceneLight:not([hidden])');
    await tab('cast');
    assert.match(await content(),/เรน · 2 บทพูด/);
    assert.doesNotMatch(await content(),/เฉลยตอนหน้า|ฝนตกแล้ว|หน้านี้ถูกข้าม|คนลับ/);
    await p.click('.world-orbit button');
    assert.equal(await p.innerText('.world-orbit strong'),'เมย์');
    await p.click('#worldBody summary');
    await p.selectOption('select[aria-label="ความสัมพันธ์"]','คู่แข่ง');
    await action('บันทึก');
    await p.waitForSelector('#worldBody .world-delete');
    await tab('ask');
    await p.fill('#worldBody input','เรนกับเมย์');
    await action('ค้นหา');
    assert.match(await content(),/คู่แข่ง/);
    await p.fill('#worldBody input','เรนพูดกับใคร');
    await action('ค้นหา');
    assert.match(await content(),/คุยกับ เมย์/);
    assert.match(await content(),/กุญแจเก่า/);
    await tab('notes');
    await p.fill('#worldBody input','น่าจะเจอฝน');
    await action('✦ ทายเรื่อง');
    await p.waitForSelector('#worldBody article');
    await action('＋ เก็บประโยคนี้');
    await p.waitForFunction(()=>document.querySelectorAll('#worldBody article').length===2);
    await tab('rank');
    assert.match(await content(),/20 XP/);
    await tab('play');
    await action('◐ ลากเทียบภาพ');
    await p.waitForSelector('.world-compare canvas:nth-child(2)');
    const bounds = await p.locator('.world-compare').boundingBox();
    await p.touchscreen.tap(bounds.x+bounds.width*0.25,bounds.y+25);
    assert.ok(Math.abs(Number(await p.inputValue('#worldBody input[type=range]'))-25)<=1);
    assert.ok(await p.evaluate(()=> {
      const [a,b] = document.querySelectorAll('.world-compare canvas');
      return a.width===b.width && a.height===b.height && a.toDataURL()!==b.toDataURL();
    }));
    await tab('play');
    await action('▶ เล่นตามบทพูด');
    await p.waitForSelector('#guidedAuto[aria-pressed=true]');
    await p.waitForFunction(()=>document.querySelector('#guidedText').textContent==='ฝนตกแล้ว');
    assert.equal(await p.getAttribute('#guidedAuto','aria-pressed'),'false');
    await p.click('#guidedClose');
    await open();
    assert.equal(await p.getAttribute('#sceneLight','data-scene'),'rain');
    await tab('notes');
    await action('ทายถูก');
    await p.waitForSelector('#worldBody article .world-primary');
    await p.locator('#worldBody article').filter({hasText:'น่าจะเจอฝน'}).getByText(/หน้า 1 →/).first().click();
    await p.waitForSelector('#readerCanvas_0[data-painted="1"]');
    await open();
    await tab('notes');
    assert.doesNotMatch(await content(),/ทายถูก/);
    assert.match(await content(),/น่าจะเจอฝน/);
    await tab('play');
    await action('เริ่มสวมบท');
    await p.waitForSelector('#roleNext');
    assert.deepEqual(await p.evaluate(()=>window.spoken),[]);
    await p.click('#roleNext');
    await p.waitForFunction(()=>window.spoken.length === 1);
    assert.deepEqual(await p.evaluate(()=>window.spoken),['ฝนตกแล้ว']);
    await p.waitForSelector('#stopDub',{state:'hidden'});
    await open();
    await p.evaluate(()=>{ window.localThai = false; });
    await p.selectOption('#worldBody select','เรน');
    await action('เริ่มสวมบท');
    await p.waitForSelector('#roleNext');
    assert.match(await p.innerText('#roleNext'),/ไม่มีเสียงไทย/);
    await p.click('#stopDub');
    await p.locator('#btnReaderEditPage').evaluate(b=>b.click());
    await p.click('#toggleTones');
    assert.equal(await p.locator('#toneOptions button').count(),3);
    await p.locator('#toneOptions button').first().click();
    assert.notEqual(await p.inputValue('#edBubbleText'),'ฝนตกแล้ว');
    await p.click('#btnEditorSave');
    await open();
    await tab('notes');
    assert.match(await content(),/ทายถูก/);
    await p.locator('#worldBody article').filter({hasText:'กุญแจเก่า'}).getByText(/ตอนที่ 1 · หน้า 1/).click();
    await p.waitForFunction(()=>document.getElementById('readerMoreTitle').textContent.includes('ตอนที่ 1'));
    await open();
    await tab('cast');
    assert.doesNotMatch(await content(),/คู่แข่ง|ฝนตกแล้ว|หน้านี้ถูกข้าม/);
    await close();
    await p.click('#btnReaderClose');
    assert.ok(await p.isHidden('#sceneLight'));
    assert.deepEqual(errors,[]);
    console.log('PASS local reader modes, visited-page boundary, chapter order, notes, roleplay, tone choices and comparison');
  } catch(e) {
    console.error(errors,await p.locator('#worldBody').innerText().catch(()=>''),await p.locator('#worldStatus').innerText().catch(()=>''));
    throw e;
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
