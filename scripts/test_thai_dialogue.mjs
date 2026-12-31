import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {polishThaiDialogue, LANG_PRESETS, TONE_PRESETS, lookupSlang} from '../web_app/js/slang.js';
import {fallbackDialogue} from '../web_app/js/genre-guides.js';
import {applySpeakerVoice, assessLine, restoreDialogueSpeakers} from '../web_app/js/scene-language.js';
import {polishSpanishScene} from '../web_app/js/spanish-dialogue.js';
import {ambiguousReading} from '../web_app/js/thai-dialogue.js';
import {alternatives} from '../web_app/js/language-review.js';
import {ruleSuggestion} from '../web_app/js/local-review.js';
import {isValidTranslatedBubble} from '../web_app/js/translation-reliability.js';
import {translateSingleClient} from '../web_app/js/translator-offline.js';

const natural=(original,thai,tone='natural')=>fallbackDialogue(tone,{},original,thai);
for (const original of ['식은 죽 먹기야.', 'そんなの朝飯前だよ。','这简直是小菜一碟。','It’s a piece of cake.',
  'Es pan comido.','É moleza.','Gampang banget, kok.','Dễ như ăn kẹo ấy mà.','C’est du gâteau.',
  'Das ist ein Kinderspiel.','Это проще простого.']) {
  const b={original,thai:'มันเป็นชิ้นส่วนของเค้ก'};
  assert.ok(assessLine(b,{}).notes.length,original);
  assert.equal(natural(original,b.thai),'ง่ายนิดเดียว',original);
  assert.equal(ruleSuggestion(b,{})?.thai,'ง่ายนิดเดียว',original);
  assert.equal(ruleSuggestion({...b,manual:true},{}),undefined);
}
for (const original of ['I ordered a piece of cake.',"It isn't a piece of cake.","It's a piece of cake with berries."])
  assert.equal(natural(original,'เค้กหนึ่งชิ้น'),'เค้กหนึ่งชิ้น');
