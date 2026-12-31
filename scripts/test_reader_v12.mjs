import { dialogueTranscript } from '../web_app/js/reader-tools.js';
import assert from 'node:assert/strict';
import { earlierRecaps } from '../web_app/js/story.js';
import { buildRecapData } from '../web_app/js/reading-fun.js';
import { voiceHistory, scopedSeries } from '../web_app/js/chronology.js';
import { meaningChecks, readingOrder } from '../web_app/js/scene-language.js';
import { reviewRiskyLines } from '../web_app/js/chapter-queue.js';
import { panelCuts } from '../web_app/js/panels.js';
import { downloadBudget, artAction, checkPages, readingStats } from '../web_app/js/reader-extras.js';
const chapter=n=>({id:String(n),title:'ตอนที่ '+n,createdAt:100-n,summary:'ความลับ'+n});
const series={recaps:[chapter(12),chapter(9.5),chapter(9)],autoNotes:'สปอยล์',notesFrom:chapter(12),
  speakerVoices:[{name:'อนาคต',since:chapter(12)}]};
assert.equal(earlierRecaps(series,chapter(10)),'ตอนที่ 9 ความลับ9\nตอนที่ 9.5 ความลับ9.5');
assert.deepEqual(buildRecapData(series,chapter(10)).recentRecaps.map(c=>c.id),['9','9.5']);
assert.equal(buildRecapData(series,chapter(10)).characters.length,0);
assert.equal(scopedSeries(series,chapter(10)).autoNotes,'');
const pair=(n,register)=>({kind:'voice',speaker:'A',listener:'B',register,since:chapter(n)});
const voices=[pair(50,'เพื่อน'),pair(2,'สุภาพ')];
assert.equal(voiceHistory(voices,chapter(51))[0].register,'เพื่อน');
assert.equal(voiceHistory(voices,chapter(10))[0].register,'สุภาพ');
assert.equal(voiceHistory(voices,chapter(1)).length,0);
const source="I didn't say she stole it.", wrong='ฉันบอกว่าเธอไม่ได้ขโมย', right='ฉันไม่ได้บอกว่าเธอขโมย';
assert.ok(meaningChecks(source,wrong).includes('ตรวจตำแหน่งคำปฏิเสธ'));
assert.deepEqual(meaningChecks(source,right),[]);
const bubbles=Array.from({length:6},(_,i)=>({original:source,thai:wrong,manual:i===0,fallback:i===1}));
let calls=0;
await reviewRiskyLines({bubbles},{workerUrl:'https://mock.invalid'},()=>true,async()=>{calls++;return right;});
assert.equal(calls,0);
assert.equal(bubbles[1].ruleSuggestion.thai,right);
assert.equal(bubbles[2].ruleSuggestion.thai,right);
assert.equal(bubbles[2].ruleSuggestion.provider,'rules');
assert.ok(bubbles.every(b=>b.thai===wrong));
assert.ok(bubbles.every(b=>!b.aiSuggestion));
assert.ok(!bubbles[0].ruleSuggestion);
const img=new Uint8Array(10000);
for(let i=0;i<10000;i++) if(Math.abs(i%100-50)<3) img[i]=255;
const [r,l]=panelCuts(img,100,100,[],true);
assert.ok(r.xmin>l.xmin);
const boxes=[{id:1,panel:r,ymin:20,xmax:900},{id:2,panel:r,ymin:300,xmax:900},{id:3,panel:l,ymin:10,xmax:300}];
assert.deepEqual(readingOrder(boxes,true).map(b=>b.id),[1,2,3]);
assert.equal(artAction({role:'sign'},'labels'),'skip');
assert.equal(artAction({role:'sfx'},'labels'),'label');
assert.match(checkPages([{index:0,imageUrl:'a'},{index:2,imageUrl:'a'}],{pageCount:3}),/ซ้ำ.*ขาดหน้า 2/);
assert.match(readingStats([0,0,1,0],0,10000,Boolean),/ต่อ 1 หน้า/);
Object.defineProperty(globalThis,'navigator',{value:{storage:{estimate:async()=>({quota:80000,usage:50000})}},configurable:true});
assert.equal(await downloadBudget(Infinity),0);
console.log('PASS v12 chronology, voice history, limited review, panels, storage and reading status');

import { fallbackDialogue } from '../web_app/js/genre-guides.js';
assert.equal(fallbackDialogue('military',{},'Roger that.','โรเจอร์นั่นแหละ'),'รับทราบ');
assert.equal(fallbackDialogue('military',{},'Roger entered.','โรเจอร์เข้ามา'),'โรเจอร์เข้ามา');
assert.equal(fallbackDialogue('military',{},'Ready. Over.','พร้อมแล้ว. เกิน.'),'พร้อมแล้ว เปลี่ยน');
assert.equal(fallbackDialogue('school',{},'오빠, 아직 안 갔어?','พี่ครับ ไปแล้วเหรอ?'),'พี่ ยังไม่ไปอีกเหรอ?');

