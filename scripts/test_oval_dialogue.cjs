// Serve web_app on port 4189. Set SAMPLE_PNG to save the Spanish / Thai proof.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, args:['--no-sandbox']});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}, serviceWorkers:'block'});
    const url = process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/';
    await page.route('**/*', route => {
      const req = new URL(route.request().url());
      if (req.origin !== new URL(url).origin) return route.abort();
      if (req.pathname.endsWith('/js/app.js')) return route.fulfill({contentType:'text/javascript',body:''});
      return route.continue();
    });
    await page.goto(url);
    const result = await page.evaluate(async () => {
      const {drawBubbleOnCanvas,renderPageToBlob} = await import('./js/canvas-renderer.js');
      const canvas = document.createElement('canvas');
      canvas.width = 800;
      canvas.height = 1000;
      const g = canvas.getContext('2d',{willReadFrequently:true});
      const bg = g.createLinearGradient(0,0,800,1000);
      bg.addColorStop(0,'#bfd6ea');
      bg.addColorStop(1,'#686998');
      g.fillStyle = bg;
      g.fillRect(0,0,800,1000);
      const items = [
        [286,179,384,268,['¿POR QUÉ NO','ME LO DIJISTE','ANTES?'],'ทำไมถึงไม่บอกฉันตั้งแต่แรกล่ะ?'],
        [542,423,368,246,['ESPERA…','¿DE VERDAD?'],'เดี๋ยวนะ… พูดจริงเหรอ?!','kanit'],
        [311,689,412,280,['PENSÉ QUE','NO VOLVERÍAS','AQUÍ.'],'ฉันนึกว่าเธอจะไม่กลับมาที่นี่อีกแล้ว'],
        [585,898,280,154,['¡CLARO!'],'แน่นอน!']
      ];
      const rect = (x,y,w,h) => ({xmin:(x-w/2)*1.25,xmax:(x+w/2)*1.25,ymin:y-h/2,ymax:y+h/2});
      const boxes = items.map(([x,y,w,h,rows,thai,fontFamily],i) => {
        const dark = i === 2;
        g.fillStyle = dark ? '#171627' : '#fff';
        g.strokeStyle = dark ? '#fff' : '#171627';
        g.lineWidth = 4;
        g.beginPath();
        g.ellipse(x,y,w/2+6,h/2+6,0,0,Math.PI*2);
        g.stroke();
        g.fill();
        g.fillStyle = dark ? '#fff' : '#111';
        g.font = 'bold 29px sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const eraseLines = rows.map((line,j) => {
          const cy = y + (j-(rows.length-1)/2)*36;
          g.fillText(line,x,cy);
          return rect(x,cy,g.measureText(line).width+6,32);
        });
        return {...rect(x,y,w,h),shape:'ellipse',original:rows.join(' '),thai,fontFamily,eraseLines};
      });
      const src = canvas.toDataURL();
      const blob = await renderPageToBlob(src,boxes,{mimeType:'image/png',eraseWatermarks:false});
      const proof = document.createElement('canvas');
      proof.width = 1600;
      proof.height = 1000;
      const p = proof.getContext('2d');
      p.drawImage(canvas,0,0);
      p.drawImage(await createImageBitmap(blob),800,0);
      const lines = [];
      const draw = g.fillText.bind(g);
      let index;
      g.fillText = (line,x,y) => {
        const m = g.measureText(line);
        const [cx,cy,w,h] = items[index];
        const dx = Math.max(cx-x+m.actualBoundingBoxLeft,x-cx+m.actualBoundingBoxRight);
        const dy = Math.max(cy-y+m.actualBoundingBoxAscent,y-cy+m.actualBoundingBoxDescent);
        lines.push({index,line,inside:(2*dx/w)**2+(2*dy/h)**2<=1,top:y-m.actualBoundingBoxAscent,bottom:y+m.actualBoundingBoxDescent});
        draw(line,x,y);
      };
      for (index=0;index<boxes.length;index++) drawBubbleOnCanvas(g,boxes[index],800,1000);
      const screen = g.getImageData(0,0,800,1000).data;
      const exported = p.getImageData(800,0,800,1000).data;
      return {lines,expected:boxes.map(b=>b.thai),same:screen.every((v,i)=>v===exported[i]),
        fonts:Array.from(document.fonts).filter(f=>f.status==='loaded').map(f=>f.family),png:proof.toDataURL()};
    });
    if (process.env.SAMPLE_PNG) fs.writeFileSync(process.env.SAMPLE_PNG,Buffer.from(result.png.split(',')[1],'base64'));
    assert.ok(result.fonts.includes('HanruMali') && result.fonts.includes('HanruDisplay'));
    assert.ok(result.same,'screen and exported pixels differ');
    assert.deepEqual(result.lines.filter(r=>r.index===1).map(r=>r.line),['เดี๋ยวนะ…','พูดจริงเหรอ?!']);
    assert.ok(result.lines.filter(r=>r.index===2).every(r=>!r.line.endsWith('จะ')));
    result.expected.forEach((text,i) => {
      const rows = result.lines.filter(row=>row.index===i);
      console.log(rows.map(r=>r.line).join(' / '));
      assert.equal(rows.map(r=>r.line).join('').replace(/\s/g,''),text.replace(/\s/g,''));
      assert.ok(rows.every((row,j)=>row.inside && (!j || row.top>rows[j-1].bottom)),JSON.stringify(rows));
    });
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
