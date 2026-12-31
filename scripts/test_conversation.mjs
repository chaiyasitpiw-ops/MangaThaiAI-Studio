import assert from 'node:assert/strict';
import { LANG_PRESETS } from '../web_app/js/slang.js';
import { polishConversation } from '../web_app/js/conversation.js';
import { translatePageOffline } from '../web_app/js/translator-offline.js';

const examples={
  kr:['밥 먹었어?','이해했어?','준비됐어?','아니','응','아직','배고파','나도','고마워','천만에요'],
  jp:['もうご飯食べた？','分かった？','準備できた？','いいえ','はい','まだ','お腹が空いた','私も','ありがとう','どういたしまして'],
  cn:['吃饭了吗？','你懂了吗？','准备好了吗？','没有','嗯','还没','我饿了','我也是','谢谢','不客气'],
  en:['Have you eaten yet?','Do you understand?','Are you ready?','No.','Yes!','Not yet.','I’m hungry.','Me too.','Thanks!','You’re welcome.'],
  es:['¿Ya comiste?','¿Entiendes?','¿Estás lista?','No.','¡Sí!','Todavía no.','Tengo hambre.','Yo también.','Gracias.','De nada.'],
  pt:['Já comeu?','Entendeu?','Está pronta?','Não.','Sim!','Ainda não.','Estou com fome.','Eu também.','Obrigado.','De nada.'],
  id:['Sudah makan?','Kamu mengerti?','Sudah siap?','Tidak.','Iya.','Belum.','Aku lapar.','Aku juga.','Terima kasih.','Sama-sama.'],
  vi:['Ăn cơm chưa?','Bạn hiểu không?','Sẵn sàng chưa?','Không.','Vâng.','Chưa.','Tôi đói.','Tôi cũng vậy.','Cảm ơn.','Không có gì.'],
  fr:['Tu as déjà mangé ?','Tu comprends ?','Tu es prête ?','Non.','Oui.','Pas encore.','J’ai faim.','Moi aussi.','Merci.','De rien.'],
  de:['Hast du schon gegessen?','Verstehst du?','Bist du bereit?','Nein.','Ja.','Noch nicht.','Ich habe Hunger.','Ich auch.','Danke.','Bitte.'],
  ru:['Ты уже поел?','Ты понимаешь?','Ты готов?','Нет.','Да.','Ещё нет.','Я голоден.','Я тоже.','Спасибо.','Пожалуйста.']
};
assert.deepEqual(Object.keys(examples).sort(),Object.keys(LANG_PRESETS).filter(k=>k!=='auto').sort());
const line=(original,thai,opts)=>({original,thai,...opts});
for (const [lang,[eat,understand,ready,no,yes,yet,hungry,too,thank,welcome]] of Object.entries(examples)) {
  for (const [q,t,a,u,expected] of [
    [eat,'คุณได้กินข้าวแล้วหรือยัง?',no,'ไม่ใช่ครับ','ยังไม่ได้กินครับ'],
    [understand,'เข้าใจไหม?',no,'ไม่ใช่ครับ','ไม่เข้าใจครับ'],
    [ready,'พร้อมหรือยัง?',yes,'ใช่ค่ะ!','พร้อมแล้วค่ะ!'],
    [ready,'พร้อมหรือยัง?',yet,'ยัง','ยังไม่พร้อม'],
    [hungry,'ผมหิว',too,'ฉันด้วย','ฉันก็หิวเหมือนกัน'],
    [thank,'ขอบคุณ',welcome,'ยินดีต้อนรับครับ','ยินดีครับ']
  ]) {
    for (const mode of [lang,'auto']) {
      const pair=[line(q,t),line(a,u)];
      polishConversation(pair,{lang:mode});
      assert.equal(pair[1].thai,expected,[mode,q,a,pair[1].thai].join(' '));
      const first=structuredClone(pair);
      polishConversation(pair,{lang:mode});
      assert.deepEqual(pair,first);
      assert.deepEqual(pair.map(b=>b.original),[q,a]);
    }
  }
}
const q=line('Do you understand?','เข้าใจไหม?'),no=line('No.','ไม่');
for (const [a,b,opts] of [
  [{speaker:'A'},{speaker:'A'}],[{listener:'A'},{speaker:'B'}],[{panelPath:'T'},{panelPath:'B'}],
  [{hidden:true}],[{kind:'thought'}],[{confidence:.5}],[{original:"Don't you understand?"}],[{thai:'ไม่เข้าใจเหรอ?'}],
  [{},{original:'No way.'}],[{},{original:'“No.”'}],[{},{manual:true}],[{},{previousThai:'เปล่า'}],[{},{role:'sign'}],
  [{},{confidence:.55}],[{},{},{tone:'historical'}],[{},{},{canEdit:()=>false}],[{},{},{glossary:[{source:'No',target:'ไม่'}]}]
]) {
  const lines=[{...q,...a},{...no,...b}];
  polishConversation(lines,{lang:'en',...opts});
  assert.equal(lines[1].thai,'ไม่');
}
const lines=[q,line('',''),no,line('Welcome!','ยินดีต้อนรับ'),line('I can’t go home.','ผมไม่สามารถกลับบ้านได้ครับ'),
  line('I don’t know what to do.','ฉันไม่รู้ว่าฉันควรจะทำอย่างไร'),line('I’m not hungry.','ผมไม่หิว'),line('Me neither.','ฉันด้วย')];