import {chapterNo,setCharacter,characterHistory} from '../web_app/js/chronology.js';
import {devicePair,deviceTranslation,ruleSuggestion,suggestionFor} from '../web_app/js/local-review.js';
import {panelLines} from '../web_app/js/panels.js';
for (const title of ['ตอนที่ ๑๒.๕','第１２.５話','12.5화','第12.5话']) assert.equal(chapterNo({title}),12.5);
let profiles=setCharacter([],chapter(4),'A',{voice:'female'});
profiles=setCharacter(profiles,chapter(12),'A',{voice:'male'});
profiles=setCharacter(profiles,chapter(9),'A',null);
assert.equal(characterHistory(profiles,chapter(8))[0].voice,'female');
assert.equal(characterHistory(profiles,chapter(10)).length,0);
assert.equal(characterHistory(profiles,chapter(13))[0].voice,'male');
const reset={...pair(9,''),reset:true};
assert.equal(voiceHistory([reset,...voices],chapter(10)).length,0);
assert.equal(voiceHistory([...voices,reset],chapter(8))[0].register,'สุภาพ');
assert.equal(voiceHistory([...voices,reset],chapter(51))[0].register,'เพื่อน');
assert.equal(suggestionFor(bubbles[1]).thai,right);
assert.equal(bubbles[1].ruleSuggestion.provider,'rules');
assert.ok(!suggestionFor({...bubbles[1],original:'Changed'}));
assert.ok(!suggestionFor({...bubbles[1],thai:'แก้แล้ว'}));
assert.ok(!bubbles[0].ruleSuggestion);
assert.ok(!ruleSuggestion({...bubbles[1],confidence:.5},{}));
assert.equal(ruleSuggestion({original:'I haven’t left yet.',thai:'ฉันไม่ได้ไป'},{}).thai,'ฉันยังไม่ได้ไป');
assert.equal(ruleSuggestion({original:"I said she didn't lie.",thai:'ฉันไม่ได้บอกว่าเธอโกหก'},{}).thai,'ฉันบอกว่าเธอไม่ได้โกหก');
assert.ok(meaningChecks('Do not touch it!','จับเลย!').includes('คำสั่งห้ามอาจหายไป'));
assert.ok(!meaningChecks('Do not touch it!','อย่าจับนะ!').length);
assert.ok(meaningChecks('09:15 to 12:30','๑๒:๓๐ ถึง ๐๙:๑๕').includes('ลำดับเวลาเปลี่ยน'));
assert.ok(meaningChecks('１２ minutes','๑๓ นาที').includes('จำนวนหรือตัวเลข'));
assert.deepEqual(meaningChecks('１２ minutes','สิบสองนาที'),[]);
assert.equal(fallbackDialogue('bl',{},'형, 나 좋아해?','พี่ชายคุณชอบฉันไหม?'),'พี่ชอบฉันไหม?');
assert.equal(fallbackDialogue('bl',{},'솔직히 말해줘.','กรุณาซื่อสัตย์.'),'บอกมาตรง ๆ เถอะ');
assert.equal(fallbackDialogue('bl',{},'솔직한 사람','กรุณาซื่อสัตย์.'),'กรุณาซื่อสัตย์.');
const grid=new Uint8Array(10000).fill(120);
for(let i=0;i<10000;i++) if(Math.abs(i%100-50)<3 || (i%100>50 && Math.abs(Math.floor(i/100)-50)<3)) grid[i]=0;
const panels=panelCuts(grid,100,100,[],true);
assert.deepEqual(panels.map(p=>p.panelPath),['RT','RB','L']);
assert.deepEqual(readingOrder(panels,false).map(p=>p.panelPath),['L','RT','RB']);
const crossing={xmin:400,ymin:100,xmax:600,ymax:300};
assert.equal(panelCuts(grid,100,100,[crossing]).length,1);
assert.deepEqual(panelLines(panels,[crossing]),[crossing]);
let created=0,released=0;
const api={availability:async()=>'downloadable',create:async()=>{created++;return {translate:async s=>s?'ขอบคุณ':'',destroy(){released++;}};}};
assert.equal(await devicePair('en',api),null);
await assert.rejects(deviceTranslation('Thank you','en',api));
assert.equal(created,0);
api.availability=async()=>'available';
assert.equal(await deviceTranslation('Thank you','en',api),'ขอบคุณ');
await assert.rejects(deviceTranslation('','en',api));
assert.equal(released,2);
console.log('PASS v12.1 chapter resets, nested dark gutters, local review, browser translation safeguards');

