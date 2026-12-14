import assert from 'node:assert/strict';
import { maleizeThai, polishThaiDialogue, LANG_PRESETS } from '../web_app/js/slang.js';
import { meaningChecks } from '../web_app/js/scene-language.js';
import { alternatives, languageGuide } from '../web_app/js/language-review.js';
import { dialogueContext, learnCorrections, matchingCorrection, storyMemory } from '../web_app/js/reader-tools.js';
import { inferLangFromUrl, cleanAndValidateOcrText } from '../web_app/js/translator-offline.js';
import { segmentThaiWords } from '../web_app/js/canvas-renderer.js';

for (const text of ['มีคุณค่า','คุ้มค่า','ตั้งค่า','คณะนี้','คะแนนดี']) {
  for (const gender of ['male','female','auto']) assert.equal(maleizeThai(text, gender), text);
}
for (const text of ['ขอบคุณค่ะ','อาจารย์คะ','ดิฉันไหว']) assert.equal(polishThaiDialogue(text), text);
assert.equal(polishThaiDialogue('คุณกำลังทำอะไรอยู่ที่นี่'), 'มาทำอะไรที่นี่');
assert.equal(polishThaiDialogue('ขอบคุณมากค่ะ', 'shonen'), 'ขอบคุณมากค่ะ');
assert.deepEqual(meaningChecks('I have 3 days', 'มีเวลาสองวัน'), ['จำนวนหรือตัวเลข']);
assert.deepEqual(meaningChecks('21 days', 'ยี่สิบเอ็ดวัน'), []);
assert.deepEqual(meaningChecks('Three days', 'สามวัน'), []);
assert.deepEqual(meaningChecks('彼が私を助けた', 'ฉันช่วยเขา'), ['ผู้กระทำและผู้รับการกระทำ']);
assert.deepEqual(meaningChecks('彼が私を助けた', 'เขาช่วยฉัน'), []);
for (const [src,thai] of [['If it rains', 'ฝนตก'],['Maybe tomorrow','พรุ่งนี้'],['It is not impossible','เป็นไปไม่ได้'],
  ['See you tomorrow','เจอกันเมื่อวาน'],['Thanks','ขอบคุณนะค่ะ'],['Why?','ทำไมว่ะ'],['Go','ไป่่'],['Hello','สวัสดีสวัสดี']]) {
  assert.ok(meaningChecks(src,thai).length,src);
}
assert.ok(alternatives({original:'ドンッ！',thai:'ปัง!'}).includes('ตึง!'));
assert.ok(alternatives({original:'하아',thai:'เฮ้อ...'}).includes('แฮ่ก...'));
assert.deepEqual(alternatives({original:'Thanks',thai:'ขอบคุณนะค่ะ'}), ['ขอบคุณนะคะ']);
assert.deepEqual(alternatives({original:'Min',thai:'มีน'},[{source:'Min',target:'มิน'}]), ['มิน']);
assert.ok(segmentThaiWords('ขอบคุณค่ะ').some(s => s.endsWith('ค่ะ') && s !== 'ค่ะ'));

const series = {tone:'natural'};
const pages = ['ครู','เพื่อน','ครู'].map((listener,id) => ({
  bubbles:[{id, speaker:'มิน', listener, mood:id===2?'ประชด':'ดีใจ', original:'Thank you', thai:['ขอบคุณค่ะ','ขอบใจนะ','ขอบคุณมากเลยนะคะ'][id]}]
}));
for (const {bubbles} of pages) {
  series.corrections = learnCorrections(series, [{ id:bubbles[0].id, thai:'ขอบคุณ' }], bubbles);
}
assert.equal(series.corrections.length,3);
for (const {bubbles:[b]} of pages) {
  assert.equal(matchingCorrection(series,b,[],series.tone).target,b.thai);
  assert.equal(matchingCorrection(series,{...b, speaker:''},[],series.tone),undefined);
  assert.equal(matchingCorrection(series,b,[{speaker:b.speaker,listener:b.listener,register:'สุภาพ'}],series.tone),undefined);
}
assert.equal(storyMemory(series,false),'');
assert.match(dialogueContext(pages)[2],/มิน → ครู.*ประชด.*ขอบคุณมากเลยนะคะ/);
assert.equal(Object.keys(LANG_PRESETS).length,12);
for (const [key, lang, word] of [['es','spa','¡Sí!'],['pt','por','Não'],['fr','fra','Oui'],['vi','vie','Chị'],['de','deu','Ja'],['id','ind','Aku']]) {
  assert.equal(inferLangFromUrl('https://example.org/'+key+'/comic'),key);
  assert.equal(cleanAndValidateOcrText(word),word);
  assert.equal(LANG_PRESETS[key].tesseract,lang);
  assert.equal(LANG_PRESETS[key].apiCode,key);
  assert.ok(!languageGuide(key).startsWith('Infer'));
}
console.log('PASS language review, 11 presets, multi-page voice, Thai number words, mood and SFX alternatives');
