// Public, synthetic dialogue only. One request per style, bounded to conserve Workers AI usage.
import assert from 'node:assert/strict';
import {TONE_PRESETS,styleProfile} from '../web_app/js/translation-style.js';
import {languageGuide} from '../web_app/js/language-review.js';
import {LANG_PRESETS} from '../web_app/js/slang.js';
const endpoint = 'https://mangathai-x-worker.chaiyasit120354.workers.dev';
const scenes = [
  ['fantasy','en',['You got away last time,','but this time you cannot escape.'], 'A mage has cornered a fugitive.'],
  ['school','kr',['오빠, 아직 안 갔어?','같이 가자.'], 'A girl speaks to an older boy she knows well.'],
  ['wuxia','cn',['师兄，别逞强了。','你受伤了。'], 'A junior disciple worries about a senior disciple.'],
  ['mystery','ru',['Вы ведь не забыли?','Он мог солгать.'], 'A detective addresses a superior.'],
  ['daily','jp',['もういいよ。','今日は帰ろう。'], 'A friend wants to end an argument.'],
  ['comedy','es',['¿Me tomas el pelo?','¡Eso es imposible!'], 'A friend has told a ridiculous story.'],
  ['drama','pt',['A gente dá um jeito.','Não desista.'], 'A friend offers reassurance.'],
  ['shojo','fr',['Tu m’en veux encore ?','Je suis désolé.'], 'A man apologizes after a disagreement.'],
  ['polite','de',['Das dürfen Sie nicht.','Bitte warten Sie hier.'], 'An official addresses one visitor.'],
  ['shonen','id',['Kak, tunggu dulu!','Jangan masuk!'], 'A younger fighter warns an older one.'],
  ['natural','vi',['Anh đợi em một chút nhé.','Em sắp đến rồi.'], 'A younger person is about to arrive.'],
  ['game','en',['Quest complete.','You gained 50 XP.'], 'System notification.'],
  ['hunter','en',['The guild sent reinforcements.','Hold the gate!'], 'A modern raid team.'],
  ['court','en',['Your Majesty,','the envoy has arrived.'], 'A servant addresses a king.'],
  ['seinen','en',['The curse is still here.','Even after all these years.'], 'A knight returns to a cursed town.'],
  ['horror','en',['Did you hear that?','We are not alone.'], 'Someone whispers in the darkness.'],
  ['scifi','en',['Engine failure.','Oxygen remaining: 12 minutes.'], 'A spacecraft warning.'],
  ['historical','en',['We leave at dawn.','Prepare the horses.'], 'A commander addresses his men.'],
  ['isekai','en',['Where am I?','This is not my world.'], 'A modern teenager wakes up in a strange land.'],
  ['xianxia','cn',['师父，我还没突破。','再给我三天。'], 'A disciple discusses cultivation with a teacher.']
];
assert.deepEqual(scenes.map(s=>s[0]).sort(),Object.keys(TONE_PRESETS).filter(k=>k!=='adult_18').sort());
assert.equal(new Set(scenes.map(s=>s[1])).size,11);
const health = await fetch(endpoint+'/health',{signal:AbortSignal.timeout(15000)});
assert.equal(health.status,200);
const state = await health.json();
console.log('HEALTH',state.status,'AI available',state.aiQuotaAvailable);
assert.equal(state.status,'online');
assert.notEqual(state.aiQuotaAvailable,false,'AI quota unavailable');
const times = [];
let errors = 0;
for (const [tone,lang,items,scene] of scenes) {
  const start = performance.now();
  try {
    const response = await fetch(endpoint+'/translate',{
      method:'POST',signal:AbortSignal.timeout(35000),headers:{'Content-Type':'application/json'},
      body:JSON.stringify({items,sl:LANG_PRESETS[lang].apiCode,tl:'th',tone,prevContext:[scene],
        memory:[styleProfile(tone),languageGuide(lang)].join('\n')})
    });
    if (!response.ok) throw Error('HTTP '+response.status);
    const {translations,model,quotaFallback} = await response.json();
    const ms = Math.round(performance.now()-start);
    const ok = Array.isArray(translations) && translations.length === items.length &&
      translations.every(t=>typeof t==='string' && /[ก-๙]/u.test(t) && !/[가-힣ぁ-ヿ一-龯А-я]/u.test(t));
    const ai = model?.startsWith('@cf/') && !quotaFallback;
    console.log('SAMPLE '+JSON.stringify({lang,tone,ms,model,translations,ok,ai}));
    if (ok && ai) times.push(ms);
    else errors++;
    if (quotaFallback) break;
  } catch (error) { errors++; console.log('ERROR',tone, error.message); }
  if (errors>=3) break;
}
times.sort((a,b)=>a-b);
const n = times.length;
console.log('RESULT',JSON.stringify({aiBatches:n,expected:scenes.length,errors,
  medianMs:n?(times[Math.floor((n-1)/2)]+times[Math.floor(n/2)])/2:null,
  p95Ms:times[Math.ceil(.95*n)-1]}));
assert.equal(n,scenes.length,'Some translation requests failed or used fallback');
