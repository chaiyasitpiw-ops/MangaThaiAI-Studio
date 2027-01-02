import assert from 'node:assert/strict';
import { TONE_PRESETS, cloudStyle } from '../web_app/js/translation-style.js';
import { LANG_PRESETS, polishThaiDialogue, normalizeEnglishComicText } from '../web_app/js/slang.js';
import { dialogueLanguage, languageWarnings } from '../web_app/js/language-review.js';
import { translatePageOffline } from '../web_app/js/translator-offline.js';
import { restylePage } from '../web_app/js/chapter-queue.js';
import { fetchWithModelCache } from '../web_app/js/ocr-paddle.js';

const sources = {
  en:'I helped you.',kr:'내가 널 도왔어.',cn:'我帮了你。',jp:'私があなたを助けた。',ru:'Я помог тебе.',
  es:'Te ayudé.',pt:'Eu te ajudei.',fr:'Je t’ai aidé.',de:'Ich habe dir geholfen.',id:'Aku membantumu.',vi:'Tôi đã giúp bạn.'
};
const tones = Object.keys(TONE_PRESETS);
assert.equal(tones.length,30);
assert.equal(dialogueLanguage('Vous ne savez pas pourquoi ?', 'en'),'fr');
assert.equal(dialogueLanguage('Você não pode fazer isso.', 'es'),'pt');
assert.equal(normalizeEnglishComicText('SIE HABEN MICH GESEHEN.', 'de'), 'SIE HABEN MICH GESEHEN.');
assert.equal(normalizeEnglishComicText('BUT | FOUND YOU.', 'en'), 'But I found you.');
assert(!cloudStyle({style:{relation:'mentor',extra:'private'},memory:'private'},'school').includes('private'));
for (const tone of tones) {
  for (const line of ['ผมของคุณสวยมาก','คุณปู่บอกว่าผมสีขาว','คุณหมอช่วยผมไว้ครับ']) {
    assert.equal(polishThaiDialogue(line,tone,false),line);
  }
}
const savedNavigator = Object.getOwnPropertyDescriptor(globalThis,'navigator');
const savedFetch = globalThis.fetch;
try {
  Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
  const calls = [];
  globalThis.fetch = async (url,opts)=>{
    assert.equal(url,'https://mock.invalid/translate');
    const body = JSON.parse(opts.body);
    calls.push(body);
    return Response.json({model:'mock',translations:body.items.map(()=>'ฉันช่วยคุณ')});
  };
  const previous = 'กำลังช่วยคนเจ็บ';
  const common = {workerUrl:'https://mock.invalid',decodedImage:{naturalWidth:500,naturalHeight:800},
    style:{relation:'mentor'},prevContext:[previous],glossary:[],sourceLang:'en',tone:'wuxia'};
  const fixture = (original,ymin=10)=>({original,xmin:0,xmax:200,ymin,ymax:ymin+80,thai:''});
  for (const [sourceLang,original] of Object.entries(sources)) {
    assert.deepEqual(languageWarnings(original,'ฉันช่วยคุณ'),[]);
    for (const bad of ['คุณช่วยฉัน','เจ้าช่วยข้า']) assert(languageWarnings(original,bad).includes('ผู้กระทำและผู้รับการกระทำ'));
    for (const tone of tones) {
      const result = await translatePageOffline(null,{...common,tone,sourceLang,resume:{ready:[],missing:[fixture(original)]}});
      const body = calls.at(-1);
      assert.equal(body.webPageText,true);
      assert.equal(body.sl,LANG_PRESETS[sourceLang].apiCode);
      assert.equal(body.tone,tone);
      assert.equal(body.style.relation,'mentor');
      assert(body.memory.includes(TONE_PRESETS[tone].label));
      assert(body.prevContext.includes(previous));
      assert.equal(result.bubbles.length,1);
    }
  }
  assert.equal(calls.length,tones.length*Object.keys(sources).length);
  const prior = {...fixture('I helped you.'),thai:'สำนวนเดิม'};
  const fixed = {...fixture('Thank you.',300),manual:true,thai:'ขอบใจนะ'};
  const resumed = await translatePageOffline(null,{...common,resume:{version:'["en","natural","auto"]',
    ready:[prior,fixed],missing:[fixture('I saved you.',150)]}});
  assert.equal(calls.at(-1).items.length,2);
  assert.deepEqual(resumed.bubbles.map(b=>b.thai),['ข้าช่วยเจ้า','ข้าช่วยเจ้า','ขอบใจนะ']);
  const changed = await restylePage({bubbles:[prior,fixed]},common);
  assert.deepEqual(changed.bubbles.map(b=>b.thai),['ข้าช่วยเจ้า','ขอบใจนะ']);
  const mirrors = [];
  globalThis.fetch = (url,{signal})=>{
    mirrors.push(url);
    if (url==='stalled') return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
    return Promise.resolve(new Response('dict\n'));
  };
  assert.equal(await fetchWithModelCache(['stalled','mirror'],'text',null,'',10),'dict\n');
  assert.deepEqual(mirrors,['stalled','mirror']);
  console.log('PASS 330 mock routes, 11 role checks, prior drafts, manual edits, stalled OCR mirror');
} finally {
  globalThis.fetch = savedFetch;
  if (savedNavigator) Object.defineProperty(globalThis,'navigator',savedNavigator);
  else delete globalThis.navigator;
}