polishConversation(lines,{lang:'en'});
assert.deepEqual(lines.map(b=>b.thai),['เข้าใจไหม?','','ไม่','ยินดีต้อนรับ','ผมกลับบ้านไม่ได้ครับ','ฉันไม่รู้ว่าควรทำยังไง','ผมไม่หิว','ฉันก็ไม่หิวเหมือนกัน']);
const reviewed=[line("It's a piece of cake!",'มันคือเค้กชิ้นหนึ่ง'),line('I’m trying to help.','ฉันกำลังพยายามที่จะช่วย'),
  line('I was ill, so I had to go home.','เนื่องจากฉันป่วย ดังนั้นฉันต้องกลับบ้าน')];
polishConversation(reviewed,{lang:'en',review:true});
assert.deepEqual(reviewed.map(b=>b.thai),['ง่ายนิดเดียว!','ฉันกำลังพยายามช่วย','เพราะฉันป่วย ฉันเลยต้องกลับบ้าน']);
const originalFetch=globalThis.fetch,nav=Object.getOwnPropertyDescriptor(globalThis,'navigator');
try {
  Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
  globalThis.fetch=async(url,opts)=>{
    assert.equal(url,'https://fixture.invalid/translate');
    return Response.json({model:'gtx-web',translations:JSON.parse(opts.body).items.map(()=> 'ไม่')});
  };
  const box=(b,i)=>({...b,id:String(i),xmin:50,xmax:350,ymin:20+i*220,ymax:140+i*220});
  const run=(sourceLang,missing,ready=[],previousTurn)=>translatePageOffline(null,{sourceLang,tone:'natural',mode:'fast',
    decodedImage:{naturalWidth:400,naturalHeight:800},workerUrl:'https://fixture.invalid',resume:{ready,missing},previousTurn});
  for (const [lang,[eat,,,reply]] of Object.entries(examples)) {
    const result=await run(lang,[box(line(reply,''),0)],[],line(eat,'กินข้าวหรือยัง?'));
    assert.equal(result.bubbles[0]?.thai,'ยังไม่ได้กิน',lang+' '+JSON.stringify(result.bubbles));
  }
  const answer=line('No.','');
  const result=await run('en',[box(answer,1),box(answer,3)],[box(q,0),box(line('Are you hungry?','หิวไหม?'),2)]);
  assert.deepEqual(result.bubbles.sort((a,b)=>a.ymin-b.ymin).map(b=>b.thai),['เข้าใจไหม?','ไม่เข้าใจ','หิวไหม?','ไม่หิว']);
  assert.equal((await run('en',[box(answer,0)])).bubbles[0].thai,'ไม่');
  // The provider can itself expand an answer before the local pass.
  const responses=['ได้ยินค่ะ','หิวค่ะ'];
  globalThis.fetch=async(url,opts)=>{
    assert.match(JSON.parse(opts.body).memory,/neighboring turns/);
    return Response.json({model:'context',translations:[responses.shift()]});
  };
  for (const [question,thai,expected] of [['Can you hear me?','ได้ยินไหม?','ได้ยินค่ะ'],['Are you hungry?','หิวไหม?','หิวค่ะ']]) {
    const out=await run('en',[box(line('Yep!',''),0)],[],line(question,thai));
    assert.equal(out.bubbles[0]?.thai,expected);
  }
  assert.equal(responses.length,0);
  const repeated=[];
  globalThis.fetch=async(url,opts)=>{
    repeated.push(...JSON.parse(opts.body).items);
    return Response.json({model:'context',translations:['เข้าใจครับ']});
  };
  const yep=line('Yep!','');
  const expanded=await run('en',[box(yep,1),box(yep,3)],[box(q,0),box(line('Are you hungry?','หิวไหม?'),2)]);
  assert.equal(repeated.length,1);
  assert.deepEqual(expanded.bubbles.map(b=>b.thai),['เข้าใจไหม?','เข้าใจครับ','หิวไหม?','หิว']);
} finally {
  globalThis.fetch=originalFetch;
  if (nav) Object.defineProperty(globalThis,'navigator',nav); else delete globalThis.navigator;
}
console.log('PASS 11 languages: questions, agreement, thanks, auto, guardrails, cross-page replies and repeated phrases');
