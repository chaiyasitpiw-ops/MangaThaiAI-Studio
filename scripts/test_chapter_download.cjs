const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  try {
    const page=await browser.newPage({viewport:{width:375,height:812},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://**',r=>r.abort());
    await page.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      db.saveSettings({autoTranslateAhead:false,readingMode:'manga_ltr',autoHideReaderBars:false,eraseWatermarks:false});
      await db.saveSeries({id:'story',title:'แสงดาว',lastReadAt:Date.now(),lastChapterId:'chapter',sourceLang:'es'});
      await db.saveChapter({id:'chapter',title:'ตอนที่ 12',seriesId:'story',pageCount:3,translatedCount:3});
      for (let i=0;i<3;i++) {
        const c=document.createElement('canvas');
        c.width=360;c.height=i===1?9500:460;
        const ctx=c.getContext('2d');
        ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
        const imageBlob=await new Promise(r=>c.toBlob(r));
        const bubbles=[{id:'box',original:['¿Dónde estás?','Te espero.','¡Gracias!'][i],
          thai:['คุณอยู่ที่ไหน?','ฉันรอคุณอยู่นะ','ขอบคุณ'][i],xmin:100,xmax:900,ymin:410,ymax:590,manual:i===2}];
        if (i===0) bubbles.push({...bubbles[0],id:'secret',original:'secret',hidden:true});
        await db.savePage({id:'p'+i,chapterId:'chapter',index:i,imageBlob,imageUrl:'https://reader.invalid/secret/'+i,
          width:c.width,height:c.height,translated:true,ocrVersion:3,bubbles});
      }
    });
    await page.reload();
    await page.click('#btnHeroResume');
    await page.click('#readerMore summary');
    await page.click('#readerMore [data-chapter-download]');
    const snap=async name=>{
      if (process.env.CHAPTER_SHOTS) await page.screenshot({path:process.env.CHAPTER_SHOTS+'/'+name+'.png'});
      assert.ok(await page.locator('#chapterDownload').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    };
    const get=async id=>{
      const [d]=await Promise.all([page.waitForEvent('download'),page.click(id)]);
      assert.match(d.suggestedFilename(),/แสงดาว.*12/);
      return fs.readFile(await d.path());
    };
    async function inspect(bytes) {
      return page.evaluate(async buffer=>{
        const {unzipSync,strFromU8}=await import('./vendor/fflate.js');
        const raw=Uint8Array.from(atob(buffer),c=>c.charCodeAt(0));
        const entries=unzipSync(raw);
        const pictures=[];
        for (const [name,bytes] of Object.entries(entries)) if (name.endsWith('.jpg')) {
          const img=await createImageBitmap(new Blob([bytes]));
          const canvas=document.createElement('canvas');
          canvas.width=img.width;canvas.height=img.height;
          const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
          const dark=ctx.getImageData(0,0,img.width,img.height).data.some(v=>v<120);
          pictures.push([name,img.width,img.height,dark]);
          img.close();
        }
        return {names:Object.keys(entries),pictures,review:entries['dialogue.json'] && strFromU8(entries['dialogue.json'])};
      },bytes.toString('base64'));
    }
    await snap('personal');
    const plain=await inspect(await get('#exportBook'));
    assert.deepEqual(plain.names,['0001.jpg','0002_001.jpg','0002_002.jpg','0002_003.jpg','0003.jpg']);
    assert.equal(plain.pictures.slice(1,4).reduce((h,p)=>h+p[2],0),9500);
    assert.ok(plain.pictures.every(p=>p[1]===360));
    assert.ok([0,2,4].every(i=>plain.pictures[i][3]));
    await page.selectOption('#bookFormat','cbz');
    assert.deepEqual((await inspect(await get('#exportBook'))).names,plain.names);
    await page.selectOption('#bookFormat','pdf');
    assert.equal((await get('#exportBook')).subarray(0,5).toString(),'%PDF-');
    await page.selectOption('#bookFormat','txt');
    assert.match((await get('#exportBook')).toString(),/¿Dónde estás[?]/);
    await page.click('#reviewMode');
    await snap('review');
    const bundle=await inspect(await get('#exportReview'));
    assert.deepEqual(bundle.pictures.map(p=>p[0]),plain.names.map(name=>'pages/'+name));
    assert.ok(bundle.names.includes('README.txt'));
    assert.doesNotMatch(bundle.review,/secret|imageUrl|imageBlob|reader\.invalid/);
    await page.selectOption('#reviewFormat','json');
    assert.equal((await get('#exportReview')).toString(),bundle.review);
    const data=JSON.parse(bundle.review);
    assert.equal(data.lines.length,3);
    const upload=async obj=>page.setInputFiles('#reviewFile',{name:'dialogue.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))});
    await upload({...data,chapterKey:'another'});
    await page.getByText('ไฟล์นี้เป็นของตอนอื่น').waitFor();
    await upload({...data,lines:[data.lines[0],data.lines[0]]});
    await page.getByText('รหัสกล่องหายหรือซ้ำกัน').waitFor();
    data.lines.forEach((entry,i)=>entry.revised=['อยู่ไหนเหรอ?','รออยู่นะ','ขอบใจจ้ะ'][i]);
    await upload(data);
    await page.waitForSelector('#reviewChanges input');
    await page.locator('#applyReview:enabled').waitFor();
    await snap('preview');
    assert.equal(await page.locator('#reviewChanges input:checked').count(),2);
    const read=()=>page.evaluate(async()=>{
      const db=await import('./js/db.js');
      return (await db.getPagesByChapter('chapter')).map(p=>[p.bubbles[0].thai,p.bubbles[0].previousThai,p.imageBlob.size]);
    });
    const old=await read();
    assert.equal(old[0][0],data.lines[0].thai);
    // A concurrent edit on the second page must also roll back the first.
    const concurrent=text=>page.evaluate(async thai=>{
      const db=await import('./js/db.js');
      const page=await db.getPage('p1');
      page.bubbles[0].thai=thai;
      await db.savePage(page);
    },text);
    await concurrent('แก้จากอีกแท็บแล้ว');
    await page.click('#applyReview');
    await page.locator('#downloadMessage').filter({hasText:'มีการแก้ไขหน้านี้แล้ว'}).waitFor();
    assert.deepEqual((await read())[0],old[0]);
    await concurrent(old[1][0]);
    await page.click('#applyReview');
    await page.locator('#downloadMessage').filter({hasText:'บันทึกแล้ว'}).waitFor();
    const after=await read();
    assert.deepEqual(after.map(p=>p[0]),['อยู่ไหนเหรอ?','รออยู่นะ','ขอบคุณ']);
    assert.deepEqual(after.slice(0,2).map(p=>p[1]),old.slice(0,2).map(p=>p[0]));
    assert.deepEqual(after.map(p=>p[2]),old.map(p=>p[2]));
    await upload(data);
    await page.locator('#downloadMessage').filter({hasText:'บทพูดเปลี่ยนไป'}).waitFor();
    await page.click('#closeDownload');
    await page.click('#readerProgressStrip');
    await page.click('#readerStatusSheet [data-chapter-download]');
    await page.click('#reviewMode');
    await page.selectOption('#reviewFormat','json');
    const reloaded=JSON.parse(await get('#exportReview'));
    assert.equal(reloaded.lines[0].thai,after[0][0]);
    const edits=await page.evaluate(async()=>{
      const vault=await import('./js/vault.js');
      const history=(await vault.listArchive()).filter(item=>item.kind==='edit');
      await vault.undoEdit(history.find(item=>item.title.endsWith('หน้า 1')).id);
      return history.length;
    });
    assert.equal(edits,2);
    assert.equal((await read())[0][0],old[0][0]);
    await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      const p=await db.getPage('p1');
      await db.savePage({...p,translated:false,bubbles:[]});
    });
    await page.reload();
    await page.click('#btnHeroResume');
    await page.click('#readerMore summary');
    await page.click('#readerMore [data-chapter-download]');
    await page.locator('#downloadCount').filter({hasText:'แปลแล้ว 2 จาก 3 หน้า'}).waitFor();
    page.once('dialog',dialog=>dialog.accept());
    const partial=await inspect(await get('#exportBook'));
    assert.deepEqual(partial.names,['0001.jpg','0003.jpg']);
    await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      const p=await db.getPage('p2');
      const tx=(await db.openDB()).transaction('pages','readwrite');
      tx.objectStore('pages').put({...p,imageBlob:null,imageUrl:new URL('assets/hanru-192.png',location.href).href});
      await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=reject;});
    });
    await page.reload();
    await page.click('#btnHeroResume');
    await page.click('#readerMore summary');
    await page.click('#readerMore [data-chapter-download]');
    await page.click('#saveOffline');
    await page.locator('#offlineImageStatus').filter({hasText:'3/3'}).waitFor();
    assert.ok(await page.evaluate(async()=>(await (await import('./js/db.js')).getPage('p2')).imageBlob.size>0));
    // Reuse the chapter offline. Only explicitly accepted suggestions may be persisted.
    await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      const pairs=[
        [['¿Ya comiste?','คุณได้กินข้าวแล้วหรือยัง?']],
        [['No.','ไม่ใช่ครับ'],['Tengo hambre.','ผมหิว'],['Yo también.','ฉันด้วย']],
        [['TENIA UNA REUNIÓN, ASI QUE PASE DE CAMINO AL SALIR TEMPRANO.','ฉันมีประชุม เลยแวะมาตอนกลับบ้านแต่เช้า'],['¿Estás listo?','คุณพร้อมแล้วหรือยัง?',true]]
      ];
      for (const p of await db.getPagesByChapter('chapter')) {
        const bubbles=pairs[p.index].map(([original,thai,manual=false],i)=>({id:'b'+i,original,thai,manual,
          xmin:100,xmax:900,ymin:60+300*i,ymax:220+300*i}));
        await db.savePage({...p,translated:true,ocrVersion:3,bubbles});
      }
    });
    await page.reload();
    await page.click('#btnHeroResume');
    await page.click('#readerMore summary');
    await page.click('#readerMore [data-refine-chapter]');
    await page.locator('#applyReview:enabled').waitFor();
    const changes=page.locator('#reviewChanges');
    assert.equal(await changes.locator('input:checked').count(),4);
    const text=await changes.innerText();
    assert.match(text,/ก่อนหน้า +คุณได้กินข้าวแล้วหรือยัง/);
    assert.match(text,/ยังไม่ได้กินครับ/);
    assert.match(text,/ฉันก็หิวเหมือนกัน/);
    assert.match(text,/แวะมาระหว่างทาง/);
    assert.doesNotMatch(text,/พร้อม/);
    await snap('refine');
    const initial=await read();
    assert.equal(initial[1][0],'ไม่ใช่ครับ');
    await page.click('#clearReview');
    assert.ok(await page.isDisabled('#applyReview'));
    await changes.locator('input').nth(1).check();
    await page.click('#applyReview');
    await page.locator('#downloadMessage').filter({hasText:'บันทึกแล้ว 1 กล่อง'}).waitFor();
    const result=await read();
    assert.deepEqual(result[1],['ยังไม่ได้กินครับ','ไม่ใช่ครับ',initial[1][2]]);
    assert.deepEqual(result[0],initial[0]);
    assert.deepEqual(result[2],initial[2]);
    await page.click('#closeDownload');
    await page.click('#readerProgressStrip');
    await page.click('#readerStatusSheet [data-chapter-download]');
    await page.locator('#personalFiles').waitFor();
    await page.click('#reviewMode');
    await page.locator('#exportReview').waitFor();
    await page.evaluate(async()=>{
      const vault=await import('./js/vault.js');
      const history=await vault.listArchive();
      await vault.undoEdit(history.find(item=>item.kind==='edit' && item.title.endsWith('หน้า 2')).id);
    });
    assert.deepEqual(await read(),initial);
    console.log('PASS chapter conversation preview, cross-page answers, manual protection, selective apply, download mode and undo');
    assert.deepEqual(errors,[]);
    console.log('PASS ordered Thai images, full-height strips, bilingual AI bundle, JSON review, manual text, stale files, image preservation and undo');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