assert.equal(natural("It's a piece of cake.",'เค้กหนึ่งชิ้น','cooking'),'เค้กหนึ่งชิ้น');
assert.equal(natural('언니, 도와줘!','น้องสาวช่วยฉันด้วย'),'พี่ ช่วยหน่อยสิ');
assert.equal(natural('师兄，别逞强了。','นักเรียนพี่ หยุดเข้มแข็งได้แล้ว','wuxia'),'ศิษย์พี่ อย่าฝืนเลย');
assert.equal(natural('Hold the gate!','ยึดประตู!','hunter'),'ต้านไว้ที่ประตูมิติ!');
assert.equal(natural('회귀한 지 12년.','12 ปีแล้วที่ฉันจากไป','regression'),'ย้อนเวลากลับมาได้ 12 ปีแล้ว');
assert.match(natural('原作の悪役令嬢とは違うわ。','ฉบับแปลแตกต่างจากนางร้าย','villainess'),/ฉัน.*ในต้นฉบับ/);
assert.equal(natural('포 션 까지 가지고','เอายาพิษไป','fantasy'),'เอายาวิเศษไป');
assert.equal(natural('독 포션','ยาพิษ','fantasy'),'ยาพิษ');
assert.equal(natural('선배, 기다려!','ผู้อาวุโสรอสักครู่นะ!'),'รุ่นพี่ รอเดี๋ยวก่อนนะ!');
assert.equal(natural('언니가 말했다','น้องสาวของฉัน'),'น้องสาวของฉัน');
// Synthetic source lines exercise the distinction between a concern and a duty.
const worry = '아니요... 혹시 거칠게 할까 봐요...';
const literal = 'เปล่าค่ะ... แค่เผื่อว่า... จะต้องถูกปฏิบัติแบบรุนแรงน่ะค่ะ...';
const spoken = 'เปล่าค่ะ… แค่กลัวว่าจะโดนทำแรง ๆ น่ะค่ะ…';
for (const llm of [false, true]) {
  assert.equal(polishThaiDialogue(literal,'natural',llm,'auto',worry),spoken);
  assert.equal(polishThaiDialogue(spoken,'natural',llm,'auto',worry),spoken);
}
const stored = {original:worry,thai:literal};
assert.equal(ruleSuggestion(stored,{})?.thai,spoken);
assert.equal(stored.thai,literal);
assert.equal(ruleSuggestion({...stored,manual:true},{}),undefined);
assert.equal(ruleSuggestion(stored,{},[{source:'거칠게',target:'รุนแรง'}]),undefined);
for(const source of ['반드시 거칠게 해야 해요','혹시 거칠게 하지 않을까 봐요','혹시 비가 올까 봐요']) {
  assert.match(natural(source,literal),/จะต้องถูกปฏิบัติแบบรุนแรง/);
}
assert.equal(natural(worry,'“'+literal+'”'),'“'+literal+'”');
assert.equal(natural(worry,literal,'historical'),literal);
assert.equal(natural('그런 뜻이 아니야','มันไม่ใช่ความหมายแบบนั้น'),'ไม่ได้หมายความแบบนั้น');
assert.equal(natural('혹시 시간 좀 있어요?', 'คุณมีเวลาบ้างไหมคะ?'),'คุณพอมีเวลาไหมคะ?');
assert.equal(natural('나한테 왜 이래?', 'ทำไมถึงปฏิบัติต่อฉันแบบนี้?'),'ทำไมถึงทำแบบนี้กับฉัน?');
assert.equal(natural('같이 가고 싶어요', 'ผมมีความต้องการที่จะไปด้วยครับ'),'ผมอยากไปด้วยครับ');
assert.equal(natural('갈 필요가 없어요','ไม่มีความจำเป็นที่จะต้องไปค่ะ'),'ไม่ต้องไปค่ะ');
assert.equal(natural('무슨 뜻이에요?', 'มันมีความหมายว่าอะไรคะ?'),'หมายความว่ายังไงคะ?');
const voice={speakerVoices:[{name:'เอ',voice:'female'}]};
assert.equal(applySpeakerVoice(voice,{speaker:'เอ',thai:spoken}),spoken);
assert.equal(applySpeakerVoice(voice,{speaker:'เอ',thai:'ใช่หรือเปล่าครับ?'}),'ใช่หรือเปล่าคะ?');
assert.equal(applySpeakerVoice(voice,{speaker:'เอ',thai:'เปล่าครับ'}),'เปล่าค่ะ');
const actor={speaker:'เอ',listener:'บี',thai:'ฉันจะไป! คุณรอก่อน'};
const pair={speaker:'เอ',listener:'บี',relation:'พี่น้อง',self:'หนู'};
const series={speakerVoices:[{name:'เอ',age:11},{name:'บี',age:15}],voices:[pair]};
assert.equal(applySpeakerVoice(series,actor),'หนูจะไป! พี่รอก่อน');
assert.equal(applySpeakerVoice(series,actor,[{...pair,address:'พี่บี'}]),'หนูจะไป! พี่บีรอก่อน');
assert.equal(applySpeakerVoice(series,{...actor,listener:'ซี'}),actor.thai);
assert.equal(applySpeakerVoice(series,{...actor,role:'narration'}),actor.thai);
assert.equal(applySpeakerVoice(series,{...actor,thai:'ผมจะร่วง'}),'ผมจะร่วง');
assert.equal(applySpeakerVoice({},actor,[pair]),'หนูจะไป! คุณรอก่อน');
for (const [thai,expected,original] of [
  ['ฉันรักคุณ','หนูรักพี่','Te quiero.'],
  ['คุณรอฉันก่อนนะ','พี่รอหนูก่อนนะ','Espérame.'],
  ['ฉันคิดถึงเธอมาก','หนูคิดถึงพี่มาก','Te extraño mucho.'],
  ['ฉันรักเธอ','หนูรักเธอ','La amo.'],
  ['เธอรอฉันอยู่','เธอรอหนูอยู่','Ella me espera.'],
  ['ขอบคุณนะคุณแม่','ขอบคุณนะคุณแม่'],
  ['ผมจะร่วง! ช่วยตัดผมหน่อย','ผมจะร่วง! ช่วยตัดผมหน่อย'],
  ['รอคุณแม่ก่อน','รอคุณแม่ก่อน'],
  ['“คุณรอฉัน”','“คุณรอฉัน”'],
  ['ฉันรักคุณ','ฉันรักคุณ','«Te quiero»']
]) {
  const line={...actor,original,thai};
  assert.equal(applySpeakerVoice(series,line),expected,thai);
  assert.equal(applySpeakerVoice(series,{...line,thai:expected}),expected,'repeat '+thai);
}
const box={original:'¿DÓNDE ESTÁS?',xmin:30,xmax:130,ymin:100,ymax:150};
const oldBox={...box,...actor};
const fresh={...box,original:'¿Dónde  estás?',xmin:36};
restoreDialogueSpeakers([fresh],[oldBox]);
assert.equal(fresh.speaker,actor.speaker);
assert.equal(fresh.listener,actor.listener);
assert.equal(fresh.thai,undefined);
for(const extra of [{manual:true},{original:'Otra cosa'},{ymin:151,ymax:201},{speaker:'ซี'},{role:'narration'}]) {
  const b={...box,...extra};
  restoreDialogueSpeakers([b],[oldBox]);
  assert.deepEqual(b,{...box,...extra});
}
const ambiguous={...box};
restoreDialogueSpeakers([ambiguous],[oldBox,{...oldBox,speaker:'ซี'}]);
restoreDialogueSpeakers([ambiguous,{...box}],[oldBox]);
assert.deepEqual(ambiguous,box);
for (const [source,raw,expected=raw] of [
  ['¿DÓNDE ESTÁS?', 'คุณอยู่ที่ไหน?', 'อยู่ไหน?'],
  ['Mamá, ¿qué estás haciendo?', 'แม่ คุณกำลังทำอะไรอยู่?', 'แม่ ทำอะไรอยู่?'],
  ['Mamá, ¿dónde estás?', 'แม่คะ คุณอยู่ที่ไหน?', 'แม่คะ อยู่ไหน?'],
  ['Papá, ¿dónde estás?', 'คุณพ่อ คุณอยู่ที่ไหนครับ?', 'คุณพ่อ อยู่ไหนครับ?'],
  ['Hermana mayor, espera.', 'พี่สาว คุณรอก่อน', 'พี่ รอก่อน'],
  ['¿Me puedes ayudar?', 'คุณสามารถช่วยฉันได้ไหม?', 'ช่วยฉันหน่อยได้ไหม?'],
  ['¿Adónde vas?', 'คุณจะไปไหน?', 'จะไปไหน?'],
  ['¿Qué te pasa?', 'คุณเป็นอะไรไป?', 'เป็นอะไรไป?'],
  ['¡SE ME OLVIDÓ QUE MAMÁ VENÍA HOY!!','ฉันลืมไปว่าฉันเป็นแม่ มาวันนี้เลย!!','ฉันลืมไปว่าแม่จะมาวันนี้เลย!!'],
  ['Olvidé que mi madre viene hoy','ฉันลืมไปว่าแม่ของฉันจะมาวันนี้','ฉันลืมไปว่าแม่จะมาวันนี้'],
  ['Olvidé que soy madre','ฉันลืมไปว่าฉันเป็นแม่'],
  ['Tu madre viene hoy','แม่ของคุณจะมาวันนี้'],
  ['¿Dónde estás tú?', 'คุณอยู่ที่ไหน?'],
  ['¿Dónde está usted?', 'คุณอยู่ที่ไหน?'],
  ['¿Dónde está ella?', 'เธออยู่ที่ไหน?'],
  ['“¿Dónde estás?”','“คุณอยู่ที่ไหน?”']
]) for (const llm of [true,false]) {
  const polish=text=>polishThaiDialogue(text,'natural',llm,'auto',source);
  assert.equal(polish(raw),expected,source);
  assert.equal(polish(expected),expected,'repeat '+source);
}
assert.equal(natural('¿Dónde estás?','คุณอยู่ที่ไหน?','polite'),'คุณอยู่ที่ไหน?');
assert.ok(assessLine({original:'幅 子 まで 全部',thai:'ทุกอย่างจนถึงความกว้าง'},{}).notes.some(n=>n.includes('OCR')));
assert.equal(natural('Lvar biasa!','เลเวลธรรมดา!'),'สุดยอดไปเลย!');
for (const original of ['Fan-tas-tisch!','Ma-gni-fi-que !','¡Mag-ní-fi-co!','Фан-тас-ти-ка !','A-ma-zing!']) {
  assert.equal(natural(original,'แฟนต้าโต๊ะ!'),'สุดยอดไปเลย!');
  assert.ok(assessLine({original,thai:'แฟนต้าโต๊ะ!'},{}).notes.length);
}
assert.equal(natural('A top-secret base!', 'ฐานลับสุดยอด!'),'ฐานลับสุดยอด!');
assert.equal(natural('Hermana, ¡échame una mano!', 'พี่สาวช่วยหน่อยสิ!'),'ช่วยหน่อยสิ!');
for (const original of ['das |','mi ropa y mi','衣服 大 赛 现']) {
  assert.ok(assessLine({original,thai:'อ่านต่อ'},{}).notes.some(n=>n.includes('OCR')));
}
const mixed="ดีใจจัง! You're flying me to the contest!";
assert.ok(!isValidTranslatedBubble({thai:mixed}));
assert.ok(isValidTranslatedBubble({thai:mixed,manual:true}));
assert.ok(isValidTranslatedBubble({thai:'เจอ Mary Jane Watson ได้ 50 XP'}));
assert.ok(assessLine({thai:mixed,original:'¡Vamos!'},{tone:'natural'}).notes.length);
// Accents, clause order and destination must survive comic OCR.
const travelRaw='ฉันมีนัด เลยแวะมาตอนกลับบ้านแต่เช้า';
for (const source of [
  'TENIA UNA CITA, ASI QUE PASE DE CAMINO AL SALIR TEMPRANO.',
  'Tenía una cita, así que al salir temprano pasé de camino.',
  'Tenía una cita, así que salí temprano y pasé de camino.'
]) {
  const thai=natural(source,travelRaw);
  assert.equal(thai,'พอดีมีนัดน่ะ ออกมาเร็วหน่อย ก็เลยแวะมาระหว่างทาง');
  assert.equal(natural(source,thai),thai);
}
for (const source of ['Pasé de camino a casa.', 'Pasé de camino por la mañana.',
  'No pasé de camino al salir temprano.', '¿Pasé de camino al salir temprano?',
  'Ella pasó de camino al salir temprano.', '“Salí temprano.”'])
  assert.equal(natural(source,travelRaw),travelRaw);
