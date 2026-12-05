import assert from 'node:assert/strict';
import worker from '../cloudflare_worker/worker.js';
import {mergeStoryBlocks, verifiedPageOutcome} from '../web_app/js/translation-reliability.js';

const fakeScan = async response => {
  const request = new Request('https://fixture.test/ocr', {method:'POST',
    body:JSON.stringify({image:'YWJj', scanStoryText:true})});
  const result = await worker.fetch(request, {AI:{run:async (_,input)=>{
    assert.match(input.messages[0].content[1].text,/unframed captions/);
    if (response instanceof Error) throw response;
    return {response};
  }}});
  assert.equal(result.status,200);
  return (await result.json()).storyScan;
};
const balloon = {text:'HELLO!',bbox:[100,100,300,200]};
const caption = {text:'Level 12',bbox:[400,500,680,600]};
assert.deepEqual(await fakeScan({status:'complete',blocks:[balloon,caption]}),
  {status:'complete',blocks:[balloon,caption]});
assert.deepEqual(await fakeScan({status:'no_dialogue',blocks:[]}), {status:'no_dialogue',blocks:[]});
assert.deepEqual(await fakeScan({status:'no_dialogue',blocks:[caption]}), {status:'uncertain',blocks:[caption]});
assert.deepEqual(await fakeScan({status:'complete',blocks:[{text:'fake',bbox:[1000,500,200,600]},caption]}),
  {status:'uncertain',blocks:[caption]});
assert.equal((await fakeScan(new Error('provider timeout'))).status,'uncertain');

const original = [{id:'detected', original:'Hello', xmin:90,ymin:45,xmax:320,ymax:105}];
const merged = mergeStoryBlocks(original,
  [{blocks:[balloon,caption],y:0,h:1000}, {blocks:[balloon],y:1000,h:1000}],2000);
assert.equal(merged.length,3);
assert.equal(merged[0].id,'detected');
assert.equal(merged[1].original,'Level 12');
assert.equal(merged[1].ymin,250);
assert.equal(merged[2].ymin,550); // The same line elsewhere still belongs on the page.
assert.equal(verifiedPageOutcome({bubbles:[{thai:'สวัสดี'}],coverageUncertain:true}),null);
console.log('PASS: independent story scan, unframed captions, coordinate merge and uncertain completion.');
