import assert from 'node:assert/strict';
import worker from '../cloudflare_worker/worker.js';

const clock = Date.now;
const nativeTimeout = globalThis.setTimeout;
const origFetch = globalThis.fetch;
let now = clock();
let aborted = false;
const calls = [];
const env = {
  AI: {
    run() {
      throw new Error('env.AI must never be called');
    }
  }
};

globalThis.fetch = (url, init = {}) => {
  const u = new URL(String(url));
  if (u.hostname === 'translate.googleapis.com') {
    calls.push('gtx');
    if (calls.length === 1) {
      init.signal?.addEventListener('abort', () => { aborted = true; });
      return new Promise(() => {});
    }
    return Promise.resolve(Response.json([[['พี่ รอก่อน']]]));
  }
  if (u.hostname === 'clients5.google.com') {
    calls.push('google-client5');
    return Promise.resolve(Response.json(['พี่ รอก่อน']));
  }
  return Promise.reject(new Error('Unexpected fetch: ' + url));
};

const request = async body => (await worker.fetch(new Request('https://test.invalid/translate', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ sl: 'id', tl: 'th', ...body })
}), env)).json();

try {
  Date.now = () => now;
  globalThis.setTimeout = (fn, ms, ...args) => nativeTimeout(fn, ms >= 4000 ? 5 : ms, ...args);

  // 1. Slow GTX times out, aborts cleanly, and fails over immediately to google-client5.
  const first = await request({ items: ['Kak, tunggu!'] });
  assert.equal(aborted, true);
  assert.deepEqual(calls, ['gtx', 'google-client5']);
  assert.equal(first.model, 'google-client5');
  assert.equal(first.free, true);
  assert.deepEqual(first.translations, ['พี่ รอก่อน']);

  // 2. GTX stays in cooldown, so the next request goes straight to google-client5.
  const second = await request({ q: 'Kak, tunggu!' });
  assert.equal(second.model, 'google-client5');
  assert.equal(second.free, true);
  assert.equal(second.translated, 'พี่ รอก่อน');
  assert.deepEqual(calls, ['gtx', 'google-client5', 'google-client5']);

  // 3. After cooldown (20s) expires, GTX priority is restored.
  now += 25000;
  const recovered = await request({ items: ['Kak, tunggu!'] });
  assert.equal(recovered.model, 'gtx');
  assert.equal(recovered.free, true);
  assert.deepEqual(recovered.translations, ['พี่ รอก่อน']);
  assert.deepEqual(calls, ['gtx', 'google-client5', 'google-client5', 'gtx']);

  console.log('PASS abort slow free provider, failover to google-client5, respect cooldown, restore gtx priority after cooldown');
} finally {
  globalThis.fetch = origFetch;
  Date.now = clock;
  globalThis.setTimeout = nativeTimeout;
}
