import assert from 'node:assert/strict';
import worker from '../cloudflare_worker/worker.js';

const clock = Date.now;
const nativeTimeout = globalThis.setTimeout;
let now = clock(), aborted = false;
const calls = [];
const env = {AI:{run(model, data, {signal}) {
  calls.push(model);
  if (calls.length === 1) {
    signal.addEventListener('abort', ()=>{aborted=true});
    return new Promise(()=>{});
  }
  const text = data.messages[1].content.startsWith('[') ? '["พี่ รอก่อน"]' : 'พี่ รอก่อน';
  return Promise.resolve({response:text});
}}};
const request = async body => (await worker.fetch(new Request('https://test.invalid/translate',{
  method:'POST',body:JSON.stringify({sl:'id',tl:'th',...body})
}),env)).json();
try {
  Date.now = () => now;
  globalThis.setTimeout = (fn,ms,...args) => nativeTimeout(fn, ms >= 4000 ? 5 : ms, ...args);
  const first = await request({items:['Kak, tunggu!']});
  assert.equal(aborted,true);
  assert.equal(calls.length,2);
  assert.notEqual(calls[0],calls[1]);
  assert.equal(first.model,calls[1]);
  assert.deepEqual(first.translations,['พี่ รอก่อน']);
  const second = await request({q:'Kak, tunggu!'});
  assert.equal(second.model,calls[1]);
  assert.equal(calls.length,3);
  now += 61000;
  const recovered = await request({items:['Kak, tunggu!']});
  assert.equal(recovered.model,calls[0]);
  assert.equal(calls.length,4);
  console.log('PASS abort slow AI, retry with context, prefer responsive model, restore priority after cooldown');
} finally {
  Date.now = clock;
  globalThis.setTimeout = nativeTimeout;
}
