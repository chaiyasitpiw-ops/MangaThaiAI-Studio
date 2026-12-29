// Read-only evaluation on public data. No chapter uploads, account access or private library data.
import {translatePageOffline} from '../web_app/js/translator-offline.js';
import {LANG_PRESETS,TONE_PRESETS} from '../web_app/js/slang.js';
import {assessLine} from '../web_app/js/scene-language.js';
import {setTimeout as wait} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
const workerUrl='https://mangathai-x-worker.chaiyasit120354.workers.dev';
const health=await (await fetch(workerUrl+'/health',{signal:AbortSignal.timeout(15000)})).json();
console.log('HEALTH',health.version,health.aiConfigured);
const rows={
  kr:['선배, 잠깐만 기다려 주세요!','언니, 나 좀 도와줘.','식은 죽 먹기야.','내가 널 구한 게 아니라 네가 날 구했어.','아직 3분 남았어. 포기하지 마!'],
  jp:['先輩、ちょっと待ってください！','お姉ちゃん、手伝って！','そんなの朝飯前だよ。','僕が君を助けたんじゃない。君が僕を助けたんだ。','まだ3分ある。諦めるな！'],
  cn:['师兄，请等一下！','姐姐，帮帮我吧。','这简直是小菜一碟。','不是我救了你，是你救了我。','还有3分钟，别放弃！'],
  en:['Professor, could you wait a moment?','Sis, give me a hand!','It’s a piece of cake.','I didn’t save you. You saved me.','We still have 3 minutes. Don’t give up!'],
  es:['Profesora, ¿puede esperar un momento?','Hermana, ¡échame una mano!','Es pan comido.','No fui yo quien te salvó. Tú me salvaste.','¡Aún quedan 3 minutos! ¡No te rindas!'],
  pt:['Professor, pode esperar um pouco?','Mana, me dá uma mão!','É moleza.','Não fui eu que te salvei. Foi você que me salvou.','Ainda temos 3 minutos. Não desista!'],
  id:['Pak Guru, bisa tunggu sebentar?','Kak, tolong bantu aku!','Gampang banget, kok.','Bukan aku yang menyelamatkanmu. Kamu yang menyelamatkanku.','Masih ada 3 menit. Jangan menyerah!'],
  vi:['Thưa thầy, thầy đợi em một chút được không ạ?','Chị ơi, giúp em với!','Dễ như ăn kẹo ấy mà.','Không phải em cứu anh. Chính anh đã cứu em.','Vẫn còn 3 phút. Đừng bỏ cuộc!'],
  fr:['Madame la professeure, pourriez-vous patienter un instant ?','Grande sœur, donne-moi un coup de main !','C’est du gâteau.','Ce n’est pas moi qui t’ai sauvé. C’est toi qui m’as sauvé.','Il reste encore 3 minutes. Ne baisse pas les bras !'],
  de:['Herr Professor, könnten Sie kurz warten?','Schwesterherz, hilf mir bitte!','Das ist ein Kinderspiel.','Ich habe dich nicht gerettet. Du hast mich gerettet.','Wir haben noch 3 Minuten. Gib nicht auf!'],
  ru:['Профессор, подождите, пожалуйста!','Сестрёнка, помоги мне!','Это проще простого.','Не я тебя спас. Это ты меня спас.','Осталось ещё 3 минуты. Не сдавайся!']
};
assert.deepEqual(Object.keys(rows).sort(),Object.keys(LANG_PRESETS).filter(k=>k!=='auto').sort());
const realFetch=globalThis.fetch;
let models=new Set(), codes=[];
globalThis.fetch=async(url,opt)=>{
  const response=await realFetch(url,opt);
  codes.push(response.status);
  if (String(url).startsWith('https://translate.googleapis.com/')) models.add('client-gtx');
  if (url===workerUrl+'/translate') {
    const body=JSON.parse(opt.body);
    assert.equal(body.webPageText,true);
    const result=await response.clone().json().catch(()=>({}));
    if(result.model) models.add(result.model);
  }
  return response;
};
async function evaluate(lang,items,kind='DIALOGUE',tone='natural'){
  const missing=items.map((original,i)=>({id:String(i),original,xmin:100,xmax:900,ymin:10+i*50,ymax:50+i*50,role:'speech'}));
  let result;
  for(let attempt=0;attempt<3;attempt++){
    models=new Set();codes=[];
    try{
      result=await translatePageOffline(null,{sourceLang:lang,tone,workerUrl,economy:true,force:true,reuseText:true,
        decodedImage:{naturalWidth:800,naturalHeight:1600},resume:{ready:[],missing:structuredClone(missing)}});
      break;
    }catch(e){
      const delay=Math.max(30*(attempt+1),Number(e.retryAfter)||0);
      if(e.status!==429||attempt===2||delay>120) throw e;
      console.log('WAIT',lang,delay);
      await wait(delay*1000);
    }
  }
  const output=missing.map(b=>{
    const row=result.bubbles.find(t=>t.id===b.id);
    return [b.original,row?.thai || '',row ? assessLine(row,{tone}).notes : ['missing']];
  });
  console.log(kind,JSON.stringify({lang,tone,models:[...models],codes,output}));
  await wait(1800);
  return output.filter(x=>x[1]).length;
}
if(process.argv[2]==='styles'){
 const scenes=JSON.parse(readFileSync('scripts/qa_styles.json','utf8'));
 assert.deepEqual(scenes.map(s=>s[0]).sort(),Object.keys(TONE_PRESETS).sort());
 let total=0;
 for (const [tone,lang,items] of scenes) total+=await evaluate(lang,items,'STYLE',tone);
 console.log('STYLES',total,scenes.length);
 assert.equal(total,scenes.length*2);
}else if(process.argv[2]==='site'){
 const site=JSON.parse(readFileSync('results/public.json','utf8'));
 for (const {lang,items} of site) if(items.length) await evaluate(lang,items,'COMIC','fantasy');
 assert.equal(site.length,11);
 await evaluate('en',["Carrot! You're so cute to have thought of bringing me to the Contest!","You even thought of bringing a potion, my clothes, and my hat..."],'JOINED','fantasy');
 await evaluate('en',["This test is a piece of cake.","I ordered a piece of cake.","It's a piece of cake."],'CONTROL','natural');
}else{
 let total=0;
 for (const [lang,items] of Object.entries(rows)) {
   try { total+=await evaluate(lang,items); }
   catch(e){console.log('FAILED',lang,codes,e.message); if(e.status===429) break;}
 }

 console.log('COVERAGE',total,'of',55);
 assert.equal(total,55);
}
