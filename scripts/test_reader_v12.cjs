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
    // Simulate a cropped Korean last syllable below two recognised lines.
    const tails=await page.evaluate(async()=>{
      const {eraseBubbleLinesSafely,drawBubbleOnCanvas}=await import('./js/canvas-renderer.js');
      const canvas=document.createElement('canvas');
      canvas.width=600; canvas.height=400;
      const g=canvas.getContext('2d',{willReadFrequently:true});
      const box={id:'px_1',original:'아니요... 혹시 거칠게 할까 봐요...',shape:'ellipse',
        xmin:210,xmax:790,ymin:200,ymax:720,eraseLines:[
          {xmin:340,xmax:660,ymin:305,ymax:380},{xmin:305,xmax:695,ymin:407.5,ymax:482.5}
        ]};
      const pixel=(x,y)=>g.getImageData(x,y,1,1).data[0];
      function paint(bg,fg,options={},join=false) {
        g.fillStyle=bg; g.fillRect(0,0,600,400);
        g.fillStyle=fg;
        g.fillRect(221,125,16,23);
        g.fillRect(190,167,12,22);
        g.fillRect(269,223,3,10); g.fillRect(269,230,19,3);
        g.fillRect(314,join?202:204,3,join?110:30);
        g.fillRect(385,212,3,39);
        g.fillStyle='#d83924'; g.fillRect(294,216,5,9);
        eraseBubbleLinesSafely(g,{...box,...options},600,400);
        return [pixel(224,135),pixel(270,225),pixel(315,217),pixel(386,219),pixel(295,218)];
      }
      const light=paint('#fff','#111'),dark=paint('#111','#fff');
      const other=paint('#fff','#111',{original:'Hello!'});
      const border=paint('#fff','#111',{},true);
      const fx=paint('#fff','#111',{role:'sfx'});
      g.fillStyle='#fff'; g.fillRect(0,0,600,400);
      const lines=[];
      const draw=g.fillText.bind(g);
      g.fillText=(line,x,y)=>{
        const m=g.measureText(line);
        lines.push({line,left:x-m.actualBoundingBoxLeft,right:x+m.actualBoundingBoxRight,
          top:y-m.actualBoundingBoxAscent,bottom:y+m.actualBoundingBoxDescent});
        draw(line,x,y);
      };
      const thai='เปล่าค่ะ… แค่กลัวว่าจะโดนทำแรง ๆ น่ะค่ะ…';
      drawBubbleOnCanvas(g,{...box,thai},600,400);
      return {light,dark,other,border,fx,lines,thai};
    });
    assert.deepEqual(tails.light,[255,255,255,17,216]);
    assert.deepEqual(tails.dark,[17,17,17,255,216]);
    for (const key of ['other','border','fx']) assert.deepEqual(tails[key],[255,17,17,17,216],key);
    assert.equal(tails.lines.map(l=>l.line).join('').replace(/\s/g,''),tails.thai.replace(/\s/g,''));
    for(const [index,line] of tails.lines.entries()){
      if(index) assert.ok(!/^(?:ๆ|ค่ะ|น่ะ|คะ|…)/.test(line.line) && tails.lines[index-1].bottom<line.top, JSON.stringify(tails.lines));
      for(const x of [line.left,line.right]) for(const y of [line.top,line.bottom])
        assert.ok(((x-300)/174)**2+((y-184)/104)**2<=1,JSON.stringify(line));
    }
    console.log('PASS detached Hangul strokes, neighbouring artwork, Thai line breaks and ellipse containment');
    const ink=await page.evaluate(async()=>{
      const {drawBubbleOnCanvas,tileBubble}=await import('./js/canvas-renderer.js');
      const c=document.createElement('canvas');
      c.width=500;c.height=500;
      const g=c.getContext('2d',{willReadFrequently:true});
      const line={xmin:300,xmax:500,ymin:308,ymax:312};
      const box=tileBubble({id:'px_8',shape:'ellipse',xmin:240,xmax:580,ymin:304,ymax:316,
        eraseLines:[line],original:'A'},10000,2800,500);
      function check(bg,fg,options={}) {
        g.fillStyle=bg;g.fillRect(0,0,500,500);
        g.fillStyle=fg;
        g.fillRect(145,292,13,16); // extends five pixels beyond the OCR line
        g.fillRect(226,287,8,25);
        g.fillRect(251,260,2,90); // neighbouring balloon outline
        g.fillStyle='#e03030';g.fillRect(202,287,10,25);
        drawBubbleOnCanvas(g,{...box,...options},500,500);
        const pixel=(x,y)=>g.getImageData(x,y,1,1).data[0];
        return [pixel(145,300),pixel(155,300),pixel(230,305),pixel(251,300),pixel(206,300)];
      }
      const light=check('#f7f7f7','#111111'),dark=check('#080808','#fafafa');
      const overlay=check('#ffffff','#111111',{shape:'transparent',manualShape:true});
      const touched=check('#ffffff','#111111',{shape:'transparent',manualShape:true,
        cleanupRects:[{xmin:280,xmax:330,ymin:566,ymax:636}]});
      g.fillStyle='#fff';g.fillRect(0,0,500,500);
      drawBubbleOnCanvas(g,{...box,thai:'ผู้ที่รู้\nอยู่ที่นี่'},500,500,'kanit');
      const pixels=g.getImageData(0,0,500,500).data;
      let l=500,r=0,t=500,b=0;
      for(let i=0;i<pixels.length;i+=4) if(pixels[i]<100) {
        const x=i/4%500,y=Math.floor(i/2000);
        l=Math.min(x,l);r=Math.max(x,r);t=Math.min(y,t);b=Math.max(y,b);
      }
      return {light,dark,overlay,touched,l,r,t,b};
    });
    assert.deepEqual(ink.light,[247,247,247,17,224]);
    assert.deepEqual(ink.dark,[8,8,8,250,224]);
    assert.deepEqual(ink.overlay,[17,17,17,17,224]);
    assert.deepEqual(ink.touched,[255,255,17,17,224]);
    assert.ok(ink.l<ink.r && ink.t<ink.b && Math.abs((ink.l+ink.r)/2-205)<4 &&
      Math.abs((ink.t+ink.b)/2-300)<4,JSON.stringify(ink));
    console.log('PASS sampled light/dark ink removal, preserved contours and colours, local touch-up, Thai centring');
    const spanish=await page.evaluate(async()=>{
      const {drawBubbleOnCanvas,layoutBubbles}=await import('./js/canvas-renderer.js');
      const c=document.createElement('canvas');
      c.width=c.height=500;
      const g=c.getContext('2d',{willReadFrequently:true});
      const line={xmin:300,xmax:700,ymin:400,ymax:460};
      const crop={id:'review_1',xmin:200,xmax:800,ymin:320,ymax:550,shape:'transparent',
        original:'¿Desde ayer?',thai:'ตั้งแต่เมื่อวานเหรอ',eraseLines:[line]};
      const drawn=[];
      const sample=x=>[...g.getImageData(x,212,1,1).data].slice(0,3);
      g.fillText=text=>drawn.push(text);
      g.strokeText=()=>{};
      function paint(bg,fg,extra={}) {
        g.fillStyle=bg; g.fillRect(0,0,500,500);
        g.fillStyle=fg;
        g.fillRect(136,204,23,19); // left overhang exceeds the old 7px inspection area
        g.fillRect(351,140,2,145); // balloon outline inside the padded OCR mask
        if (bg==='#fff') {
          // Bold stems occupy more than 20% of the background sampling ring.
          for (const x of [195,215,235,282,307]) g.fillRect(x,194,12,42);
        }
        g.fillStyle='#fafafa'; g.fillRect(182,204,7,19);
        g.fillStyle='#e03030'; g.fillRect(260,200,12,27);
        const boxes=layoutBubbles([{...crop,...extra},{...crop,...extra,id:'sb_2',original:'ayer',thai:'เมื่อวาน'}]);
        for (const b of boxes) drawBubbleOnCanvas(g,b,500,500);
        return [sample(139),sample(185),sample(351),sample(265),sample(199)];
      }
      const white=paint('#fff','#111');
      const navy=paint('#142941','#fff');
      const manual=paint('#fff','#111',{manualShape:true});
      return {white,navy,manual,drawn,thai:crop.thai};
    });
    assert.deepEqual(spanish.white,[[255,255,255],[255,255,255],[17,17,17],[224,48,48],[255,255,255]]);
    assert.deepEqual(spanish.navy,[[20,41,65],[20,41,65],[255,255,255],[224,48,48],[20,41,65]]);
    assert.deepEqual(spanish.manual[0],[17,17,17]);
    assert.equal(spanish.drawn.join(''),spanish.thai.repeat(3)+'เมื่อวาน');
    console.log('PASS clipped Latin ink, pale edges, dark captions, single Thai layout and manual transparency');
    const missingRow=await page.evaluate(async()=>{
      const {eraseBubbleLinesSafely}=await import('./js/canvas-renderer.js');
      const c=document.createElement('canvas');
      c.width=c.height=500;
      const g=c.getContext('2d',{willReadFrequently:true});
      const bubble={original:'¡Llegaste … jajaja!',shape:'ellipse',xmin:120,xmax:880,ymin:230,ymax:710,
        eraseLines:[{xmin:275,xmax:725,ymin:360,ymax:410},{xmin:370,xmax:630,ymin:490,ymax:540}]};
      function paint(text,options={}) {
        g.fillStyle='white';g.fillRect(0,0,500,500);
        g.fillStyle='black';g.font='italic bold 26px sans-serif';g.textAlign='center';
        g.fillText('¡LLEGASTE',250,203);
        g.fillText(text,250,234);
        g.fillText('JAJAJA',250,267);
        g.fillRect(142,170,2,123);
        g.fillStyle='#f04a37';g.fillRect(151,220,6,8);
        eraseBubbleLinesSafely(g,{...bubble,...options},500,500);
        const pixels=g.getImageData(160,211,180,30).data;
        return {ink:pixels.some((v,i)=>i%4===0 && v<100),
          border:g.getImageData(142,215,1,1).data[0],art:g.getImageData(153,222,1,1).data[0]};
      }
      return [paint('RAPIDÍSIMO...!'),paint('★'),paint('RAPIDÍSIMO...!',{role:'sfx'})];
    });
    assert.deepEqual(missingRow.map(x=>x.ink),[false,true,true]);
    for(const sample of missingRow) { assert.equal(sample.border,0); assert.equal(sample.art,240); }
    console.log('PASS skipped middle Spanish row, preserved border, single symbol, colour and effects');
    const compressed=await page.evaluate(async()=>{
      const {drawBubbleOnCanvas}=await import('./js/canvas-renderer.js');
      const c=document.createElement('canvas');
      c.width=c.height=600;
      const g=c.getContext('2d',{willReadFrequently:true});
      const words=['¿POR QUÉ','ESTABAN','EXCITADOS?'];
      const result=[];
      for (const dark of [false,true]) {
        const gradient=g.createLinearGradient(60,0,360,0);
        gradient.addColorStop(0,'#071321');gradient.addColorStop(1,'#37546a');
        g.fillStyle=dark?gradient:'white';g.fillRect(0,0,600,600);
        g.fillStyle=dark?'white':'black';g.font='italic 900 32px sans-serif';g.textAlign='center';
        g.fillRect(61,140,3,200);
        const eraseLines=words.map((word,i)=>{
          const y=220+32*i,w=g.measureText(word).width;
          g.fillText(word,210,y);
          return {xmin:(210-w/2)/.6,xmax:(210+w/2)/.6,ymin:(y-25)/.6,ymax:(y+1)/.6};
        });
        const img=new Image();
        img.src=c.toDataURL('image/jpeg',.65);
        await img.decode();
        g.drawImage(img,0,0);
        const count=()=>g.getImageData(70,186,280,112).data.filter((v,i)=>i%4===0 && (dark?v>180:v<150)).length;
        const before=count();
        const bubble={original:words.join(' '),shape:dark?'transparent':'ellipse',eraseLines,
          xmin:90,xmax:610,ymin:240,ymax:570};
        drawBubbleOnCanvas(g,bubble,600,600);
        result.push({before,after:count(),border:g.getImageData(62,235,1,1).data[0]});
      }
      return result;
    });
    for (const sample of compressed) {
      assert.ok(sample.before>1000 && sample.after<sample.before*.01,JSON.stringify(sample));
    }
    assert.ok(compressed[0].border<40 && compressed[1].border>215);
    console.log('PASS compressed bold Spanish rows on white and dark gradient, preserved border');
    const dashedSpanish=await page.evaluate(async()=>{
      const {drawBubbleOnCanvas}=await import('./js/canvas-renderer.js');
      const c=document.createElement('canvas');
      c.width=440;c.height=300;
      const g=c.getContext('2d',{willReadFrequently:true});
      g.fillStyle='#ffffff';g.fillRect(0,0,440,300);
      g.strokeStyle='#111111';g.lineWidth=1.5;g.setLineDash([4,3]);
      g.beginPath();g.ellipse(220,150,150,115,0,0,Math.PI*2);g.stroke();
      g.setLineDash([]);
      g.fillStyle='#000000';g.font='italic 900 24px sans-serif';g.textAlign='center';
      const rows=['¡SE ME OLVIDÓ','QUE MAMÁ','VENÍA HOY!!'];
      const ys=[120,152,184];
      const eraseLines=rows.map((txt,i)=>{
        const m=g.measureText(txt);
        const halfW=m.width/2;
        g.fillText(txt,220,ys[i]);
        // Tight Row 3 clips top/sides of bold italic strokes just like DBNet on dashed bubbles
        const trim=i===2?3:0;
        return {
          xmin:(220-halfW+trim)/.44,
          xmax:(220+halfW-trim)/.44,
          ymin:(ys[i]-18+trim)/.30,
          ymax:(ys[i]+1-trim)/.30
        };
      });
      const img=new Image();
      img.src=c.toDataURL('image/jpeg',.65);
      await img.decode();
      g.drawImage(img,0,0);
      const countInk=(lo,hi)=>{
        const d=g.getImageData(100,90,240,115).data;
        let n=0;
        for(let i=0;i<d.length;i+=4){
          const l=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];
          if(l>=lo && l<hi) n++;
        }
        return n;
      };
      const beforeDark=countInk(0,120);
      drawBubbleOnCanvas(g,{
        id:'es_dashed',original:rows.join(' '),thai:'',shape:'seamless',
        xmin:220,xmax:780,ymin:300,ymax:720,eraseLines
      },440,300);
      const afterDark=countInk(0,120);
      const afterGhost=countInk(120,235);
      // Sample top dashed oval stroke near (220, 35)
      let dashedPx=0;
      for(let x=200;x<=240;x++) if(g.getImageData(x,35,1,1).data[0]<150) dashedPx++;
      return {beforeDark,afterDark,afterGhost,dashedPx};
    });
    assert.ok(dashedSpanish.beforeDark>1200,JSON.stringify(dashedSpanish));
    assert.equal(dashedSpanish.afterDark,0,JSON.stringify(dashedSpanish));
    assert.ok(dashedSpanish.afterGhost<=20,JSON.stringify(dashedSpanish));
    assert.ok(dashedSpanish.dashedPx>=5,JSON.stringify(dashedSpanish));
    console.log('PASS dashed-outline bold italic Spanish bubble erased cleanly with intact dashed border');
    const wmSafety=await page.evaluate(async()=>{
      const {eraseWatermarksOnCanvas}=await import('./js/canvas-renderer.js');
      const c=document.createElement('canvas');
      c.width=400;c.height=500;
      const g=c.getContext('2d',{willReadFrequently:true});
      // Colorful skin panel + black panel border near bottom edge
      g.fillStyle='#f4c2b2';g.fillRect(0,400,400,90);
      g.fillStyle='#111111';g.fillRect(0,455,400,4);
      g.fillStyle='#ffffff';g.fillRect(0,459,400,41);
      g.fillStyle='#e06040';g.fillRect(150,430,80,22);
      eraseWatermarksOnCanvas(g,[{xmin:350,ymin:860,xmax:620,ymax:925}],400,500,{cleanTopMargin:false,cleanBottomMargin:false});
      const skin=Array.from(g.getImageData(120,440,1,1).data).slice(0,3);
      const border=g.getImageData(260,457,1,1).data[0];
      return {skin,border};
    });
    assert.ok(wmSafety.skin[0]>220 && wmSafety.skin[0]-wmSafety.skin[2]>=35,JSON.stringify(wmSafety));
    assert.ok(wmSafety.border<=30,JSON.stringify(wmSafety));
    console.log('PASS near-edge watermark cleaner preserves saturated skin artwork and black panel borders');
    const split=await page.evaluate(async()=>{
      const {layoutBubbles,joinDialogueRows,drawBubbleOnCanvas,loadPageFonts}=await import('./js/canvas-renderer.js');
      const c=document.createElement('canvas');
      c.width=680;c.height=640;
      const g=c.getContext('2d',{willReadFrequently:true});
      const rect=(x,y,w,h)=>({xmin:x/.68,xmax:(x+w)/.68,ymin:y/.64,ymax:(y+h)/.64});
      const rows=[
        {...rect(186,90,308,148),shape:'rounded',kind:'narration',manual:false,previousThai:'เก่า',original:'¡OLVIDÉ QUE MI MAMÁ',thai:'ฉันลืมไปว่าแม่',
          eraseLines:[rect(266,139,148,29),rect(214,183,252,31)]},
        {...rect(206,238,268,46),shape:'seamless',original:'VENÍA HOY!',thai:'จะมาวันนี้!',
          eraseLines:[rect(242,233,196,26)]}
      ];
      await loadPageFonts(rows,'mali');
      g.fillStyle='white';g.fillRect(0,0,680,640);
      g.setLineDash([7,4]);g.lineWidth=2;
      g.beginPath();g.ellipse(340,196,215,176,0,0,Math.PI*2);g.stroke();
      g.fillStyle='#111';g.textAlign='center';g.font='italic 900 36px sans-serif';
      for (const [i,s] of ['¡OLVIDÉ','QUE MI MAMÁ','VENÍA HOY!'].entries()) g.fillText(s,340,169+i*44,244);
      // Italic overhang beyond the last row, still inside the verified
      // white margin of the wider middle row.
      g.fillRect(453,237,4,15);
      const saved=JSON.stringify(rows);
      const original=g.getImageData(0,0,680,640);
      const separate=[];
      for(const flag of [{manual:true},{manualShape:true},{fontSize:33},{role:'sfx'},{hidden:true},
        {role:'narration'},{speaker:'เอ'},{listener:'บี'},{previousThai:'แก้เอง'}]) {
        separate.push(layoutBubbles([rows[0],{...rows[1],...flag}],undefined,c).length);
      }
      for (const color of ['#222','#dc312f']) {
        g.fillStyle=color;g.fillRect(210,219,260,2);
        separate.push(layoutBubbles(rows,undefined,c).length);
        g.putImageData(original,0,0);
      }
      g.fillStyle='#222';
      for(let i=230;i<450;i+=10)g.fillRect(i,220,6,2);
      separate.push(layoutBubbles(rows,undefined,c).length);
      g.putImageData(original,0,0);
      const input=joinDialogueRows(rows.map(b=>({...b,thai:''})),c);
      const merged=layoutBubbles([...rows].reverse(),undefined,c);
      const drawn=[];
      g.fillText=line=>drawn.push([line,g.font]);
      g.strokeText=()=>{};
      for(const b of merged)drawBubbleOnCanvas(g,b,680,640);
      const scan=g.getImageData(195,120,290,155).data;
      const firstInk=scan.findIndex((v,i)=>i%4===0 && v<240)/4;
      const remnant=firstInk>=0 && [195+firstInk%290,120+Math.floor(firstInk/290)];
      const outline=g.getImageData(115,120,32,155).data.some((v,i)=>i%4===0 && v<100);
      return {separate,remnant,outline,source:input.map(b=>b.original),intact:saved===JSON.stringify(rows),
        count:merged.length,thai:drawn.map(d=>d[0]).join(''),fontCount:new Set(drawn.map(d=>d[1])).size};
    });
    assert.deepEqual(split,{separate:Array(12).fill(2),remnant:false,outline:true,
      source:['¡OLVIDÉ QUE MI MAMÁ VENÍA HOY!'],intact:true,count:1,thai:'ฉันลืมไปว่าแม่จะมาวันนี้!',fontCount:1});
    console.log('PASS split Spanish sentence, saved Thai, uniform font, clean paper, preserved outlines and edits');
    const originalImage=await page.evaluate(async()=>{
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
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await imageBlob.arrayBuffer())));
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
    const reopened=await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      const [saved]=await db.getPagesByChapter('now');
      const bytes=await saved.imageBlob.arrayBuffer();
      return {thai:saved.bubbles[0].thai,peek:saved.bubbles[0].peekOnly,
        image:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))};
    });
    assert.deepEqual(reopened,{thai:'ขอบใจนะ',peek:true,image:originalImage});
    console.log('PASS original image bytes and edited Thai survive two saves and a reload');
    await page.waitForFunction(()=>document.getElementById('readerStage').scrollTop>750);
    assert.deepEqual(await page.evaluate(()=>['seriesQuality','artMode','seriesOled'].map(id=>{const e=document.getElementById(id);return e.type==='checkbox'?e.checked:e.value;})),['quality','labels',true]);
    // Reopen an existing long strip with an old overlapping region and edit it.
    await page.evaluate(async()=>{
      const db=await import('./js/db.js');
      const c=document.createElement('canvas'); c.width=400;c.height=10000;
      const g=c.getContext('2d');
      g.fillStyle='#f7f7f7';g.fillRect(0,0,400,10000);
      g.fillStyle='#111';g.fillRect(97,2982,10,26);
      // Tile 1 white gutter with black panel border above and stacked watermark + pink pill below
      g.fillStyle='#ffffff';g.fillRect(0,3150,400,160);
      g.fillStyle='#111111';g.fillRect(0,3168,400,4);
      g.fillStyle='#333333';g.fillRect(160,3200,80,18);
      g.fillStyle='#e585a5';g.fillRect(156,3220,88,12);
      const imageBlob=await new Promise(resolve=>c.toBlob(resolve));
      const box={xmin:180,xmax:620,ymin:294,ymax:306,original:'Hello',shape:'ellipse',
        eraseLines:[{xmin:250,xmax:500,ymin:298,ymax:301}]};
      await db.saveChapter({id:'tall',seriesId:'reader12',title:'ตอนที่ 11',pageCount:1,translatedCount:1});
      await db.savePage({id:'strip',chapterId:'tall',index:0,width:400,height:10000,imageBlob,translated:true,ocrVersion:3,
        watermarks:[{xmin:395,ymin:319.8,xmax:605,ymax:321.9,text:'TOON'}],
        bubbles:[{...box,id:'px_5',thai:'ดี'}, {...box,id:'manual_2',thai:'เก่า'}]});
      await db.saveSeries({...await db.getSeries('reader12'),lastChapterId:'tall',lastReadAt:Date.now()});
    });
    await page.reload();
    await page.click('#btnHeroResume');
    await waitForPaint();
    const inspectTile=()=>page.evaluate(()=>{
      const tile=document.querySelector('.reader-canvas-tile');
      const top=Math.round(10000*Number(tile.dataset.tileTop));
      const ctx=tile.getContext('2d');
      return {
        bubble:ctx.getImageData(99,2995-top,1,1).data[0],
        wm:Array.from(ctx.getImageData(200,3209-top,1,1).data).slice(0,3),
        pill:Array.from(ctx.getImageData(200,3226-top,1,1).data).slice(0,3),
        border:ctx.getImageData(200,3170-top,1,1).data[0]
      };
    });
    const tileBefore=await inspectTile();
    assert.equal(tileBefore.bubble,247);
    assert.ok(tileBefore.wm.every(v=>v>=245),`Watermark in tile 1 must erase to white, got ${JSON.stringify(tileBefore.wm)}`);
    assert.ok(tileBefore.pill.every(v=>v>=245),`Stacked pink pill in tile 1 must erase to white, got ${JSON.stringify(tileBefore.pill)}`);
    assert.ok(tileBefore.border<=30,`Panel border above tile 1 watermark must stay intact, got ${tileBefore.border}`);
    console.log('PASS ultra-tall tile 1 watermark and stacked pink pill erase cleanly to white with intact border');
    await page.evaluate(()=>document.getElementById('btnReaderEditPage').click());
    await page.waitForSelector('#edOverlaps button');
    // Both settings are scoped to the active series and chapter.
    await page.evaluate(()=>{
      const field=(id,value)=>{
        const el=document.getElementById(id);
        el.value=value;
        el.dispatchEvent(new Event('change',{bubbles:true}));
      };
      field('edSpeaker','มายา');
      field('edListener','เอม');
      field('edAge','15');
      document.getElementById('edSaveSpeakerVoice').click();
    });
    await page.waitForFunction(()=>!document.getElementById('edSaveSpeakerVoice').disabled);
    await page.evaluate(()=>{
      document.getElementById('edRelation').value='พี่น้อง';
      document.getElementById('edSelf').value='หนู';
      document.getElementById('edAddress').value='พี่เอม';
      document.getElementById('edRememberVoice').click();
    });
    await page.waitForFunction(async()=>{
      const db=await import('./js/db.js');
      const series=await db.getSeries('reader12');
      const pairs=await db.getVoicePairs('reader12',await db.getChapter('tall'));
      return series.speakerVoices.some(p=>p.name==='มายา' && p.age===15) &&
        pairs.some(p=>p.speaker==='มายา' && p.listener==='เอม' && p.self==='หนู' && p.address==='พี่เอม' && p.relation==='พี่น้อง');
    });
    await page.waitForSelector('#edPair');
    assert.match(await page.locator('#edPair option').last().innerText(),/มายา → เอม.*หนู \/ พี่เอม/);
    await page.evaluate(()=>{
      const speaker=document.getElementById('edSpeaker');
      speaker.value='';
      speaker.dispatchEvent(new Event('change'));
    });
    await page.fill('#edBubbleText','คุณรอฉันก่อนนะ');
    await page.selectOption('#edPair',{index:1});
    await page.waitForFunction(()=>document.getElementById('edBubbleText').value==='พี่เอมรอหนูก่อนนะ');
    assert.equal(await page.inputValue('#edSpeaker'),'มายา');
    await page.fill('#edBubbleText','ดี');
    console.log('PASS saved pair selection applies both forms of address to the selected balloon');
    await page.locator('#edOverlaps button').last().click();
    await page.waitForFunction(()=>document.getElementById('edOverlaps').innerText.includes('แสดงกล่องซ้อน'));
    await page.click('#btnEdCleanInk');
    await page.locator('#editorStageBox').evaluate(stage=>{
      const r=stage.getBoundingClientRect();
      for(const [type,x,y] of [['pointerdown',.21,.295],['pointermove',.32,.303],['pointerup',.32,.303]]) {
        stage.dispatchEvent(new PointerEvent(type,{clientX:r.left+x*r.width,clientY:r.top+y*r.height,bubbles:true}));
      }
    });
    await page.click('#btnEditorSave');
    await page.waitForSelector('#editorOverlay.open',{state:'detached'});
    const saved=await page.evaluate(async()=>(await (await import('./js/db.js')).getPage('strip')).bubbles);
    assert.equal(saved[1].hidden,true);
    assert.equal(saved[0].cleanupRects.length,1);
    assert.equal(saved[0].thai,'ดี');
    assert.equal((await inspectTile()).bubble,247);
    console.log('PASS long webtoon second tile, overlap visibility and saved touch-up');
    assert.deepEqual(errors,[]);
    console.log('PASS v12 mobile reader settings, panel navigation, edits, art, cast and webtoon position');
  } finally { await ctx.close(); await browser?.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
