import assert from 'node:assert/strict';
import { uniqueChapterImageUrls, mapLimited, splitTranslationBatches } from '../web_app/js/translation-reliability.js';
import { isEmptyOcrText } from '../web_app/js/translator-offline.js';
import worker from '../cloudflare_worker/worker.js';

for (const empty of ['EMPTY', '*no text*', '**Empty**', '"No visible text in the image."', '```text\nEMPTY\n```']) {
  assert.equal(isEmptyOcrText(empty), true, empty);
}
for (const dialogue of ['I have no text messages', 'None of us knows', 'Empty your pockets']) {
  assert.equal(isEmptyOcrText(dialogue), false, dialogue);
}

const base = 'https://cdn.example.org/chap/343/';
assert.deepEqual(uniqueChapterImageUrls([
  base + 'a.webp?v=5', base + 'b.webp?v=5', base + 'a.webp?v=5&quot;],&quot;width&quot;:[0,1532]',
  base + 'a.webp?v=6', base + 'b.webp?v=5#page', 'javascript:alert(1)', 'https://user:pw@example.org/x.png'
]), [base + 'a.webp?v=5', base + 'b.webp?v=5', base + 'a.webp?v=6']);
assert.equal(splitTranslationBatches(Array(19).fill('dialogue')).length, 4);
let running = 0;
let peak = 0;
const mapped = await mapLimited([30, 2, 4, 3, 2], 3, async (n, i) => {
  peak = Math.max(peak, ++running);
  await new Promise(resolve => setTimeout(resolve, n));
  running--;
  return i;
});
assert.deepEqual(mapped, [0, 1, 2, 3, 4]);
assert.equal(peak, 3);
assert.equal(running, 0);
await assert.rejects(mapLimited([1, 2, 3], 2, n => { if (n === 2) throw new Error('fixture error'); }));
const responseFor = async outputs => {
  let calls = 0;
  const response = await worker.fetch(new Request('https://example.org/ocr', {
    method: 'POST', body: JSON.stringify({image:'AA==', translate:true})
  }), { AI: { run: async () => ({ response: outputs[calls++] }) } });
  return { body: await response.json(), calls };
};
assert.deepEqual(await responseFor(['{"text":"Hi","translated":"สวัสดี"}']), {
  body: { text: 'Hi', translated: 'สวัสดี' }, calls: 1
});
assert.deepEqual(await responseFor(['not JSON', 'Hello']), {
  body: { text: 'Hello' }, calls: 2
});
console.log('PASS: malformed duplicate, preserved query versions, bounded concurrency, and Worker combined/fallback modes');
