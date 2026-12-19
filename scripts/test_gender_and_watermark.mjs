import assert from 'node:assert/strict';
import { applySpeakerVoice } from '../web_app/js/scene-language.js';
import { blockedResource } from '../web_app/js/browser-tabs.js';
import { maleizeThai, polishThaiDialogue } from '../web_app/js/slang.js';

assert.equal(maleizeThai('อาจารย์คะ', 'auto'), 'อาจารย์คะ');
assert.equal(maleizeThai('ไม่เป็นไรค่ะ ดิฉันไหว', 'male'), 'ไม่เป็นไรครับ ผมไหว');
assert.equal(maleizeThai('คะแนนดี คณะนี้', 'male'), 'คะแนนดี คณะนี้');
assert.equal(maleizeThai('ค่ะ', 'female'), 'ค่ะ');
assert.equal(maleizeThai('ไปด้วยกันนะคะ', 'auto', '오빠 같이 가요'), 'ไปด้วยกันนะคะ');

const series = {speakerVoices: [{name:'มิน',voice:'female'}, {name:'จิน',voice:'male'}]};
const spoken = (speaker, thai, role='speech') => applySpeakerVoice(series, {speaker,thai,role,listener:'จิน'});
assert.equal(spoken('จิน','ขอบคุณค่ะ'), 'ขอบคุณครับ');
assert.equal(spoken('มิน','ผมจะไปด้วยครับ'), 'ฉันจะไปด้วยค่ะ');
assert.equal(spoken('มิน','พร้อมไหมครับ?'), 'พร้อมไหมคะ?');
assert.equal(spoken('มิน','ผมสวยครับ'), 'ผมสวยค่ะ');
assert.equal(spoken('มิน','“ครับ”'), '“ครับ”');
assert.equal(spoken('', 'ขอบคุณค่ะ'), 'ขอบคุณค่ะ');
assert.equal(spoken('จิน', 'ขอบคุณค่ะ', 'narration'), 'ขอบคุณค่ะ');
assert.equal(polishThaiDialogue('คุณอยู่ไหนครับ', 'adult_18'), 'คุณอยู่ไหนครับ');
assert.equal(polishThaiDialogue('ได้โปรดอย่าไป', 'adult_18'), 'ได้โปรดอย่าไป');
const origin = 'https://reader.example/';
assert.equal(blockedResource('/ads/banner.jpg',origin),true);
assert.equal(blockedResource('https://cdn.doubleclick.net/foo.js',origin),true);
assert.equal(blockedResource('https://worker.example/image?url=https%3A%2F%2Fcdn.doubleclick.net%2Fa.png',origin),true);
assert.equal(blockedResource('https://doubleclick.net.example/chapter/1.jpg',origin),false);
assert.equal(blockedResource('/uploads/chapters/adsense-hero.jpg',origin),false);
assert.equal(blockedResource('/ads/banner.jpg',origin,'off'),false);
assert.equal(blockedResource('https://www.google-analytics.com/a.js',origin,'strict'),true);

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

