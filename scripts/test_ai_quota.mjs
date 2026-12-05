import assert from 'node:assert/strict';
import worker from '../cloudflare_worker/worker.js';
import { dailyAiQuotaError, fetchJsonWithTimeout, mapLimited, retryableTranslationError } from '../web_app/js/translation-reliability.js';

for (const [path, body] of [
  ['/ocr', {image:'YWJj', scanStoryText:true}],
  ['/ocr', {image:'YWJj', reviewDialogue:true}],
  ['/ocr', {image:'YWJj', cropCount:2}],
  ['/ocr', {image:'YWJj', translate:true}],
  ['/translate', {q:'Irene needs 12 potions.'}],
]) {
  for (const [error, code] of [
    [Object.assign(new Error('allocated capacity'), {code:3036}), 'AI_DAILY_QUOTA'],
    [new Error('AiError: 4006: You have used up your daily free allocation'), 'AI_DAILY_QUOTA'],
    [new Error('AiError: 3040: Capacity temporarily exceeded'), 'AI_CAPACITY'],
  ]) {
    let calls = 0;
    const response = await worker.fetch(new Request('https://test.invalid'+path, {
      method:'POST', body:JSON.stringify(body)
    }), {AI:{run:async()=>{calls++; throw error;}}});
    assert.equal(response.status,429);
    assert.equal((await response.json()).code, code);
    assert.equal(calls,1,'No model fallback on the same exhausted account');
    assert.ok(Number(response.headers.get('Retry-After')) > 0);
    assert.match(response.headers.get('Access-Control-Expose-Headers'), /Retry-After/i);
  }
}

const realFetch = globalThis.fetch, realNow = Date.now;
try {
  const retryAt = realNow() + 1000;
  const url = 'https://quota-fixture.test';
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return Response.json({code:'AI_DAILY_QUOTA',retryAt}, {status:429});
    if (calls === 2) return Response.json({code:'AI_CAPACITY'},{status:429,headers:{'Retry-After':'4'}});
    return Response.json({ok:true});
  };
  const quota = e => dailyAiQuotaError(e) && !retryableTranslationError(e) && e.retryAt === retryAt;
  await assert.rejects(fetchJsonWithTimeout(url+'/ocr'),quota);
  await assert.rejects(fetchJsonWithTimeout(url+'/translate'),quota);
  assert.equal(calls,1);
  Date.now = () => retryAt + 1;
  await assert.rejects(fetchJsonWithTimeout(url+'/ocr'), e => retryableTranslationError(e) && e.retryAfter === 4);
  assert.deepEqual(await fetchJsonWithTimeout(url+'/ocr'),{ok:true});
  assert.equal(calls,3);
  const daily = Object.assign(new Error('quota'),{status:429,code:'AI_DAILY_QUOTA'});
  await assert.rejects(mapLimited([0,1,2],2,async index => {
    if (index === 0) throw daily;
    await new Promise(resolve=>setTimeout(resolve,1));
    throw new Error('concurrent request failed differently');
  }), error=>error === daily);
} finally {
  globalThis.fetch = realFetch;
  Date.now = realNow;
}
console.log('PASS: daily quota and transient capacity for all AI routes, quota latch and expiry.');
