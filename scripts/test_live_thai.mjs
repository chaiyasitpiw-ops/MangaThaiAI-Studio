// Public, synthetic dialogue only. One request per style, bounded to conserve Workers AI usage.
import assert from 'node:assert/strict';
import { retryAfterSeconds } from '../web_app/js/translation-reliability.js';
import { setTimeout as wait } from 'node:timers/promises';
import {TONE_PRESETS,styleProfile} from '../web_app/js/translation-style.js';
import {readFileSync} from 'node:fs';
import {languageGuide,mismatchedNumbers} from '../web_app/js/language-review.js';
import {LANG_PRESETS,polishThaiDialogue} from '../web_app/js/slang.js';
const endpoint = 'https://mangathai-x-worker.chaiyasit120354.workers.dev';
const scenes = [
  ['fantasy','en',['You got away last time,','but this time you cannot escape.'], 'A mage has cornered a fugitive.'],
  ['school','kr',['오빠, 아직 안 갔어?','같이 가자.'], 'A girl speaks to an older boy she knows well.'],
  ['wuxia','cn',['师兄，别逞强了。','你受伤了。'], 'A junior disciple worries about a senior disciple.'],
  ['mystery','ru',['Вы ведь не забыли?','Он мог солгать.'], 'A detective addresses a superior.'],
  ['daily','jp',['もういいよ。','今日は帰ろう。'], 'A friend wants to end an argument.'],
  ['comedy','es',['¿Me tomas el pelo?','¡Eso es imposible!', 'Mamá, ¿qué estás haciendo?', '¿Dónde estás?', 'Olvidé que mi mamá venía hoy.', 'Tenía una cita, así que pasé de camino al salir temprano.'], 'A friend has told a ridiculous story. The speaker then phones their mother.'],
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
  ['regression','kr',['회귀한 지 3년.','이번 생에는 놓치지 않는다.'], 'A regressor reflects on his past life.'],
  ['villainess','jp',['婚約を破棄させていただきます。','原作の悪役令嬢とは違うわ。'], 'A noble lady responds to a prince.'],
  ['sports','kr',['전반전 종료 2분 전!','지금이야, 슛!'], 'A teammate shouts during a match.'],
  ['office','kr',['부장님, 오늘도 야근입니까?','보고서 준비됐습니다.'], 'An employee speaks to a manager.'],
  ['cooking','jp',['この出汁、深みがある…！','火加減が完璧だ。'], 'A chef tastes a broth.'],
  ['military','en',['Roger that.','Second platoon is in position. Over.'], 'Radio call during an operation.'],
  ['medical','en',['Blood pressure is dropping!','Prepare 1mg of epinephrine.'], 'Emergency room team.'],
  ['bl','kr',['형, 나 좋아해?','솔직하게 말해 줘.'], 'A younger man speaks to an older man he likes.'],
  ['gl','jp',['先輩のこと、ずっと見てました。','好きです。'], 'A younger woman confesses to a female senior.'],
  ['isekai','en',['Where am I?','This is not my world.'], 'A modern teenager wakes up in a strange land.'],
  ['xianxia','cn',['师父，我还没突破。','再给我三天。'], 'A disciple discusses cultivation with a teacher.']
];
assert.deepEqual(scenes.map(s=>s[0]).sort(),Object.keys(TONE_PRESETS).filter(k=>k!=='adult_18').sort());
assert.equal(new Set(scenes.map(s=>s[1])).size,11);
// Each probe checks a specific detail. These cannot score fluency or the whole meaning.
const probes = {
  fantasy:[1,/หนี.*ไม่|ไม่.*หนี|หนี.*มิได้/],
  school:[0,/ยัง(?:ไม่ได้|ไม่|มิ)/],
  wuxia:[1,/บาดเจ็บ|เจ็บ|บาดแผล/],
  mystery:[1,/อาจ|เป็นไปได้|บางที|คง|น่าจะ/],
  daily:[1,/วันนี้|ภายในวัน/],
  comedy:[1,/ไม่ได้|ไม่มีทาง|เป็นไปมิได้|เป็นไปไม่/],
  drama:[1,/อย่า|ห้าม|ไม่.*ยอมแพ้/],
  shojo:[1,/ขอโทษ|ขออภัย|เสียใจ/],
  polite:[0,/ห้าม|ไม่|มิได้/],
  shonen:[1,/อย่า|ห้าม|ไม่/],
  natural:[0,/รอ|คอย/],
  game:[1,/XP|ประสบการณ์/i],
  hunter:[0,/เสริม|หนุน/],
  court:[1,/ทูต|ผู้แทน|ผู้ส่งสาร/],
  seinen:[0,/คำสาป|อาถรรพ์/],
  horror:[1,/ไม่.*(?:เดียว|ลำพัง)|มีคนอื่น|มิได้.*ลำพัง/],
  scifi:[1,/นาที/],
  historical:[0,/รุ่ง|เช้า|สาง|อรุณ/],
  regression:[0,/ปี/],
  villainess:[0,/ถอนหมั้น|ยกเลิก.*หมั้น|เลิก.*หมั้น|ล้มเลิก.*หมั้น/],
  sports:[0,/นาที/],
  office:[1,/รายงาน/],
  cooking:[1,/ไฟ|ความร้อน|อุณหภูมิ/],
  military:[1,/เปลี่ยน|จบการติดต่อ/],
  medical:[1,/(?:1|๑|หนึ่ง)\s*(?:มก|มิลลิกรัม|mg)/i],
  bl:[0,/ชอบ|รัก/],
  gl:[1,/ชอบ|รัก/],
  isekai:[1,/ไม่ใช่|มิใช่|หาใช่/],
  xianxia:[1,/(?:3|๓|สาม)\s*วัน/]
};
assert.deepEqual(Object.keys(probes).sort(),scenes.map(s=>s[0]).sort());
const workerCode=readFileSync(new URL('../cloudflare_worker/worker.js',import.meta.url),'utf8');
const expectedVersion=workerCode.match(/service: 'MangaThai X Edge Worker',\s*version: '([^']+)'/)[1];
let state;
// A push can start the deployment and this test simultaneously.
for (let attempt=0;attempt<=18;attempt++) {
  const health=await fetch(endpoint+'/health',{signal:AbortSignal.timeout(15000),cache:'no-store'});
  assert.equal(health.status,200);
  state=await health.json();
  if (state.version===expectedVersion) break;
  if (attempt<18) await wait(10000);
}
assert.equal(state.version,expectedVersion,'Public Worker has not updated');
assert.equal(state.status,'online');
assert.equal(state.freeOnly,true);
console.log('HEALTH',state.status,state.version,'freeOnly',state.freeOnly,'engines',state.engines);
let meaningPassed=0,numberChecks=0;
const times = [];
let freeBatches = 0;
let errors = 0;
for (const [tone,lang,items,scene] of scenes) {
  if (times.length || errors) await wait(1200);
  const start = performance.now();
  try {
    const request = () => fetch(endpoint+'/translate',{
      method:'POST',signal:AbortSignal.timeout(35000),headers:{'Content-Type':'application/json'},
      body:JSON.stringify({items,sl:LANG_PRESETS[lang].apiCode,tl:'th',tone,prevContext:[scene],
        memory:[styleProfile(tone),languageGuide(lang)].join('\n')})
    });
    let response = await request();
    for (let attempt=0;response.status===429 && attempt<2;attempt++) {
      const delay=Math.max(30 * 2**attempt,retryAfterSeconds(response.headers.get('retry-after')));
      if (delay>120) throw Error('Rate limit exceeds test window');
      console.log('Waiting for rate limit',tone,delay);
      await wait(delay*1000);
      response=await request();
    }
    if (!response.ok) throw Error('HTTP '+response.status);
    const {translations,model,free} = await response.json();
    const ms = Math.round(performance.now()-start);
    const valid = Array.isArray(translations) && translations.length === items.length &&
      translations.every(t=>typeof t==='string' && /[ก-๙]/u.test(t) && !/[가-힣ぁ-ヿ一-龯А-я]/u.test(t));
    const [index,pattern]=probes[tone];
    const detail=valid && pattern.test(translations[index]);
    if (detail) meaningPassed++;
    const numbers=valid && items.every((source,i)=>{
      if (!/\d/.test(source)) return true;
      numberChecks++;
      return !mismatchedNumbers(source,translations[i]);
    });
    if (lang==='es' && valid) {
      const spoken=translations.map((line,i)=>polishThaiDialogue(line,tone,false,'auto',items[i]));
      console.log('SPANISH_DIALOGUE',JSON.stringify(spoken));
      assert.match(spoken[2],/แม่|มาม้า|ม๊า/);
      assert.match(spoken[3],/ไหน|ที่ใด/);
      assert.match(spoken[4],/แม่.*วันนี้|วันนี้.*แม่/);
      assert.match(spoken[5],/นัด.*ออก.*เร็ว.*แวะ.*ระหว่างทาง/);
      assert.doesNotMatch(spoken[5],/บ้าน|เช้า/);
      assert.doesNotMatch(spoken.join(' '),/แม่[ ,]+คุณกำลัง|ฉันเป็นแม่/);
    }
    const ok=valid && detail && numbers;
    console.log('SAMPLE '+JSON.stringify({lang,tone,ms,model,free,translations,detail,numbers,ok}));
    if (ok) {
      times.push(ms);
      if (free) freeBatches++;
    } else {
      errors++;
    }
  } catch (error) {
    errors++;
    console.log('ERROR',tone,error.message);
    if (/429|Rate limit/.test(error.message)) break;
  }
  if (errors>=3) break;
}
times.sort((a,b)=>a-b);
const n = times.length;
console.log('RESULT',JSON.stringify({freeBatches,meaningPassed,numberChecks,okBatches:n,expected:scenes.length,errors,
  medianMs:n?(times[Math.floor((n-1)/2)]+times[Math.floor(n/2)])/2:null,
  p95Ms:n?times[Math.ceil(.95*n)-1]:null}));
assert.equal(errors,0,'Some translation requests failed');
assert.equal(meaningPassed,scenes.length);
assert.equal(numberChecks,scenes.flatMap(s=>s[2]).filter(t=>/\d/.test(t)).length);
assert.equal(n,scenes.length,'Not all 29 styles returned leak-free Thai');
