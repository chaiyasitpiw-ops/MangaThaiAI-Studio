// Detect only near-white/black contiguous gutters. Never rescale the OCR coordinate space.
export function trimCanvas(canvas, enabled) {
  const card = canvas.closest('.reader-page-card');
  if (!card) return;
  canvas.style.margin = '';
  canvas.style.width = '';
  card.classList.remove('ease-cropped');
  if (!enabled || !canvas.width || !canvas.height) return;
  const thumb = document.createElement('canvas');
  thumb.width = Math.min(240, canvas.width);
  thumb.height = Math.min(640, canvas.height);
  try {
    const { width: w, height: h } = thumb;
    const ctx = thumb.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    function edge(start, along, inward, length, depth) {
      const white = px[start * 4] > 128;
      for (let d = 0; d < depth; d++) {
        for (let i = 0; i < length; i++) {
          const j = 4 * (start + along * i + inward * d);
          if (white ? Math.min(px[j], px[j + 1], px[j + 2]) < 245 : Math.max(px[j], px[j + 1], px[j + 2]) > 10)
            return Math.max(0, d - 2);
        }
      }
      return 0;
    }
    const left = edge(0, w, 1, h, w * 0.19),
      right = edge(w - 1, w, -1, h, w * 0.19);
    const top = edge(0, 1, w, w, h * 0.15),
      bottom = edge((h - 1) * w, 1, -w, w, h * 0.15);
    if (!(left || right || top || bottom)) return;
    const scale = w / (w - left - right),
      ratio = (100 * scale * canvas.height) / (canvas.width * h);
    card.classList.add('ease-cropped');
    canvas.style.width = 100 * scale + '%';
    canvas.style.margin = [-top * ratio + '%', 0, -bottom * ratio + '%', (-100 * scale * left) / w + '%'].join(
      ' '
    );
  } finally {
    thumb.width = 0;
    thumb.height = 0;
  }
}

