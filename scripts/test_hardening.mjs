import assert from 'node:assert/strict';
import { requiresPageTranslation, mergeCloudPageResult, createCloudPagePlan,
  isCompleteImageTranslation, isShareableCloudUrl, CURRENT_OCR_VERSION } from '../web_app/js/translation-reliability.js';
import { meaningChecks, applySpeakerVoice } from '../web_app/js/scene-language.js';
const b=(id,original='Hello!',thai='สวัสดี!',x=50)=>({id,original,thai,xmin:x,ymin:50,xmax:x+100,ymax:150});
const pages=Array.from({length:56},(_,index)=>({id:'p'+index,index,translated:index<43,
  ocrVersion:CURRENT_OCR_VERSION,engineUsed:'github_cloud',bubbles:index<43?[b('p'+index)]:[]}));
pages[42].bubbles[0].manual=true;
pages[42].bubbles[0].thai='คำที่แก้เอง';
const previously=JSON.stringify(pages.slice(0,43));
assert.equal(pages.filter(requiresPageTranslation).length,13);
const pending=pages.filter(requiresPageTranslation);
const result={pages:pending.map((p,index)=>({index,ok:true,bubbles:[b('new'+index,'«Я!»','ฉัน!')]}))};
assert.equal(createCloudPagePlan(pending,result).filter(p=>p.bubbles).length,13);
for(let i=0;i<pending.length;i++) Object.assign(pending[i],mergeCloudPageResult(pending[i],result.pages[i]));
assert.equal(pages.filter(p=>!requiresPageTranslation(p)).length,56);
assert.equal(JSON.stringify(pages.slice(0,43)),previously);
const saved={...b('manual','I will not go','ฉันจะไม่ไป'),manual:true};
const uncertain=mergeCloudPageResult({bubbles:[saved]},
  {index:0,ok:false,coverageUncertain:true,bubbles:[b('cloud','I will not go','ผมจะไป'),b('outside','Tomorrow','พรุ่งนี้',300)],missing:[]});
assert.equal(uncertain.translated,false);assert.equal(uncertain.bubbles[0].thai,saved.thai);
assert.equal(uncertain.bubbles[1].thai,'พรุ่งนี้');assert.equal(uncertain.reviewUnavailable,true);
assert.equal(uncertain.translationDraft,null); // full rescan, not zero-region retry
const missing=b('miss','«Не сейчас.»','',420);
const draft=mergeCloudPageResult({bubbles:[saved]}, {ok:false,bubbles:[b('cloud','I will not go','ผมจะไป')],missing:[missing]});
assert.equal(draft.translationDraft.missing.length,1);
const repaired=mergeCloudPageResult(draft,{ok:true,bubbles:[b('fix',missing.original,'ไม่ใช่ตอนนี้',420)]});
assert.equal(repaired.translated,true);assert.ok(repaired.bubbles.some(v=>v.manual&&v.thai===saved.thai));
assert.equal(mergeCloudPageResult({bubbles:[]},{ok:false,error:'Timeout',bubbles:[]}),null);
assert.equal(mergeCloudPageResult({bubbles:[]},{ok:true,bubbles:[],verifiedBlank:true}).translated,true);
assert.equal(mergeCloudPageResult({bubbles:[saved]},{ok:true,bubbles:[],verifiedBlank:true}).translated,false);
assert.equal(isCompleteImageTranslation({bubbles:[b('x')],coverageUncertain:true}),false);
assert.equal(requiresPageTranslation({translated:true,engineUsed:'smart_auto',bubbles:[]}),true);
assert.equal(requiresPageTranslation({translated:true,ocrVersion:3,engineUsed:'verified_blank',bubbles:[]}),false);
assert.equal(createCloudPagePlan([{}],{pages:[{index:0,ok:true,bubbles:[b('x')]},{index:0,ok:true,bubbles:[b('y')]}]})[0].bubbles,null);
assert.equal(isShareableCloudUrl('https://example.test/a.png?v=1'),true);
for (const url of ['https://alice:password@example.test/a','https://example.test/a?token=secret','https://example.test/a#access_token=secret','https://example.test/a?X-Amz-Signature=secret','data:image/png;base64,abc']) assert.equal(isShareableCloudUrl(url),false);
assert.ok(meaningChecks('I will not go','ฉันจะไป').length);
const series={speakerVoices:[{name:'A',voice:'male'},{name:'B',voice:'female'}]};
assert.equal(applySpeakerVoice(series,{thai:'ฉันจะไปค่ะ',speaker:'A'}),'ผมจะไปครับ');
assert.equal(applySpeakerVoice(series,{thai:'ผมจะไปครับ',speaker:'B'}),'ฉันจะไปค่ะ');
assert.equal(applySpeakerVoice(series,{thai:'ฉันจะไปค่ะ',speaker:'unknown'}),'ฉันจะไปค่ะ');
console.log('PASS: synthetic 43/56 → 56/56; manual edits, partial drafts, blank verification, private URLs, speaker/meaning rules');
