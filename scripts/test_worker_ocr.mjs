import assert from 'node:assert/strict';
import worker from '../cloudflare_worker/worker.js';
import { readFileSync } from 'node:fs';

const { noText, coverArtwork, dialogue } = JSON.parse(readFileSync(
  new URL('./worker_quality_fixtures.json', import.meta.url), 'utf8'
));

async function check(image, translate, outputs, expected) {
  let calls = 0;
  const request = new Request('https://worker.test/ocr', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image, translate }),
  });
  const response = await worker.fetch(request, {
    AI: { async run() { return { response: outputs[calls++] }; } },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), expected);
  assert.equal(calls, outputs.length);
}

const chatter = 'I\'m not sure what you\'re referring to. Can you provide more context or clarify your question?';
await check(noText, true, ['{"text":"EMPTY","translated":"ไม่พบข้อความ"}'], { text: '', translated: '' });
await check(coverArtwork, true, [chatter, chatter], { text: '' });
await check(coverArtwork, false, [chatter], { text: '' });
await check(dialogue, false, ['What are you talking about?'], { text: 'What are you talking about?' });
await check(dialogue, true, ['{"text":"BRING 12 POTIONS NOT 20","translated":"เอายามา 12 ขวด ไม่ใช่ 20"}'], {
  text: 'BRING 12 POTIONS NOT 20',
  translated: 'เอายามา 12 ขวด ไม่ใช่ 20',
});
console.log('PASS: OCR worker route handles empty artwork, model chatter and genuine dialogue.');
