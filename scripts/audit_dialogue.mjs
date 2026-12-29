// Synthetic samples only. The live pass batches by source language, then
// applies the browser's style-specific fallback to each individual bubble.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { LANG_PRESETS, TONE_PRESETS, polishThaiDialogue } from '../web_app/js/slang.js';
import { retryAfterSeconds } from '../web_app/js/translation-reliability.js';
import { assessLine } from '../web_app/js/scene-language.js';

const file=process.env.CHALLENGE==='1' ? 'dialogue_challenge.txt' : 'dialogue_samples.txt';
const [header,...rows]=readFileSync(new URL(file,import.meta.url),'utf8').trim().split(/\r?\n/).map(s=>s.split('|'));
const languages=header.slice(1);
assert.deepEqual(languages.toSorted(),Object.keys(LANG_PRESETS).filter(k=>k!=='auto').sort());
assert.deepEqual(rows.map(r=>r[0]).sort(),Object.keys(TONE_PRESETS).sort());
for(const row of rows) assert.ok(row.length===header.length && row.every(s=>s.trim()),row[0]);

const replay=process.argv[2];
const saved=replay && JSON.parse(readFileSync(replay,'utf8'));
let total=0, flagged=0, missing=0;
for(const [i,lang] of languages.entries()){
  const items=rows.map(row=>row[i+1]);
  let raw=saved?.[lang];
  if(!saved){
    raw=items.map(()=>'');
    for(let attempt=0;attempt<3;attempt++){
      const pending=items.map((_,j)=>j).filter(j=>!raw[j]);
      if(!pending.length) break;
      if(i || attempt) await wait(3000);
      const response=await fetch('https://mangathai-x-worker.chaiyasit120354.workers.dev/translate',{
        method:'POST',signal:AbortSignal.timeout(60000),headers:{'Content-Type':'application/json'},
        body:JSON.stringify({items:pending.map(j=>items[j]),sl:LANG_PRESETS[lang].apiCode,tl:'th',webPageText:true})
      });
      if(response.status===429 && attempt<2){
        const delay=Math.max(45*2**attempt,retryAfterSeconds(response.headers.get('retry-after')));
        if(delay>150) throw Error('Rate limit exceeds test window');
        console.log('Rate limit',lang,delay);
        await wait(delay*1000);
        continue;
      }
      assert.ok(response.ok,lang+' HTTP '+response.status);
      const {translations}=await response.json();
      assert.equal(translations.length,pending.length);
      pending.forEach((j,k)=>{raw[j]=translations[k] || '';});
    }
  }
  assert.equal(raw.length,items.length);
  console.log('RAW '+JSON.stringify([lang,raw]));
  for(const [j,original] of items.entries()){
    const tone=rows[j][0];
    const thai=polishThaiDialogue(raw[j],tone,false,'auto',original);
    const {notes}=assessLine({original,thai},{tone});
    if(!/[ก-๙]/u.test(thai)) missing++;
    if(notes.length) flagged++;
    total++;
    console.log('LINE '+JSON.stringify({lang,tone,original,thai,notes}));
  }
}
console.log('RESULT '+JSON.stringify({total,flagged,missing}));
assert.equal(missing,0);