assert.equal(natural('Salí temprano.','ฉันออกมาแต่เช้าครับ'),'ออกมาเร็วหน่อยครับ');
const esTurn=(original,thai,extra={})=>({original,thai,...extra});
const fixScene=(lines,prev)=>{polishSpanishScene(lines,'natural',b=>!b.locked,prev); return lines.map(b=>b.thai);};
const visitLines=[esTurn('Tenía una reunión,','ฉันมีการประชุม'), esTurn('así que pasé de camino al salir temprano.','ฉันจึงผ่านมาตอนกลับบ้านแต่เช้า')];
assert.deepEqual(fixScene(visitLines),['พอดีมีประชุมน่ะ','ออกมาเร็วหน่อย ก็เลยแวะมาระหว่างทาง']);
assert.deepEqual(fixScene([esTurn('Tenía una reunión, así que pasé de camino','มีนัดประชุม'),
  esTurn('al salir temprano.','ตอนกลับบ้านแต่เช้า')]),['พอดีมีประชุมน่ะ เลยแวะมาระหว่างทาง','เพราะออกมาเร็วหน่อย']);
const prompt=esTurn('¿Ya has comido?','กินข้าวหรือยัง?');
const short=esTurn('No.','ไม่ใช่ครับ');
assert.deepEqual(fixScene([{...short}],prompt),['ยังไม่ได้กินครับ']);
for (const extra of [{role:'thought'},{role:'sign'},{hidden:true},{manual:true},{locked:true},{confidence:.3},{panelPath:'T'}])
  assert.equal(fixScene([prompt,{...short,...extra}])[1],short.thai);
