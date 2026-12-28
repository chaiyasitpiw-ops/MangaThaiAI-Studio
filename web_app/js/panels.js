// Recursive gutter cuts on a small luminance thumbnail. Reject gaps through text.
export function panelCuts(data,w,h,boxes=[],rtl=false) {
  const panels=[];
  function split(x,y,r,b,depth) {
    const region = {xmin:x/w*1000, ymin:y/h*1000, xmax:r/w*1000, ymax:b/h*1000};
    const inside = boxes.filter(q=>q.xmax>region.xmin && q.xmin<region.xmax && q.ymax>region.ymin && q.ymin<region.ymax);
    for(const vertical of [false,true]) {
      if(depth>=5) break;
      const [lo,hi,left,right,dim]=vertical?[x,r,y,b,w]:[y,b,x,r,h];
      const margin=Math.max(12,Math.ceil((hi-lo)*.16));
      let start=null, best=0, cut;
      for(let i=lo+margin;i<hi-margin;i++) {
        let dark=0;
        for(let j=left;j<right;j++) if(data[vertical?j*w+i:i*w+j]<237) dark++;
        if(dark<=(right-left)*.012) { start ??= i; continue; }
        if(start==null) continue;
        const gap=i-start, mid=Math.floor((start+i)/2), p=mid/dim*1000;
        start=null;
        if(gap<2 || gap<=best || inside.some(q=>vertical?q.xmin<p && q.xmax>p:q.ymin<p && q.ymax>p)) continue;
        // Each side must have ink, not just a blank margin.
        const hasInk=(a,z)=>{
          let ink=0;
          for(let k=a;k<z;k+=2) for(let j=left;j<right;j+=2)
            if(data[vertical?j*w+k:k*w+j]<185 && ++ink>12) return true;
          return false;
        };
        if(hasInk(lo,mid)&&hasInk(mid,hi)) { best=gap; cut=mid; }
      }
      if(!best) continue;
      const parts=vertical?[[x,y,cut,b],[cut,y,r,b]]:[[x,y,r,cut],[x,cut,r,b]];
      if(vertical && rtl) parts.reverse();
      for(const rect of parts) split(...rect,depth+1);
      return;
    }
    panels.push(region);
  }
  split(0,0,w,h,0);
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
    if(result.length>1) for(const b of boxes) {
      b.panel=result.find(p=>b.xmin>=p.xmin && b.ymin>=p.ymin && b.xmax<=p.xmax && b.ymax<=p.ymax);
    }
    return result;
  } catch { return []; } // Tainted or synthetic image, use ordinary bubble order.
}
export function panelLines(panels, bubbles) {
  return panels.map(p=>{
    const group=bubbles.filter(b=>b.xmin>=p.xmin && b.ymin>=p.ymin && b.xmax<=p.xmax && b.ymax<=p.ymax);
    return {...p,original:group.map(b=>b.original).join('  '),thai:group.map(b=>b.thai).join('  ')};
  });
}
