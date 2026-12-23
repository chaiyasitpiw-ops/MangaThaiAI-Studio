import assert from 'node:assert/strict';
import worker from '../cloudflare_worker/worker.js';

async function translate(first, second, output, sl='en') {
  const req = new Request('https://test.invalid/translate',{method:'POST',
    body:JSON.stringify({items:[first,second],sl,tl:'th',tone:'fantasy'})});
  const response = await worker.fetch(req,{AI:{run:async()=>({response:JSON.stringify([output,'แต่คราวนี้ล่ะ'])})}});
  const data = await response.json();
  return data.translations[0];
}
const contrast='But this time you cannot escape.';
const hedged='คราวก่อนเจ้าอาจจะหนีรอดไปได้';
assert.equal(await translate('YOU GOT AWAY LAST TIME,',contrast,hedged),'คราวก่อนเจ้าหนีรอดไปได้');
assert.equal(await translate('Last night, we won.', 'But now we must retreat.', 'เมื่อคืนเราอาจชนะ'),'เมื่อคืนเราชนะ');
for (const first of ['You may have escaped last time,','Maybe you got away last time,','You escaped last time?', 'If you won before,']) {
  assert.equal(await translate(first,contrast,hedged),hedged);
}
assert.equal(await translate('You got away last time,','they said.',hedged),hedged);
assert.equal(await translate('You got away last time,',contrast,hedged,'de'),hedged);
assert.equal(await translate('You escaped last time,',contrast,'คราวก่อนอาจารย์หนีไปได้'),'คราวก่อนอาจารย์หนีไปได้');
console.log('PASS past contrast, uncertainty, questions, names and language boundaries');
