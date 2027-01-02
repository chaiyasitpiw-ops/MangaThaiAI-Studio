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
assert.equal(verticalGlyphCount(30,180,'jp'),6);
assert.equal(verticalGlyphCount(25,200,'en'),0);
assert.equal(verticalGlyphCount(200,40,'cn'),0);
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
const {translateWithReview} = await import('../web_app/js/chapter-queue.js');
const originalFetch = globalThis.fetch;
const savedNavigator = Object.getOwnPropertyDescriptor(globalThis,'navigator');
Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
try {
  const calls = [];
  globalThis.fetch = async (url,init)=>{
    const request = JSON.parse(init.body);
    calls.push([url,request.webPageText]);
    return Response.json({model:'gtx-web',translations:request.items.map(()=> 'ขอบคุณค่ะ')});
  };
  const common = {...series,decodedImage:{naturalWidth:640,naturalHeight:900},tone:'adult_18',
    workerUrl:'https://mock.invalid',resume:{ready:[],missing:fixture.map(b=>({...b,thai:''}))}};
  for (const translationMode of ['quality','fast','balanced']) {
    const result = await translateWithReview({src:null,common,settings:{translationMode},isCurrent:()=>true});
    assert.equal(result.bubbles.length,2);
    assert.equal(result.bubbles[0].aiSuggestion,undefined);
  }
  assert.deepEqual(calls,Array(3).fill(['https://mock.invalid/translate',true]));
} finally {
  globalThis.fetch = originalFetch;
  if (savedNavigator) Object.defineProperty(globalThis,"navigator",savedNavigator); else delete globalThis.navigator;
}
console.log('PASS speaker consistency, safe Thai alternatives, fitting and free-only translation modes');

// v12.5.16: female & male maleizeThai, object/possessive pronouns, hair/title guards, inline harmonizer, mixed-pronoun warning.
{
  const { harmonizeInlineSelfPronouns } = await import('../web_app/js/slang.js');
  assert.equal(maleizeThai('ผมจะไปครับ', 'female'), 'ฉันจะไปค่ะ');
  assert.equal(maleizeThai('พร้อมไหมครับ?', 'female'), 'พร้อมไหมคะ?');
  assert.equal(maleizeThai('บอกผมด้วยครับ', 'female'), 'บอกฉันด้วยค่ะ');
  assert.equal(maleizeThai('ผมสวยครับ', 'female'), 'ผมสวยค่ะ');
  assert.equal(maleizeThai('สีของผมสวยครับ', 'female'), 'สีของผมสวยค่ะ');
  assert.equal(maleizeThai('ฉันสบายดี กรุณาไว้วางใจฉัน', 'male'), 'ผมสบายดี กรุณาไว้วางใจผม');
  assert.equal(maleizeThai('เพื่อนของฉันกำลังรออยู่', 'male'), 'เพื่อนของผมกำลังรออยู่');
  assert.equal(maleizeThai('ผมสบายดี เชื่อฉันเถอะ', 'male'), 'ผมสบายดี เชื่อผมเถอะ');
  assert.equal(maleizeThai('เพื่อนฉันกำลังรออยู่', 'male'), 'เพื่อนผมกำลังรออยู่');
  assert.equal(maleizeThai('ผมของฉันยาวแล้ว', 'male'), 'ผมของฉันยาวแล้ว');
  assert.equal(maleizeThai('ขอบคุณครับ คุณแม่ของฉัน', 'male'), 'ขอบคุณครับ คุณแม่ของผม');
  assert.equal(harmonizeInlineSelfPronouns('ผมสบายดี กรุณาไว้วางใจฉัน'), 'ผมสบายดี กรุณาไว้วางใจผม');
  assert.equal(harmonizeInlineSelfPronouns('ผมสบายดี เชื่อฉันเถอะ'), 'ผมสบายดี เชื่อผมเถอะ');
  assert.equal(harmonizeInlineSelfPronouns('ฉันไม่เป็นไร ช่วยบอกผมด้วยค่ะ'), 'ฉันไม่เป็นไร ช่วยบอกฉันด้วยค่ะ');
  assert.equal(harmonizeInlineSelfPronouns('ผมของฉันยาวแล้ว'), 'ผมของฉันยาวแล้ว');
  assert.equal(harmonizeInlineSelfPronouns('“ผมกับฉัน”'), '“ผมกับฉัน”');
  const pairSeries = { speakerVoices: [{ name: 'เอ', voice: 'female' }, { name: 'บี', voice: 'male' }], voices: [{ speaker: 'เอ', listener: 'บี', self: 'หนู', address: 'พี่' }] };
  assert.equal(applySpeakerVoice(pairSeries, { speaker: 'เอ', listener: 'บี', thai: 'เพื่อนของฉันกำลังรอคุณอยู่' }), 'เพื่อนของหนูกำลังรอพี่อยู่');
  assert.equal(applySpeakerVoice(pairSeries, { speaker: 'เอ', listener: 'บี', thai: 'ขอบคุณคุณแม่ของคุณนะ' }), 'ขอบคุณคุณแม่ของพี่นะ');
  assert.ok(assessLine({ original: 'I am fine, trust me.', thai: 'ผมสบายดี ไว้ใจฉันนะ' }, {}).notes.includes('สรรพนามแทนตัวต่างกันในกล่องเดียว'));
  assert.ok(!assessLine({ original: 'My hair is long.', thai: 'ผมของฉันยาวแล้ว' }, {}).notes.includes('สรรพนามแทนตัวต่างกันในกล่องเดียว'));
  assert.ok(!assessLine({ original: 'He said “I”.', thai: '“ผมจะบอกฉันเอง”' }, {}).notes.includes('สรรพนามแทนตัวต่างกันในกล่องเดียว'));
}
console.log('PASS v12.5.16 pronoun safety, female/male voice, possessives, harmonizer, and mixed-pronoun warning');