import {regionMatches} from '../web_app/js/reader-tools.js';
import {drawingRevision,stripSlices,tileBubble} from '../web_app/js/canvas-renderer.js';
const firstBox={id:'p1',xmin:120,xmax:340,ymin:230,ymax:250,thai:'เดิม',cy:240,obbH:8,
  eraseLines:[{xmin:150,xmax:310,ymin:235,ymax:245}]};
const secondBox={id:'p2',xmin:100,xmax:320,ymin:300,ymax:320};
assert.deepEqual(regionMatches([firstBox,secondBox],firstBox.eraseLines[0]),[firstBox]);
assert.equal(regionMatches([firstBox,secondBox],{...secondBox,ymin:280,ymax:292}).length,0);
assert.notEqual(drawingRevision([firstBox]),drawingRevision([{...firstBox,thai:'แก้แล้ว'}]));
assert.notEqual(drawingRevision([firstBox]),drawingRevision([{...firstBox,eraseLines:[]}]));
const slices=stripSlices(10000,[firstBox]);
assert.equal(slices.reduce((sum,s)=>sum+s.height,0),10000);
assert.ok(slices[1].top<2300 && slices[1].top+slices[1].height>2500);
const tile=tileBubble(firstBox,10000,slices[1].top,2400);
assert.equal(Math.round(tile.cy*2.4)+slices[1].top,2400);
assert.equal(Math.round(tile.obbH*2.4),80);
assert.equal(Math.round(tile.eraseLines[0].ymin*2.4)+slices[1].top,2350);
assert.equal(firstBox.eraseLines[0].ymin,235);
console.log('PASS rescan overlap, render invalidation, strip boundaries and OCR mask projection');

import {layoutBubbles} from '../web_app/js/canvas-renderer.js';
import {resolveBubbleCollisions} from '../web_app/js/ocr-paddle.js';
const rows=[
  {xmin:100,xmax:420,ymin:201.2,ymax:204.8},
  {xmin:105,xmax:425,ymin:204.2,ymax:207.7}
];
const [above,below]=resolveBubbleCollisions(rows);
assert.ok(above.ymin<above.ymax && above.ymax<below.ymin && below.ymin<below.ymax);
assert.ok(above.ymax<=rows[0].ymax && below.ymin>=rows[1].ymin);
const sentence={id:'px_1',xmin:80,xmax:450,ymin:200,ymax:210,
  original:'¿Estás aquí desde ayer?',thai:'อยู่ที่นี่ตั้งแต่เมื่อวานเหรอ',eraseLines:rows};
const fragments=rows.map((row,i)=>({...row,id:'sb_'+i,eraseLines:[row],
  original:['Estás aquí','desde ayer'][i],thai:['อยู่ที่นี่','ตั้งแต่เมื่อวาน'][i]}));
for (const sequence of [[sentence,...fragments],[...fragments,sentence]]) {
  const result=layoutBubbles(sequence);
  assert.equal(result.length,1);
  assert.equal(result[0].thai,sentence.thai);
  assert.equal(sentence.eraseLines.length,2);
}
assert.equal(layoutBubbles(fragments).length,2);
for (const flag of [{manual:true},{hidden:true},{manualShape:true},{kind:'sfx'},{role:'sign'},{angleDeg:12}]) {
  assert.equal(layoutBubbles([sentence,{...fragments[0],...flag}]).length,2);
}
const different={...fragments[0],original:'Hola',thai:'สวัสดี'};
const joined=layoutBubbles([sentence,different]);
assert.equal(joined.length,1);
assert.equal(joined[0].thai,sentence.thai+'\n'+different.thai);
console.log('PASS fractional webtoon rows and repeated OCR of the same Spanish speech balloon');
const sharedFrame=fragments.map((fragment,i)=>({...sentence, ...fragment,
  xmin:80,xmax:450,ymin:200,ymax:210,eraseLines:[rows[i]]}));
const stacked=layoutBubbles([...sharedFrame].reverse());
assert.equal(stacked.length,1);
assert.equal(stacked[0].thai,fragments.map(b=>b.thai).join('\n'));
assert.equal(stacked[0].eraseLines.length,2);
console.log('PASS separate Spanish rows sharing a balloon use one Thai layout in reading order');

const transcript=dialogueTranscript([{translated:true,imageUrl:'private',bubbles:[
  {original:'¿Adónde?',thai:'ไปไหน?',speaker:'private'},{original:'private',hidden:true}]},
  {translated:false,translationDraft:{missing:[{original:'Aquí.'}]}}]);
assert.match(transcript,/หน้า 1.*¿Adónde\?.*ไปไหน\?.*หน้า 2.*Aquí\./su);
assert.ok(!transcript.includes('private'));
assert.throws(()=>dialogueTranscript([{bubbles:[]}]),/ไม่มีบทพูด/);
