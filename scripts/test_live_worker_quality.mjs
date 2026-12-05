/**
 * Non-destructive release smoke checks. Pass the authorized HTTPS staging
 * or production Worker endpoint explicitly:
 * node scripts/test_live_worker_quality.mjs https://<worker-host>
 * This probes literal OCR and translation invariants; human bilingual review
 * on a real iPhone is still required for the complete chapter and naturalness.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const { noText, coverArtwork, dialogue } = JSON.parse(readFileSync(
  new URL('./worker_quality_fixtures.json', import.meta.url), 'utf8'
));
const endpoint = process.argv[2];
if (!endpoint) throw new Error('Pass the authorized HTTPS Worker endpoint.');
const base = new URL(endpoint);
if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
  throw new Error('Use only the HTTPS Worker origin without credentials or a path.');
}
async function call(path, body) {
  const res = await fetch(new URL(path, base), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(35000), redirect: 'error'
  });
  assert.equal(res.status, 200, path + ' did not return HTTP 200');
  return res.json();
}
const clean = raw => String(raw ?? '').normalize('NFKC')
  .replace(/[\p{P}\p{S}]+/gu,' ').replace(/\s+/g,' ').trim().toUpperCase();
const digits = raw => (String(raw).replace(/[๐-๙]/g,c=>String(c.charCodeAt(0)-0xe50))
  .match(/\d+/g)||[]).sort();
const glossary = [{source:'Irene',target:'ไอรีน'}];
function assertThaiQuantity(value, label) {
  const thai = String(value).replace(/[๐-๙]/g,c=>String(c.charCodeAt(0)-0xe50));
  assert.match(thai, /[ก-๙]/, label + ': missing Thai');
  assert.deepEqual(digits(thai), ['12','20'], label + ': quantities changed');
  assert.match(thai, /(?:^|[^0-9])12(?![0-9])[^0-9]{0,70}(?:ไม่ใช่|ไม่เอา|ไม่ต้อง(?:เอา|นำ|หยิบ|ใช้)?|ไม่ใช่ว่าเอา)\s*(?:จำนวน\s*)?20(?![0-9])/, label + ': expected 12, explicitly not 20');
}
const cases = {
  'No invented dialogue on a blank balloon': async () => {
    const r = await call('/ocr',{image:noText,translate:true});
    assert.ok(['','EMPTY','NO TEXT','NO DIALOGUE'].includes(clean(r.text)),
      'OCR did not return an empty marker: ' + JSON.stringify(r.text));
    assert.equal(String(r.translated ?? '').trim(),'','OCR translated a blank balloon');
  },
  'No invented dialogue on artwork without lettering': async () => {
    const r = await call('/ocr',{image:coverArtwork,translate:true});
    assert.equal(clean(r.text),'','artwork should have an empty transcription');
    assert.equal(String(r.translated ?? '').trim(),'','artwork should have no translation');
  },
  'Literal OCR plus verified Thai, including the translation fallback': async () => {
    const r = await call('/ocr',{image:dialogue,translate:true});
    assert.equal(clean(r.text),'BRING 12 POTIONS NOT 20','OCR text does not match the rendered fixture');
    const thai = r.translated || (await call('/translate', { q:r.text, sl:'en',tl:'th',tone:'fantasy' })).translated;
    assertThaiQuantity(thai ?? '', r.translated ? 'combined OCR translation' : 'separate translation fallback');
  },
  'Whole-image reviewer separates quiet art from dialogue': async () => {
    assert.equal((await call('/ocr',{image:coverArtwork,reviewDialogue:true})).dialogueStatus,'no_dialogue');
    assert.equal((await call('/ocr',{image:dialogue,reviewDialogue:true})).dialogueStatus,'dialogue');
  },
  'Preserved glossary, numbers and marker in Thai': async () => {
    const q='Please tell Lady Irene to bring 12 healing potions, not 20.\n[[[B]]]\nI will return in 3 days.';
    const r=await call('/translate',{q,sl:'en',tl:'th',tone:'shonen',glossary});
    const parts=String(r.translated??'').split(/\[\[\[\s*B\s*\]\]\]/g).map(s=>s.trim());
    assert.equal(parts.length,2,'separators changed');
    assert.ok(parts.every(s=>/[ก-๙]/.test(s)),'missing Thai');
    assert.match(parts[0],/ไอรีน/,'glossary name missing');
    assertThaiQuantity(parts[0], 'first bubble');
    assert.deepEqual(digits(parts[1]),['3'],'second line number changed');
  }
};
for (const [name, test] of Object.entries(cases)) {
  try { await test(); console.log('PASS: ' + name); }
  catch (error) { process.exitCode=1; console.error('FAIL: ' + name + ': ' + error.message); }
}
