import assert from 'node:assert/strict';
import { maleizeThai } from '../web_app/js/slang.js';

assert.equal(maleizeThai('อาจารย์คะ', 'auto'), 'อาจารย์ครับ');
assert.equal(maleizeThai('ไม่เป็นไรค่ะ ดิฉันไหว', 'male'), 'ไม่เป็นไรครับ ผมไหว');
assert.equal(maleizeThai('คะแนนดี คณะนี้', 'male'), 'คะแนนดี คณะนี้');
assert.equal(maleizeThai('ค่ะ', 'female'), 'ค่ะ');
assert.equal(maleizeThai('ไปด้วยกันนะคะ', 'auto', '오빠 같이 가요'), 'ไปด้วยกันนะคะ');

const { cleanEdgeMarginWatermark } = await import('../web_app/js/canvas-renderer.js');
function mockCtx(w, h, fill) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data.set(fill(i % w, Math.floor(i / w)), i * 4); }
  return {
    data,
    getImageData(x, y, cw, ch) {
      const out = new Uint8ClampedArray(cw * ch * 4);
      for (let j = 0; j < ch; j++) out.set(data.subarray(((y + j) * w + x) * 4, ((y + j) * w + x + cw) * 4), j * cw * 4);
      return { data: out, width: cw, height: ch };
    },
    putImageData(img, x, y) {
      for (let j = 0; j < img.height; j++) data.set(img.data.subarray(j * img.width * 4, (j + 1) * img.width * 4), ((y + j) * w + x) * 4);
    }
  };
}
// White page, faint speckle watermark at the bottom: should be cleaned.
const W = 400, H = 1000;
const dots = (x, y) => (y > 950 && (x * 7 + y * 3) % 11 === 0 ? [225, 225, 225, 255] : [255, 255, 255, 255]);
const c1 = mockCtx(W, H, dots);
assert.ok(cleanEdgeMarginWatermark(c1, W, H) > 0);
assert.equal(c1.data[((970 * W) + 21) * 4], 255);
// Dark artwork at the bottom: must not be touched.
const art = (x, y) => (y > 950 && x < 200 ? [20, 20, 20, 255] : [255, 255, 255, 255]);
const c2 = mockCtx(W, H, art);
assert.equal(cleanEdgeMarginWatermark(c2, W, H), 0);
console.log('PASS: gender post-processing & edge watermark cleaner');