assert.equal(fixScene([{...prompt,speaker:'A'},{...short,speaker:'A'}])[1],short.thai);
assert.equal(fixScene([prompt,esTurn('Otra frase.',''),{...short}])[2],short.thai);
assert.equal(fixScene([esTurn('¿No te gusta?','ไม่ชอบเหรอ?'),{...short}])[1],short.thai);
const fetch0=globalThis.fetch;
Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
let calls=0;
try {
  globalThis.fetch=async url=>{
    assert.equal(new URL(url).hostname,'translate.googleapis.com');
    return Response.json([[[++calls===1?mixed:'พาฉันบินไปงานประกวด!']]]);
  };
  const result=await translateSingleClient('¡Genial! ¡Me llevas volando al concurso!','es','fantasy',[],'',[],{force:true});
  assert.equal(result,'ดีใจจัง! พาฉันบินไปงานประกวด!');
  assert.equal(calls,2);
  globalThis.fetch=async()=>Response.json([[['นักมายากลถอนคำสาป']]]);
  const source='The mage broke the curse.';
  assert.equal(await translateSingleClient(source,'en','fantasy',[{source:'mage',target:'นักมายากล'}],'',[],{force:true}),'นักมายากลถอนคำสาป');
} finally {globalThis.fetch=fetch0;}
console.log('PASS Thai dialogue, relationship profiles, 11 idiom families, mixed-language repair');