// Within a detector's text box, restore only isolated ink components. Ink connected
// to the edge, or spanning most of the box, is more likely to be a panel outline.
export function restoreInk(ctx, x, y, width, height) {
  const w = Math.floor(width),
    h = Math.floor(height);
  if (
    w < 14 ||
    h < 14 ||
    w * h > 220000 ||
    x < 0 ||
    y < 0 ||
    x + w > ctx.canvas.width ||
    y + h > ctx.canvas.height
  )
    return false;
  const pixels = ctx.getImageData(x, y, w, h),
    p = pixels.data;
  const size = w * h,
    luma = new Uint8Array(size),
    bins = new Uint32Array(256);
  for (let i = 0; i < size; i++) bins[(luma[i] = (p[i * 4] * 3 + p[i * 4 + 1] * 6 + p[i * 4 + 2]) / 10)]++;
  let mid = 0,
    n = 0;
  while (mid < 255 && (n += bins[mid]) < size / 2) mid++;
  if (mid >= 85 && mid <= 170) return false;
  const ink = new Uint8Array(size),
    mask = new Uint8Array(size),
    stack = new Int32Array(size);
  for (let i = 0; i < size; i++) if (mid > 170 ? luma[i] < mid - 55 : luma[i] > mid + 55) ink[i] = 1;
  let count = 0;
  for (let i = 0; i < size; i++) {
    if (ink[i] !== 1) continue;
    let a = w,
      b = 0,
      c = h,
      d = 0,
      end = 1;
    stack[0] = i;
    ink[i] = 2;
    for (let k = 0; k < end; k++) {
      const j = stack[k],
        col = j % w,
        row = Math.floor(j / w);
      a = Math.min(a, col);
      b = Math.max(b, col);
      c = Math.min(c, row);
      d = Math.max(d, row);
      if (row > 0 && ink[j - w] === 1) { ink[j - w] = 2; stack[end++] = j - w; }
      if (row < h - 1 && ink[j + w] === 1) { ink[j + w] = 2; stack[end++] = j + w; }
      if (col > 0 && ink[j - 1] === 1) { ink[j - 1] = 2; stack[end++] = j - 1; }
      if (col < w - 1 && ink[j + 1] === 1) { ink[j + 1] = 2; stack[end++] = j + 1; }
    }
    if (
      a < 2 ||
      b >= w - 2 ||
      c < 2 ||
      d >= h - 2 ||
      b - a > w * 0.62 ||
      d - c > h * 0.76 ||
      end > size * 0.16
    )
      continue;
    for (let k = 0; k < end; k++) {
      const j = stack[k],
        col = j % w,
        row = Math.floor(j / w);
      if (!mask[j]) { mask[j] = 1; count++; }
      if (col > 0 && !mask[j - 1]) { mask[j - 1] = 1; count++; }
      if (col < w - 1 && !mask[j + 1]) { mask[j + 1] = 1; count++; }
      if (row > 0 && !mask[j - w]) { mask[j - w] = 1; count++; }
      if (row < h - 1 && !mask[j + w]) { mask[j + w] = 1; count++; }
    }
  }
  if (count < 6 || count > size * 0.55) return false;
  // Blend the nearest clean samples on both axes, preferring the shorter span.
  for (let i = 0; i < size; i++) {
    if (!mask[i]) continue;
    const col = i % w;
    let best = Infinity,
      from,
      to,
      ratio;
    for (const stride of [1, w]) {
      let a = 1,
        b = 1;
      if (stride === 1) {
        while (col - a >= 0 && mask[i - a]) a++;
        while (col + b < w && mask[i + b]) b++;
        if (col - a < 0 || col + b >= w) continue;
      } else {
        while (i - stride * a >= 0 && mask[i - stride * a]) a++;
        while (i + stride * b < size && mask[i + stride * b]) b++;
        if (i - stride * a < 0 || i + stride * b >= size) continue;
      }
      if (a + b >= best || ink[i - stride * a] || ink[i + stride * b]) continue;
      best = a + b;
      from = i - stride * a;
      to = i + stride * b;
      ratio = a / best;
    }
    if (from === undefined) continue;
    for (let k = 0; k < 3; k++) p[i * 4 + k] = p[from * 4 + k] * (1 - ratio) + p[to * 4 + k] * ratio;
  }
  ctx.putImageData(pixels, Math.floor(x), Math.floor(y));
  return true;
}

// Process short strips to keep scratch memory bounded on long vertical pages.
// Smooth isolated low-contrast noise and sharpen moderate edges without bright halos.
export function enhanceArt(ctx) {
  const {width:w,height:h}=ctx.canvas;
  if (w<3 || h<3) return;
  for (let y=1;y<h-1;y+=128) {
    const rows=Math.min(128,h-y-1);
    const tile=ctx.getImageData(0,y-1,w,rows+2);
    const out=tile.data, src=out.slice(), stride=w*4;
    for (let row=1;row<=rows;row++) {
      const end=(row+1)*stride-4;
      for (let i=row*stride+4;i<end;i+=4) {
        for(let j=i;j<i+3;j++) {
          const avg=(src[j-stride]+src[j+stride]+src[j-4]+src[j+4])/4;
          const delta=src[j]-avg;
          out[j]=src[j]+(Math.abs(delta)<7?-delta*.55:Math.max(-12,Math.min(12,delta*.48)));
        }
      }
    }
    ctx.putImageData(tile,0,y-1,0,1,w,rows);
  }
}
export function moodFont(b, fallback) {
  if (b.fontFamily) return b.fontFamily;
  if (b.role==='sfx') return 'chakrapetch';
  if (/โกรธ|ตะโกน|ตกใจ|angry|shout/i.test(b.mood) || /[!！]{2}/.test(b.thai)) return 'kanit';
  if (b.role==='thought' || /เศร้า|กระซิบ|เขิน|sad|whisper/i.test(b.mood)) return 'sriracha';
  return fallback;
}
