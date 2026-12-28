export function checkPages(pages, chapter) {
  const urls=new Set(), slots=new Set(), issues=[];
  for(const [i,page] of pages.entries()) {
    const url=page.imageUrl?.split('#')[0];
    if((url && urls.has(url)) || slots.has(page.index)) issues.push('หน้าซ้ำ '+(i+1));
    if(url) urls.add(url);
    slots.add(page.index);
  }
  const count=Math.min(100000,Math.max(chapter?.pageCount || 0,pages.length));
  for(let i=0;i<count && issues.length<8;i++) if(!slots.has(i)) issues.push('ขาดหน้า '+(i+1));
  return issues.slice(0,8).join(' · ');
}

export function readingStats(pages, index, ms, needsTranslation) {
  let ready=0;
  for(let i=index+1;i<pages.length && !needsTranslation(pages[i]);i++) ready++;
  const minutes=Math.max(1,Math.ceil((pages.length-index)*ms/60000));
  return 'พร้อมอ่านต่อ '+ready+' หน้า · เหลือราว '+minutes+' นาที';
}

export async function downloadBudget(limit) {
  try {
    const info=await navigator.storage?.estimate?.();
    if(info?.quota>0 && Number.isFinite(info.usage)) {
      const free=info.quota-info.usage;
      return Math.max(0,Math.min(limit,free-Math.max(16*1048576,free*.1)));
    }
  } catch { /* Use the existing transfer cap if estimates are unavailable. */ }
  return limit;
}

export function artAction(b,mode) {
  if(b.hidden || b.peekOnly) return 'skip';
  const role=b.role && b.role!=='auto' ? b.role : b.kind;
  if (mode==='labels' && /^(?:exit|entrance|no entry|closed|open|出口|入口|立入禁止|営業中|출구|입구|출입금지)$/iu.test(b.original?.trim())) return 'skip';
  if(mode==='speech' && ['sfx','sign','narration','thought'].includes(role)) return 'skip';
  if(role==='sign' && mode==='labels') return 'skip';
  if(role==='sfx' && mode==='labels') return 'label';
  if(role==='sfx' && mode==='keep') return 'skip';
  return 'draw';
}

// Only place an annotation on a low-detail strip, away from other lettering.
export function soundLabel(ctx,b,w,h,others,tileTop=0) {
  const size=Math.max(12,Math.round(w*.025));
  ctx.save();
  try {
    ctx.font='700 '+size+'px sans-serif';
    const text=b.thai?.trim();
    if(!text) return;
    const width=Math.ceil(ctx.measureText(text).width+size*.7), height=Math.ceil(size*1.6);
    if(width>w*.48) return;
    const x=Math.max(0,Math.min(w-width,Math.round((b.xmin+b.xmax)*w/2000-width/2)));
    for(const y of [Math.ceil(b.ymax*h/1000)+2,Math.floor(b.ymin*h/1000)-height-2]) {
      if(y<0 || y+height>h || others.some(q=>q!==b && x<q.xmax*w/1000 && x+width>q.xmin*w/1000 && y<q.ymax*h/1000 && y+height>q.ymin*h/1000)) continue;
      if(y<tileTop || y+height>tileTop+ctx.canvas.height) continue;
      const d=ctx.getImageData(x,y-tileTop,width,height).data;
      let min=255,max=0;
      for(let i=0;i<d.length;i+=16) { min=Math.min(min,d[i]);max=Math.max(max,d[i]); }
      if(max-min>48) continue;
      ctx.fillStyle='rgba(12,14,20,.84)';
      ctx.fillRect(x,y,width,height);
      ctx.fillStyle='#fff';
      ctx.textAlign='center';
      ctx.textBaseline='middle';
      ctx.fillText(text,x+width/2,y+height/2);
      break;
    }
  } finally { ctx.restore(); }
}
