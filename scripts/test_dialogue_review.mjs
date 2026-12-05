import assert from 'node:assert/strict';
import worker from '../cloudflare_worker/worker.js';
import { summarizeTranslation, verifiedPageOutcome, hasFaithfulQuantities } from '../web_app/js/translation-reliability.js';

const review = async (response) => {
  const request = new Request('https://fixture.test/ocr', { method:'POST',
    body:JSON.stringify({ image:'YWJj', reviewDialogue:true }) });
  return worker.fetch(request, { AI:{run:async()=> {
    if (response instanceof Error) throw response;
    return {response};
  }} });
};
for (const [raw, expected] of [
  ['NO_DIALOGUE','no_dialogue'], ['DIALOGUE','dialogue'], ['UNCERTAIN','uncertain'],
  ['EMPTY','uncertain'], ['No readable text','uncertain'], ['constructor','uncertain'], ['', 'uncertain'],
]) assert.deepEqual(await (await review(raw)).json(), {dialogueStatus:expected});
assert.equal((await review(new Error('quota'))).status,500);
assert.equal(verifiedPageOutcome({bubbles:[]}),null);
assert.equal(verifiedPageOutcome({bubbles:[],outcome:'no_dialogue'}),'no_dialogue');
assert.equal(verifiedPageOutcome({bubbles:[{thai:'สวัสดี'}],outcome:'no_dialogue'}),null);
assert.equal(verifiedPageOutcome({bubbles:[{thai:'สวัสดี'}]}),'translated');
assert.deepEqual(summarizeTranslation([{translated:true,translationOutcome:'no_dialogue'}, {translated:true}, {}]),
  {checked:2,translated:1,noDialogue:1,remaining:1,total:3,complete:false});
assert.equal(hasFaithfulQuantities('Bring 12 not 20', 'นำมา ๑๒ ไม่ใช่ ๒๐'), true);
assert.equal(hasFaithfulQuantities('Bring 12 not 20', 'นำมา 12 และ 20'), false);
assert.equal(hasFaithfulQuantities('Bring 12 not 20', 'นำมา 20 ไม่ใช่ 12'), false);
const batch = async rows => {
  const req = new Request('https://fixture.test/ocr',{ method:'POST',
    body:JSON.stringify({image:'YWJj',cropCount:2}) });
  const response = await worker.fetch(req,{AI:{run:async (_,input)=>{
    assert.match(input.messages[0].content[1].text,/Do not merge crops/);
    return {choices:[{message:{content:JSON.stringify({crops:rows})}}]};
  }}});
  return (await response.json()).crops;
};
assert.deepEqual(await batch([
  {index:2,status:'no_dialogue',text:''}, {index:1,status:'dialogue',text:'Hello'},
]), [{index:2,status:'no_dialogue',text:''}, {index:1,status:'dialogue',text:'Hello'}]);
assert.deepEqual(await batch([
  {index:1,status:'no_dialogue',text:''}, {index:1,status:'dialogue',text:'Hello'},
]),[]);
assert.deepEqual((await batch([
  {index:1,status:'no_dialogue',text:'unexpected'}, {index:2,status:'dialogue',text:'EMPTY'},
])).map(row=>row.status),['uncertain','uncertain']);
console.log('PASS: Worker whole-section dialogue states, strict completion and failure handling');