// Replay original synthetic dialogue and raw GTX responses, one per pair.
// Check concrete details, not an exact preferred translation or a fluency score.
const readSample=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const [header,...samples]=readSample('dialogue_samples.txt').trim().split(/\r?\n/u).map(line=>line.split('|'));
const recordings=JSON.parse(readSample('dialogue_gtx.json'));
const detail={
  natural:/ไม่ได้หมายความ/, shonen:/ระวังข้างหลัง/, fantasy:/จอมเวท.*คำสาป/,
  wuxia:/^(?:ศิษย์พี่|พี่ใหญ่).*อย่า/, xianxia:/ยัง.*ไม่/, isekai:/ไม่ใช่โลก/,
  game:/HP/, hunter:/กิลด์.*กำลังเสริม/, court:/ฝ่าบาท.*มาถึง/, school:/อาจารย์.*รอ/,
  shojo:/กลับบ้านด้วยกัน/, drama:/….*ฟัง/, comedy:/ล้อ|แกล้ง/, seinen:/คำสาปยังไม่/,
  horror:/ไม่.*(?:เรา|คนเดียว)/, mystery:/อาจ.*โกหก/, scifi:/ออกซิเจน.*12 นาที/,
  daily:/ไม่ต้อง/, historical:/พรุ่งนี้/, regression:/ชาติก่อน|ชาติที่แล้ว/,
  villainess:/ถอนหมั้น|ยกเลิกการสมรส/, sports:/นาที.*ครึ่งแรก|ครึ่งแรก.*นาที/,
  office:/รายงาน.*พร้อม/, cooking:/ไฟอ่อน/, military:/(?:ห้าม|อย่า)ยิง/,
  medical:/ความดัน.*ลดลงอย่างรวดเร็ว/, bl:/บอก.*(?:ความจริง|ตรง)/, gl:/ชอบ.*มาตลอด/,
  polite:/กรุณารอ/, adult_18:/(?:ห้าม|อย่า)แตะ/
};
assert.deepEqual(Object.keys(TONE_PRESETS).sort(),samples.map(r=>r[0]).sort());
assert.deepEqual(header.slice(1).sort(),Object.keys(LANG_PRESETS).filter(l=>l!=='auto').sort());
let tested=0;
for(const [i,[tone,...lines]] of samples.entries()){
  assert.equal(lines.length,header.length-1);
  for(const [j,original] of lines.entries()){
    const lang=header[j+1], raw=recordings[lang][i];
    const polish=t=>polishThaiDialogue(t,tone,false,'auto',original);
    const thai=polish(raw);
    const label=lang+' '+tone+' '+thai;
    assert.match(thai,detail[tone],label);
    assert.equal(polish(thai),thai,label);
    const expectedNotes=lang==='vi' && tone==='villainess' ? ['ตรวจว่าถอนหมั้นหรือยกเลิกการสมรส'] : [];
    assert.deepEqual(assessLine({original,thai},{tone}).notes,expectedNotes,label);
    if(tone==='adult_18') assert.ok(assessLine({original,thai:'ไม่! แตะตัวฉันเลย!'},{tone}).notes.includes('คำสั่งห้ามอาจหายไป'),label);
    if(tone==='mystery') assert.ok(assessLine({original,thai:'เขาโกหกแน่'},{tone}).notes.includes('ความเป็นไปได้'),label);
    if(/\d/.test(original)) assert.ok(assessLine({original,thai:thai.replace(/\d+/g,'999')},{tone}).notes.includes('จำนวนหรือตัวเลข'),label);
    tested++;
  }
}
for(const tone of Object.keys(TONE_PRESETS)) {
  for(const ai of [false,true]) {
    const polish=t=>polishThaiDialogue(t,tone,ai,'auto','An unrelated line.');
    for(const t of ['ฉันไม่สามารถทำได้ถ้าไม่ได้รับอนุญาต','ไม่น่าเชื่อเลยว่าเขายังอยู่','เขาพูดว่า “มันเป็นไปไม่ได้”',
        'มันเป็นไปไม่ได้ที่จะทำแบบนั้น','รอสักครู่นะคะ','ไม่สามารถรับประกันรายได้','ความดันลดลงอย่างรวดเร็ว'])
      assert.equal(polish(t),t,tone+' '+t);
    assert.equal(polish('ใช่ไหมค่ะ?'),'ใช่ไหมคะ?');
  }
}
assert.equal(lookupSlang('괜찮아?'),'เป็นอะไรไหม?');
assert.equal(lookupSlang('괜찮아'),'ไม่เป็นไรหรอก');
assert.equal(lookupSlang('大丈夫？'),'เป็นอะไรไหม?');
assert.equal(natural('사형을 선고했다.','ตัดสินโทษประหารชีวิต','wuxia'),'ตัดสินโทษประหารชีวิต');
assert.equal(natural('Are you pulling my leg?','คุณดึงขาฉันเหรอ?','medical'),'คุณดึงขาฉันเหรอ?');
assert.equal(natural('Please turn off the light.','กรุณาปิดไฟ','military'),'กรุณาปิดไฟ');
assert.equal(natural('She pulled my leg.','เธอดึงขาฉัน','sports'),'เธอดึงขาฉัน');
assert.equal(natural('Do not fire until I say so.','อย่ายิงจนกว่าผมจะสั่ง','military'),'อย่ายิงจนกว่าผมจะสั่ง');
const old={original:'Are you pulling my leg?',thai:'คุณดึงขาฉันเหรอ?'};
assert.equal(ruleSuggestion(old,{tone:'comedy'})?.thai,'ล้อฉันเล่นเหรอ?');
assert.equal(ruleSuggestion({...old,manual:true},{tone:'comedy'}),undefined);
assert.equal(old.thai,'คุณดึงขาฉันเหรอ?');
console.log('PASS',tested,'recorded language/genre pairs, meaning checks, safety of repeated edits');

