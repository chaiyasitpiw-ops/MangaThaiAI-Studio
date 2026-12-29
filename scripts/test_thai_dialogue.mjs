import assert from 'node:assert/strict';
import {fallbackDialogue} from '../web_app/js/genre-guides.js';
import {applySpeakerVoice, assessLine} from '../web_app/js/scene-language.js';
import {ruleSuggestion} from '../web_app/js/local-review.js';
import {isValidTranslatedBubble} from '../web_app/js/translation-reliability.js';
import {translateSingleClient} from '../web_app/js/translator-offline.js';

const natural=(original,thai,tone='natural')=>fallbackDialogue(tone,{},original,thai);
for (const original of ['식은 죽 먹기야.', 'そんなの朝飯前だよ。','这简直是小菜一碟。','It’s a piece of cake.',
  'Es pan comido.','É moleza.','Gampang banget, kok.','Dễ như ăn kẹo ấy mà.','C’est du gâteau.',
  'Das ist ein Kinderspiel.','Это проще простого.']) {
  const b={original,thai:'มันเป็นชิ้นส่วนของเค้ก'};
  assert.ok(assessLine(b,{}).notes.length,original);
  assert.equal(natural(original,b.thai),'ง่ายนิดเดียว',original);
  assert.equal(ruleSuggestion(b,{})?.thai,'ง่ายนิดเดียว',original);
  assert.equal(ruleSuggestion({...b,manual:true},{}),undefined);
}
for (const original of ['I ordered a piece of cake.',"It isn't a piece of cake.","It's a piece of cake with berries."])
  assert.equal(natural(original,'เค้กหนึ่งชิ้น'),'เค้กหนึ่งชิ้น');
assert.equal(natural("It's a piece of cake.",'เค้กหนึ่งชิ้น','cooking'),'เค้กหนึ่งชิ้น');
assert.equal(natural('언니, 도와줘!','น้องสาวช่วยฉันด้วย'),'พี่ ช่วยหน่อยสิ');
assert.equal(natural('师兄，别逞强了。','นักเรียนพี่ หยุดเข้มแข็งได้แล้ว','wuxia'),'ศิษย์พี่ อย่าฝืนเลย');
assert.equal(natural('Hold the gate!','ยึดประตู!','hunter'),'ต้านไว้ที่ประตูมิติ!');
assert.equal(natural('회귀한 지 12년.','12 ปีแล้วที่ฉันจากไป','regression'),'ย้อนเวลากลับมาได้ 12 ปีแล้ว');
assert.match(natural('原作の悪役令嬢とは違うわ。','ฉบับแปลแตกต่างจากนางร้าย','villainess'),/ฉัน.*ในต้นฉบับ/);
assert.equal(natural('포 션 까지 가지고','เอายาพิษไป','fantasy'),'เอายาวิเศษไป');
assert.equal(natural('독 포션','ยาพิษ','fantasy'),'ยาพิษ');
assert.equal(natural('선배, 기다려!','ผู้อาวุโสรอสักครู่นะ!'),'รุ่นพี่ รอเดี๋ยวก่อนนะ!');
assert.equal(natural('언니가 말했다','น้องสาวของฉัน'),'น้องสาวของฉัน');
const actor={speaker:'เอ',listener:'บี',thai:'ฉันจะไป! คุณรอก่อน'};
const pair={speaker:'เอ',listener:'บี',relation:'พี่น้อง',self:'หนู'};
const series={speakerVoices:[{name:'เอ',age:11},{name:'บี',age:15}],voices:[pair]};
assert.equal(applySpeakerVoice(series,actor),'หนูจะไป! พี่รอก่อน');
assert.equal(applySpeakerVoice(series,actor,[{...pair,address:'พี่บี'}]),'หนูจะไป! พี่บีรอก่อน');
assert.equal(applySpeakerVoice(series,{...actor,listener:'ซี'}),actor.thai);
assert.equal(applySpeakerVoice(series,{...actor,role:'narration'}),actor.thai);
assert.equal(applySpeakerVoice(series,{...actor,thai:'ผมจะร่วง'}),'ผมจะร่วง');
assert.equal(applySpeakerVoice({},actor,[pair]),'หนูจะไป! คุณรอก่อน');
assert.ok(assessLine({original:'幅 子 まで 全部',thai:'ทุกอย่างจนถึงความกว้าง'},{}).notes.some(n=>n.includes('OCR')));
assert.equal(natural('Lvar biasa!','เลเวลธรรมดา!'),'สุดยอดไปเลย!');
for (const original of ['Fan-tas-tisch!','Ma-gni-fi-que !','¡Mag-ní-fi-co!','Фан-тас-ти-ка !','A-ma-zing!']) {
  assert.equal(natural(original,'แฟนต้าโต๊ะ!'),'สุดยอดไปเลย!');
  assert.ok(assessLine({original,thai:'แฟนต้าโต๊ะ!'},{}).notes.length);
}
assert.equal(natural('A top-secret base!', 'ฐานลับสุดยอด!'),'ฐานลับสุดยอด!');
assert.equal(natural('Hermana, ¡échame una mano!', 'พี่สาวช่วยหน่อยสิ!'),'ช่วยหน่อยสิ!');
for (const original of ['das |','mi ropa y mi','衣服 大 赛 现']) {
  assert.ok(assessLine({original,thai:'อ่านต่อ'},{}).notes.some(n=>n.includes('OCR')));
}
const mixed="ดีใจจัง! You're flying me to the contest!";
assert.ok(!isValidTranslatedBubble({thai:mixed}));
assert.ok(isValidTranslatedBubble({thai:mixed,manual:true}));
assert.ok(isValidTranslatedBubble({thai:'เจอ Mary Jane Watson ได้ 50 XP'}));
assert.ok(assessLine({thai:mixed,original:'¡Vamos!'},{tone:'natural'}).notes.length);
const fetch0=globalThis.fetch;
Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
let calls=0;
try {
  globalThis.fetch=async url=>{
    assert.equal(new URL(url).hostname,'translate.googleapis.com');
    return Response.json([[[++calls===1?mixed:'พาฉันบินไปงานประกวด!']]]);
  };
  const result=await translateSingleClient('¡Genial! ¡Me llevas volando al concurso!','es','fantasy',[],'',[],{force:true});
  assert.equal(result,'ดีใจจัง! พาฉันบินไปงานประกวด!');
  assert.equal(calls,2);
} finally {globalThis.fetch=fetch0;}
console.log('PASS Thai dialogue, relationship profiles, 11 idiom families, mixed-language repair');
