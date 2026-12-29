// Recursive gutter cuts on a small luminance thumbnail. Reject gaps through text.
export function panelCuts(data,w,h,boxes=[],rtl=false) {
  const panels=[];
  function split(x,y,r,b,path) {
    const region = {xmin:x/w*1000, ymin:y/h*1000, xmax:r/w*1000, ymax:b/h*1000,panelPath:path};
    const inside = boxes.filter(q=>q.xmax>region.xmin && q.xmin<region.xmax && q.ymax>region.ymin && q.ymin<region.ymax);
    for(const vertical of [false,true]) {
      if(path.length>=6) break;
      const [lo,hi,left,right,dim]=vertical?[x,r,y,b,w]:[y,b,x,r,h];
      const margin=Math.max(12,Math.ceil((hi-lo)*.16));
      let best=0, cut;
      const pixel=(i,j)=>data[vertical?j*w+i:i*w+j];
      // A full-height white gutter and a black webtoon gutter are both valid.
      // Exclude edge margins and require contrasting artwork on both sides.
      const edge=right-left;
      const stripes=[];
      for(let i=lo;i<hi;i++) {
        let white=0, black=0;
        for(let j=left;j<right;j++) {
          const v=pixel(i,j);
          if(v>=237) white++;
          else if(v<=18) black++;
        }
        const color=white>=edge*.98 ? 'white' : black>=edge*.98 ? 'black' : '';
        const last=stripes.at(-1);
        if(color && last?.color===color && last.end===i) last.end++;
        else if(color) stripes.push({color,start:i,end:i+1});
      }
      for(const {color,start,end} of stripes) {
        const mid=Math.floor((start+end)/2), gap=end-start;
        if(start===lo || end===hi || mid-lo<margin || hi-mid<margin || gap<=best ||
           gap<(color==='white'?2:3)) continue;
        const p=mid/dim*1000;
        if(inside.some(q=>vertical?q.xmin<p && q.xmax>p:q.ymin<p && q.ymax>p)) continue;
        const hasContent=(a,z)=>{
          let points=0;
          const threshold=Math.max(12,(z-a)*edge*.006);
          for(let k=a;k<z;k+=2) for(let j=left;j<right;j+=2) {
            if((color==='white'?pixel(k,j)<185:pixel(k,j)>65) && ++points>threshold) return true;
          }
          return false;
        };
        if (hasContent(lo,start) && hasContent(end,hi)) { best=gap; cut=mid; }
      }
      if(!best) continue;
      const parts=vertical?[[x,y,cut,b],[cut,y,r,b]]:[[x,y,r,cut],[x,cut,r,b]];
      for(const i of (vertical && rtl ? [1,0] : [0,1])) {
        split(...parts[i],path+(vertical?'LR':'TB')[i]);
      }
      return;
    }
    panels.push(region);
  }
  split(0,0,w,h,'');
  return panels;
}
export function detectPanels(img,boxes,rtl) {
  if(!img?.naturalWidth || typeof document==='undefined') return [];
  try {
    const c=document.createElement('canvas'), w=c.width=192, h=c.height=Math.min(768,Math.max(96,Math.round(192*img.naturalHeight/img.naturalWidth)));
    const ctx=c.getContext('2d');
    ctx.drawImage(img,0,0,w,h);
    const pixels=ctx.getImageData(0,0,w,h).data, gray=new Uint8Array(w*h);
    for(let i=0;i<gray.length;i++) gray[i]=(pixels[i*4]+pixels[i*4+1]+pixels[i*4+2])/3;
    const result=panelCuts(gray,w,h,boxes,rtl);
    for(const b of boxes) {
      if (result.length<2) { delete b.panel; continue; }
      b.panel=result.find(p=>b.xmin>=p.xmin && b.ymin>=p.ymin && b.xmax<=p.xmax && b.ymax<=p.ymax);
    }
    return result;
  } catch { return []; } // Tainted or synthetic image, use ordinary bubble order.
}
export function panelLines(panels, bubbles) {
  let count=0;
  const result=panels.map(p=>{
    const group=bubbles.filter(b=>b.xmin>=p.xmin && b.ymin>=p.ymin && b.xmax<=p.xmax && b.ymax<=p.ymax);
    count+=group.length;
    return {...p,original:group.map(b=>b.original).join('  '),thai:group.map(b=>b.thai).join('  ')};
  });
  // A moved or newly added bubble may straddle a saved boundary.
  return count===bubbles.length ? result : bubbles;
}