// Similar looking clauses must not switch purpose, count or register.
for (const [tone,source,raw,expected] of [
  ['xianxia','We are short of 14 spirit stones.','หินวิญญาณหายไป 14 ก้อน','ยังขาดศิลาวิญญาณอีก 14 ก้อน'],
  ['xianxia','14 spirit stones were stolen.','ศิลาวิญญาณ 14 ก้อนหายไป'],
  ['xianxia','We are short of 14 spirit stones.','ศิลาวิญญาณ 4 ก้อนหายไป'],
  ['xianxia','We are short of 3 stones and 7 spirit stones.','ศิลาวิญญาณ 7 ก้อนหายไป'],
  ['military','Wait for further orders.','รอรับออเดอร์','รอคำสั่ง'],
  ['military','Wait for the food order.','รอรับออเดอร์'],
  ['daily','Wait for orders.','รอรับออเดอร์'],
  ['mystery','There might be 4 keys.','อาจมี4ปุ่ม','อาจมีกุญแจ 4 ดอก'],
  ['mystery','There might be 4 keyboard keys.','อาจมี4ปุ่ม'],
  ['mystery','어쩌면 열쇠가 3개일지도 몰라.','บางทีอาจมีสามปุ่ม','อาจมีกุญแจสามดอก'],
  ['comedy','You must be joking!','คุณต้องล้อเล่นผม!','ล้อผมเล่นใช่ไหมเนี่ย!'],
  ['natural','I said, “You must be joking!”','“คุณต้องล้อเล่นฉัน!”'],
  ['medical',"The fever hasn't dropped yet.",'ไข้ไม่ลด','ไข้ยังไม่ลด'],
  ['drama','Wait…','รอก่อน','รอก่อน…'],
  ['sports',"Don't give up yet!",'อย่ายอมแพ้!','อย่าเพิ่งยอมแพ้!'],
  ['sports',"Don't give up!",'อย่ายอมแพ้!'],
  ['school','Teacher, I have 4 questions.','อาจารย์ ผมมีคำถาม 4 ข้อ'],
  ['historical','The prince arrived.','เจ้าชายมาถึงแล้ว'],
  ['adult_18','I said nothing.','ฉันไม่ได้พูดอะไร']
]){
  const edit=t=>polishThaiDialogue(t,tone,false,'auto',source);
  assert.equal(edit(raw),expected??raw,source);
  assert.equal(edit(edit(raw)),edit(raw),source+' (second pass)');
}