assert.equal(spoken('จิน','ไปเล่นโยคะ'), 'ไปเล่นโยคะ');
assert.equal(spoken('มิน','ผมของฉันยาวแล้ว'), 'ผมของฉันยาวแล้ว');
assert.equal(spoken('มิน','ผมจะร่วงหมดแล้วครับ'), 'ผมจะร่วงหมดแล้วค่ะ');
assert.equal(spoken('มิน','ขอบคุณครับ แล้วเจอกันครับ'), 'ขอบคุณค่ะ แล้วเจอกันค่ะ');
assert.equal(spoken('มิน','ไปด้วยกันไหมครับ ขอบคุณครับ'), 'ไปด้วยกันไหมคะ ขอบคุณค่ะ');
assert.equal(polishThaiDialogue('ไปด้วยนะค่ะ', 'adult_18'), 'ไปด้วยนะคะ');
const {assessLine,chapterReport} = await import('../web_app/js/scene-language.js');
const {alternatives} = await import('../web_app/js/language-review.js');
const {verticalGlyphCount} = await import('../web_app/js/ocr-paddle.js');
const {fitThaiText} = await import('../web_app/js/canvas-renderer.js');
const {portraitParts} = await import('../web_app/js/translator-gemini.js');
const {translateWithReview, reviewRiskyLines} = await import('../web_app/js/chapter-queue.js');
assert.equal(verticalGlyphCount(30,180,'jp'),6);
assert.equal(verticalGlyphCount(25,200,'en'),0);
assert.equal(verticalGlyphCount(200,40,'cn'),0);
assert.equal(portraitParts(null).length,0);
assert.equal(portraitParts(Array(8).fill({name:'มิน',jpeg:'/9j/abc='})).length,12);
assert.ok(alternatives({thai:'ขอบคุณ ขอบคุณ'}).includes('ขอบคุณ'));
const ctxFit = {measureText(value) {return {width:Array.from(value).length * parseFloat(this.font.split(' ')[1]) * .65};}};
const fit = fitThaiText(ctxFit,'ขอบคุณที่มาช่วยฉันนะคะ','600','Mali',120,52,95,10,1.24);
assert.ok(fit.fits && fit.size < 95 && fit.lines.length * fit.lineHeight <= 52);
const fixture = [
  {xmin:20,ymin:20,xmax:150,ymax:110,original:'Thank you.',thai:'ขอบคุณค่ะ',speaker:'มิน',confidence:.95},
  {xmin:40,ymin:160,xmax:220,ymax:320,original:'Do not go.',thai:'ไปเถอะครับ',speaker:'มิน',confidence:.94}
];
assert.equal(assessLine(fixture[0],series).level,'สูง');
assert.ok(assessLine(fixture[1],series).notes.includes('คำปฏิเสธ'));
assert.equal(chapterReport([{bubbles:fixture,translated:true},{translated:false}],series).count,1);
const originals = {fetch:globalThis.fetch,document:globalThis.document};
try {
  const calls = [];
  let quota = false;
  globalThis.document = {createElement:()=>({getContext:()=>({drawImage(){}}),toDataURL:()=> 'data:image/jpeg;base64,/9j/demo'})};
  globalThis.fetch = async (url,init)=>{
    const request = JSON.parse(init.body);
    calls.push(request);
    const vision = request.contents[0].parts.some(p=>p.inline_data);
    if (!vision && quota) return Response.json({}, {status:429});
    const response = vision ? {bubbles:fixture} : {changes:[{index:0,thai:'เปลี่ยนไม่ได้'},{index:1,thai:'อย่าไปนะครับ'}]};
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(response)}]}}]});
  };
  const common = {...series,decodedImage:{naturalWidth:640,naturalHeight:900},tone:'adult_18'};
  const translate = translationMode => translateWithReview({src:'fixture',common,settings:{geminiApiKey:'fixture',translationMode},useGemini:true,isCurrent:()=>true});
  const checked = await translate('quality');
  assert.equal(calls.length,2);
  const correction = JSON.stringify(calls[1]);
  assert.ok(correction.includes('Do not go.') && !correction.includes('Thank you.') && !correction.includes('inline_data'));
  assert.equal(checked.bubbles[0].aiSuggestion,undefined);
  assert.equal(checked.bubbles[1].thai,'ไปเถอะค่ะ');
  assert.equal(checked.bubbles[1].aiSuggestion.thai,'อย่าไปนะคะ');
  await reviewRiskyLines(checked.bubbles,common,{},true);
  assert.equal(calls.length,2);
  quota=true;
  const limited = await translate('quality');
  assert.ok(limited.reviewUnavailable && limited.bubbles[1].thai === 'ไปเถอะค่ะ' && !limited.draft);
  const nextPage = await translate('quality');
  assert.ok(nextPage.reviewUnavailable && nextPage.bubbles.length === 2);
  assert.equal(calls.length,5);
  await translate('fast');
  await translate('balanced');
  assert.equal(calls.length,7);
} finally {
  globalThis.fetch = originals.fetch;
  if (originals.document) globalThis.document = originals.document;
  else delete globalThis.document;
}
console.log('PASS speaker consistency, safe Thai alternatives, fitting, review isolation and optional quota failure');
