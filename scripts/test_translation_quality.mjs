import assert from 'node:assert/strict';
import {applyGlossary,polishThaiDialogue} from '../web_app/js/slang.js';
import worker from '../cloudflare_worker/worker.js';
import {isEmptyOcrText} from '../web_app/js/translator-offline.js';
assert.equal(applyGlossary('GRID, microgrid, Grid Jr.',[{source:'Grid',target:'กริด'},{source:'Grid Jr.',target:'กริด จูเนียร์'}]),'กริด, microgrid, กริด จูเนียร์');
assert.equal(applyGlossary('A.B', [{source:'A.B',target:'$&'}]),'$&');
assert.equal(polishThaiDialogue('ขอบคุณครับ คุณหมอ ผมไม่เป็นไรครับ','shonen'),'ขอบคุณครับ คุณหมอ ผมไม่เป็นไรครับ');
assert.equal(polishThaiDialogue('คุณหมายความว่าอย่างไร','shojo'),'หมายความว่ายังไง');
const post = (outputs, body) => {
  const requests = [];
  const promise = worker.fetch(new Request('https://test.example/translate',{method:'POST',body:JSON.stringify(body)}),{
    AI:{run:async (_, params)=> { requests.push(params);return {response:outputs.shift()}; }}
  });
  return {promise, requests};
};
const q='I want 12, not 20.\n[[[B]]]\nYou lost 1,234 points.';
const second='ฉันเอา ๑๒ ไม่ใช่ ๒๐\n[[[B]]]\nคุณเสีย 1234 แต้ม';
assert.equal(isEmptyOcrText("I'm sorry, but I don't see any dialogue text inside this comic speech bubble."), true);
assert.equal(isEmptyOcrText("I don't see anything, Captain."), false);
let r=post(['ฉันเอา 12\n[[[B]]]\nคุณเสีย 1234 แต้ม',second],{q,tone:'shonen'});
let out=await r.promise;
assert.equal(out.status,200);assert.equal((await out.json()).translated,second);assert.equal(r.requests.length,2);
assert.match(r.requests[0].messages[0].content,/negation/);
assert.match(r.requests[0].messages[0].content,/social rank, politeness/);
const named = post(['บอกท่านอิเรนให้เอายามา 12 ขวด','บอกท่านไอรีนให้เอายามา 12 ขวด'], {
  q:'Tell Lady Irene to bring 12 potions.',
  glossary:[{source:'Irene',target:'ไอรีน'}]
});
assert.equal((await (await named.promise).json()).translated,'บอกท่านไอรีนให้เอายามา 12 ขวด');
assert.equal(named.requests.length,2);
const savedFetch=globalThis.fetch;
globalThis.fetch=async ()=>Response.json([[['ข้าไม่มีวันทรยศกิลด์ พระเจ้าข้า']],'en']);
r=post(['[[[B]]]\nข้าจะไม่ทรยศต่อกuild','ข้าจะไม่ทรยศต่อกuild'],{q:'Your Majesty, I will not betray the guild.'});
out=await r.promise;assert.equal((await out.json()).translated,'ข้าไม่มีวันทรยศกิลด์ พระเจ้าข้า');
r=post(['12','20'],{q:'I want 12, not 20.'});
out=await r.promise;assert.equal(out.status,502);
globalThis.fetch=savedFetch;
const ocr = await worker.fetch(new Request('https://test.example/ocr',{method:'POST',body:JSON.stringify({image:'AA==',translate:true})}), {
  AI:{run:async (_, args) => {
    assert.match(args.prompt,/Do not infer text/);
    return {response:JSON.stringify({text:'Need 12, not 20',translated:'เอา 12'})};
  }}
});
assert.deepEqual(await ocr.json(),{text:'Need 12, not 20',translated:''});
console.log('Passed: safe conversational Thai, exact glossary terms, preserved digits, marker count, mixed-script rejection and fallback.');