const volume={original:'Bisakah Anda berbicara lebih pelan?',thai:'คุณช่วยพูดเงียบๆ หน่อยได้ไหม?'};
assert.deepEqual(alternatives(volume),['คุณช่วยพูดช้าลงหน่อยได้ไหม?','คุณช่วยพูดเบาลงหน่อยได้ไหม?']);
const royal={original:'Thái tử đã hủy hôn.',thai:'องค์รัชทายาท ทรงยกเลิกการอภิเษกสมรส'};
assert.ok(alternatives(royal).includes('องค์รัชทายาท ทรงถอนหมั้น'));
for (const bubble of [volume,royal]) {
  assert.ok(assessLine(bubble,{}).notes.length>0);
  assert.equal(ruleSuggestion(bubble,{}),undefined);
  assert.deepEqual(alternatives({...bubble,manual:true}),[]);
}

// Score the second, independent collection of inputs with the original probes.
// Ambiguous lines stay visible in the results, even when the editor suggests a fix.
const {execFileSync}=await import('node:child_process');
const {fileURLToPath}=await import('node:url');
const challenge=execFileSync(process.execPath,['scripts/score_dialogue.mjs','web_app','scripts/dialogue_challenge_gtx.json'],{
  cwd:fileURLToPath(new URL('../',import.meta.url)), encoding:'utf8'
}).trim().split('\n').map(row=>JSON.parse(row));
assert.equal(challenge.length,330);
assert.ok(challenge.filter(r=>!r.pass).length<=2);
for(const row of challenge) {
  const {tone,original,thai,pass}=row;
  if (!pass) {
    assert.ok(ambiguousReading(original,thai),original);
    assert.ok(alternatives(row).length>0);
  }
  assert.equal(polishThaiDialogue(thai,tone,false,'auto',original),thai,original);
}
console.log('PASS recorded challenge replay and second-pass stability',challenge.filter(r=>r.pass).length,'of',challenge.length,'match detail probes');
await import('./test_conversation.mjs');
