import { spanishTravel } from './spanish-dialogue.js';

// A match must cover the whole utterance. Never replace a noun in a longer
// sentence (ordering cake, negating an idiom, or quoting someone else).
const easy = [
  /^(?:이건\s*|그건\s*)?식은\s*죽\s*먹기(?:야|지|예요|다|입니다)?$/u,
  /^(?:そんなの|こんなの|それくらい)?朝飯前(?:だよ|だ|です|さ)?$/u,
  /^(?:这|這|那)?(?:简直|簡直)?(?:是|只是|就是)?小菜一碟$/u,
  /^(?:it['’]s|it is|that['’]s|that is|this is) a piece of cake$/iu,
  /^(?:esto |eso )?es pan comido$/iu,
  /^(?:isso )?é (?:uma )?moleza$/iu,
  /^(?:gampang banget|mudah sekali)(?:,? kok)?$/iu,
  /^dễ như ăn kẹo(?: ấy mà)?$/iu,
  /^c['’]est du gâteau$/iu,
  /^(?:das|es) ist ein kinderspiel$/iu,
  /^(?:это )?проще простого$/iu
];
const clean = s => s.normalize('NFKC').trim().replace(/[.!。…]+$/u,'').trim().replace(/\s+/gu,' ');
function easyReading(source, tone) {
  if (tone==='cooking') return false;
  const phrase=clean(source).replace(/(?<=[\p{Script=Han}ぁ-ん]) (?=[\p{Script=Han}ぁ-ん])/gu,'');
  return easy.some(pattern=>pattern.test(phrase));
}

// In comics a single exclamation is often hyphenated for emphasis.
// Only join syllables if the entire bubble is a known interjection.
function emphaticPraise(source) {
  if (!/^¡?[\p{L}\p{M}]+(?:\s*[-‐‑]\s*[\p{L}\p{M}]+)+\s*[!！]+$/u.test(source)) return false;
  const word=source.toLowerCase().replace(/[¡!！\s‐‑-]/gu,'');
  return /^(?:fantastic|fantastisch|fantástico|fantástica|fantastique|magnifique|magnífico|magnífica|фантастика|потрясающе|increíble|incrível|amazing|awesome|wunderbar|brilliant|excellent|merveilleux|incroyable|прекрасно|luarbiasa|tuyệtvời)$/u.test(word);
}

// Latin names, equipment codes and acronyms can coexist with Thai text.
export function hasForeignSentence(thai='') {
  const spans=String(thai).match(/\p{Script=Latin}+(?:['’\-]\p{Script=Latin}+)*(?:[ ,]+\p{Script=Latin}+(?:['’\-]\p{Script=Latin}+)*){2,}/gu) || [];
  return spans.some(span=>{
    const words=span.split(/[ ,]+/);
    return words.filter(w=>/^\p{Ll}/u.test(w)).length>=2 &&
      (words.length>=4 || /^(?:i|you|he|she|we|they|it|je|tu|ich|wir|yo|ella|eu|você|aku|saya|tôi|bạn)\b/iu.test(span));
  });
}
const sibling=/^(?:언니|누나|형|오빠)(?:[!,，\s]|$)|^(?:お姉ちゃん|お兄ちゃん|姐姐|哥哥|kak\b|chị ơi|anh ơi)/iu;
const senior=/^(?:선배(?:님)?|先輩)\s*[,，、!\s]/u;
const sect=/^[师師]\s*兄(?:[，,、！!\s]|$)/u;
const wrongSect=/^(?:นักเรียนพี่|พี่ชาย(?:อาวุโส)?|รุ่นพี่|พี่ศิษย์)/u;
const potion=/포\s*션|魔\s*[藥药]|\b(?:potion|poción|poção|zaubertrank)\b|зелье/iu;
const magic=['fantasy','isekai','game','xianxia','hunter'];
const fantasyItem=(src,tone)=>magic.includes(tone) && potion.test(src) && !/poison|toxic|veneno|gifttrank|독|毒|ядов/iu.test(src);
// Preserve the punctuation of standalone sound effects and short interjections.
const dialoguePauses = text => !/[ก-๙](?:\.{3,}|…)\s*[ก-๙]/u.test(text) ? text : text.replace(/(?<=[ก-๙])\s*\.{3,}/gu,'…').replace(/…(?=[ก-๙])/gu,'… ');

// In conversation -(으)ㄹ까 봐 is a concern or precaution, not an obligation.
// Match both the source construction and its Thai rendering. Leave quoted
// speech, names, negative clauses and deliberate formal registers alone.
export function spokenKorean(source, thai, tone='natural') {
  if (!/[가-힣]/u.test(source) || !thai || /["“”「」]/u.test(thai) ||
      ['historical','court','medical','military','wuxia','xianxia'].includes(tone)) return thai;
  const s=source.normalize('NFC').replace(/[\s.…。]/gu,'');
  let out=thai;
  if (/(?:까(?:봐|바|보)|혹시|만약)/u.test(s) &&
      !/(?:않|못|안하|말아|야(?:해|하|되)|반드시)/u.test(s)) {
    // Keep the recipient implicit when no subject appears in the original.
    if (/(?:거칠|거친|세게|과격|심하게|난폭|험하|격하게)/u.test(s)) {
      out=out.replace(/((?:แค่)?(?:เผื่อ(?:ว่า)?|กลัวว่า|กังวลว่า|คิดว่า))(?:\s*(?:\.{3,}|…+))?\s*(?:จะต้อง|จะ|ต้อง|อาจจะ)?ถูกปฏิบัติ(?:ด้วยความ|แบบ|อย่าง)?รุนแรง(?=น่ะ|นะ|ค่ะ|ครับ|[.!?…\s]|$)/gu,
        (_,lead)=>lead.includes('เผื่อ') && /까봐/u.test(s)
          ? lead.replace(/เผื่อ(?:ว่า)?$/u,'กลัวว่า')+'จะโดนทำแรง ๆ'
          : lead+(/คิดว่า$/u.test(lead)?'อาจจะ':'จะ')+'โดนทำแรง ๆ');
    }
    out=out.replace(/(?:เพียง)?เพื่อในกรณีที่(?=.{2})/u,'เผื่อว่า')
      .replace(/แค่ในกรณีที่(?=.{2})/u,'แค่เผื่อว่า')
      .replace(/(?:มีความกังวลว่า|รู้สึกกังวลว่า)/u,'กังวลว่า');
  }
  // Common Korean sentence endings that a literal translator expands
  // into formal nominal phrases. Retain explicit pronouns and particles.
  if (/고싶(?:어|다|었|은|지)/u.test(s) && !/싶지않|싶지못/u.test(s))
    out=out.replace(/มีความต้องการที่จะ(?=[ก-๙])/gu,'อยาก').replace(/ต้องการที่จะ(?=[ก-๙])/gu,'อยาก');
  if (/필요(?:가|는)?없|지않아도(?:돼|되)/u.test(s))
    out=out.replace(/ไม่มีความจำเป็นที่จะต้อง|ไม่จำเป็นที่จะต้อง/gu,'ไม่ต้อง');
  if (/수(?:가|는)?있/u.test(s))
    out=out.replace(/(?<!ไม่)มีความสามารถที่จะ([ก-๙]{1,14})ได้(?=ไหม|คะ|ค่ะ|ครับ|[?!… ]|$)/gu,'$1ได้');
  if (/^혹시(?:라도)?(?:지금)?시간(?:이|좀)?있/u.test(s))
    out=out.replace(/^(?:บางที)?(คุณ)?มีเวลา(?:บ้าง)?(?:หรือไม่|ไหม)(?=คะ|ครับ|[?？]|$)/u,'$1พอมีเวลาไหม');
  if (/^(?:그건|그게|이건)?(?:제가|내가|저는|나는)?그런(?:뜻|의미)(?:이|은)?아니/u.test(s))
    out=out.replace(/^(ฉัน|ผม|หนู|เรา)?(?:มัน)?ไม่ใช่ความหมาย(?:แบบ|อย่าง)?นั้น/u,'$1ไม่ได้หมายความแบบนั้น');
  if (/^그(?:게|건)?아니라/u.test(s))
    out=out.replace(/^มันไม่ใช่อย่างนั้น(?=\.{3}|…|[ ,]|$)/u,'ไม่ใช่แบบนั้น');
  if (/^(?:아니(?:요|에요|예요)?[,，]?)?(?:그냥)?혹시나?해서(?:요)?[!！]?$/u.test(s))
    out=out.replace(/(?:แค่|เพียง)?(?:ในกรณีที่|เผื่อในกรณีที่)(?=(?:น่ะ|นะ|ค่ะ|ครับ|[.!…\s])*$)/u,'แค่เผื่อไว้');
  if (/^(?:나|저)?(?:한테|에게)?왜(?:이래|이러|그러|그래)/u.test(s))
    out=out.replace(/^ทำไมถึงปฏิบัติต่อ(ฉัน|ผม|หนู|เรา)(?:แบบ|อย่าง)นี้/u,'ทำไมถึงทำแบบนี้กับ$1');
  if (/^무슨(?:말|소리|뜻)/u.test(s))
    out=out.replace(/^(?:มัน|นี่|นั่น)?(?:มี)?ความหมาย(?:ว่า)?อะไร(?=คะ|ครับ|[?？]|$)/u,'หมายความว่ายังไง');
  if (/^(?:저|나)?(?:는|도)?잘모르겠/u.test(s))
    out=out.replace(/ไม่ทราบเป็นอย่างดี|ไม่รู้เป็นอย่างดี/u,'ไม่ค่อยแน่ใจ');
  return dialoguePauses(out.replace(/แรง ๆ(?=น่ะ|นะ|ค่ะ|ครับ)/gu,'แรง ๆ '));
}


export const notYet = /\bnot yet\b|\b(?:have|has|had)(?:n['’]t| not)\b.*\byet\b|ещ[её] не|(?:todavía|aún) no|ainda não|\bbelum\b|chưa|pas encore|noch nicht|还没|還沒|まだ.{0,15}(?:ない|ません)|아직.{0,12}(?:안|못|않)/iu;

// Guard repairs by the meaning of the source and the shape of the Thai
// rendering. Keep names, quotes, alternate readings and extra clauses intact.
const denial = /^(?:그런\s*(?:뜻|의미)(?:이|은)?\s*아니(?:야|에요|다)|そういう意味じゃないよ?|我不是那[个個]意思|that['’]s not what i meant|no quise decir eso|não foi isso que eu quis dizer|bukan itu maksudku|ý tôi không phải vậy|ce n['’]est pas ce que je voulais dire|so habe ich das nicht gemeint|я не это имел в виду)$/iu;
const teasing = /^(?:are you pulling my leg|¿?me tomas el pelo|willst du mich auf den arm nehmen|(?:지금\s*)?나\s*놀리는\s*거야|からかってるの|你在逗我[吗嗎]|tu te moques de moi|ты надо мной шутишь)\s*[?？!]*$/iu;
const invitation = /^(?:一緒に|いっしょに)(?:家に)?帰らない[?？]$/u;
const martialAddress = /^(?:[师師]兄|사형(?:님)?|兄弟子|sư huynh|senior (?:disciple|brother)|kakak seperguruan)\s*[,、!]/iu;
const noStrain = /(?:[别別]逞[强強]|무리하지\s*마|無理をしないで|don['’]t push yourself|jangan memaksakan diri|đừng cố quá)/iu;
const spellcaster = /마법사|魔法使い|魔法[师師]|\b(?:wizard|mage|mago|magier|penyihir)\b|pháp sư|(?:^|\s)маг(?:\s|$)/iu;
const pastLife = /전생|前世|previous life|vida (?:anterior|passada)|kehidupan sebelumnya|kiếp trước|vie précédente|früheren leben|прошлой жизни/iu;
const engagement = /약혼|婚[约約]|engagement|compromiso|noivado|pertunangan|hủy hôn|fiançailles|verlobung|помолвк/iu;

// Shared short-dialogue repairs. Match Thai clauses, preserving the speaker,
// and require evidence from the source for a change of meaning or register.
const rush = /서두르|천천히|急が|着急|著急|\b(?:rush|hurry|pressa|beeilen|presser|apresures)\b|terburu|vội|тороп/iu;
const giveUp = /포기|諦め|放[弃棄]|give up|rindas|desist|menyerah|bỏ cuộc|abandonne|gib .+ auf|сдавай/iu;
const notNow = /아직|まだ|先[别別]|yet\b|todavía|ainda|dulu\b|đừng vội|encore\b|noch nicht|пока/iu;
const guild = /길드|ギルド|公[会會]|guild|gremio|bang hội|gilden?|гильди/iu;
const monarch = /^(?:폐하|陛下|your majesty|¡?majestade?|yang mulia|bệ hạ|votre majesté|majestät|ваше величество)(?:[,、!\s]|$)/iu;
const masterAddress = /^(?:사부(?:님)?|師匠|[師师]父|master|maestro|mestre|guru|sư phụ|maître|meister|учитель)[,、!\s]/iu;
const crown = /황태자|皇太子|太子|crown prince|príncipe (?:heredero|herdeiro)|putra mahkota|thái tử|prince héritier|kronprinz|наследный принц/iu;
const stones = /영석|霊石|[灵靈]石|spirit stones?|piedras? espirituales?|pedras? espirituais|batu roh|linh thạch|pierres? spirituelles?|geisterstein|духовных камн/iu;

// A count can denote stock, a deficit or stolen property. Rewrite only an
// explicit deficit, retaining the number, classifier and optional subject.
const deficit = /부족|足りな|还差|還差|short of|faltan|faltam|kekurangan|còn thiếu|il manque|fehlen|не хватает/iu;
const actualLoss = /잃어|분실|盗|失く|丟|丢|stolen|lost|perdid|hilang|mất|perdu|verloren|пропал/iu;
const teacher = /^(?:선생님|先生|老师|老師|teacher|prof(?:e|essor|esor)?|(?:pak|bu) guru|thưa (?:cô|thầy)|madame|monsieur|frau lehrerin|herr lehrer|учитель)[,、!\s]/iu;
const command = /명령|命令|待命|\borders?\b|órdenes|ordens|perintah|chờ lệnh|ordres|befehl|приказ/iu;
const orderGoods = /주문|注文|订购|訂購|purchase|food|meal|customer|restaurant|delivery|package|shop|dinner|pedido|pesanan|đặt hàng|commande|bestellung|заказ/iu;
const doorKey = /열쇠|鍵|钥匙|鑰匙|\bkeys?\b|llaves?|chaves?|\bkunci\b|chìa khóa|clés?|schlüssel|ключ/iu;
const schoolQuestion = /질문|質問|[问問][题題]|question|pregunta|pergunta|pertanyaan|câu hỏi|frage|вопрос/iu;
const simpleQuestion = /^(?:ท่าน|อาจารย์|ครู|มาดาม|คุณผู้หญิง|นายท่าน|ศาสตราจารย์)(?:ครับ|คะ|ค่ะ)?[ ,]*(?:ผม|ฉัน|หนู|ดิฉัน)?(?:มีคำถาม|มีข้อสงสัย)(?:ครับ|ค่ะ|คะ)?[.!]?$/u;
const noConsent = /싫다고|嫌だって|我[说說]了不要|\bi said no\b|he dicho que no\b|disse não\b|bilang tidak\b|đã nói không|dit non\b|nein gesagt|сказала? нет/iu;

function preciseTerms(s,t,tone) {
  if (tone==='xianxia' && stones.test(s)) {
    t=t.replace(/(?:หิน|ศิลา)(?:แห่ง)?(?:จิตวิญญาณ|ผี|ภูต|วิญญาณ|ทางจิตวิญญาณ)/gu,'ศิลาวิญญาณ');
    const qty=s.match(/\d+/gu);
    if (deficit.test(s) && !actualLoss.test(s) && qty?.length===1 && !/[?？]/u.test(s)) {
      const qtyMatch=t.match(/^(เรา|ฉัน|ผม|ข้า)?(?:มี|ยังมี|ยังเหลือ|เหลือ)?ศิลาวิญญาณ\s*(หายไป|ไม่เพียงพอ|ไม่พอ|ขาด|อีก)?\s*(\d+)\s*(ก้อน|ชิ้น|เม็ด|อัน)?\s*((?:ที่)?หายไป|ขาดไป)?([.!…]*)$/u);
      if (qtyMatch) {
        const [,speaker='',prefix,n,unit='ก้อน',suffix,end]=qtyMatch;
        if (n===qty[0] && (prefix || suffix))
          t=speaker+'ยังขาดศิลาวิญญาณอีก '+n+' '+unit+end;
      }
    }
  }
  if (tone==='school' && teacher.test(s) && schoolQuestion.test(s) && simpleQuestion.test(t)) {
    const title=/^ครู/u.test(t)?'คุณครู':'อาจารย์';
    // Don't infer who is speaking from a teacher's gender.
    t=title+' ขอถามหน่อยได้ไหม';
  }
  if (tone==='military' && command.test(s) && !orderGoods.test(s) && !/[?？]/u.test(s)) {
    t=t.replace(/^(?:ยืนเคียงข้าง|สแตนด์บาย|(?:เตรียม)?รอ(?:รับ|คอย)?|เตรียมพร้อม(?:สำหรับ|รอ)?)(?:ออเดอร์|คำสั่งซื้อ|คำสั่ง)(?:ได้เลย|อยู่นะคะ|อยู่ครับ)?[.]*$/u,'รอคำสั่ง')
      .replace(/รอ(?:รับ|คอย)?(?:ออเดอร์|คำสั่งซื้อ)(?=$|[ .!])/gu,'รอคำสั่ง')
      .replace(/^รอจนกว่า(?:คุณ)?จะได้รับคำสั่งซื้อ(?=[.!…]|$)/u,'รอจนกว่าจะได้รับคำสั่ง');
    if (/原地待命|stay put and await orders/iu.test(s))
      t=t.replace(/^พักไว้(?=[.!…]|$)/u,'รอคำสั่งอยู่ที่เดิม');
  }
  if (tone==='mystery' && doorKey.test(s) && !/keyboard|piano|button|키보드|ボタン|按[键鍵]|touche|taste|tecla|кнопк|แป้นพิมพ์/iu.test(s)) {
    // Thai puts the classifier after the quantity. Don't change the quantity
    // or interpret a control on a keyboard as a physical door key.
    if (/có thể|might|vielleicht|quizá|talvez|может быть/iu.test(s))
      t=t.replace(/^สามารถมีได้(?=\s*\d+\s*ปุ่ม)/u,'อาจมี');
    t=t.replace(/((?:อาจ(?:จะ)?|คง|น่าจะ)มี)\s*([0-9๐-๙]+|หนึ่ง|สอง|สาม|สี่|ห้า|หลาย)\s*(?:ปุ่ม|คีย์|กุญแจ)(?=$|[.!?…])/u,
      (_,modal,n)=>modal+'กุญแจ'+(/[0-9๐-๙]/u.test(n)?' '+n+' ':n)+'ดอก')
      .replace(/^บางทีอาจมี(?=กุญแจ)/u,'อาจมี');
  }
  if (tone==='adult_18' && noConsent.test(s) && !/[?？]/u.test(s))
    t=t.replace(/^(?:หยุด(?:มัน)?|พอได้แล้ว|พอ)[.! ]+(ฉัน|ผม|เรา|หนู)?บอก(?:แล้ว)?ว่า(?:ฉัน|ผม|เรา|หนู)?ไม่(?:ชอบ|ต้องการ|เอา|แล้ว)?[!！.]*$/u,'หยุด! $1บอกแล้วว่าไม่เอา!');
  return t;
}

function phrasing(source,t,tone) {
  if (!/[ก-๙]/u.test(t) || /[\r\n]/u.test(t)) return t;
  const s=source.normalize('NFKC').trim();
  if (['drama','horror','shojo','bl','gl','adult_18','seinen'].includes(tone)
      && /\.{3,}$/u.test(s) && /[ก-ฮ]\S*[ก-๙]\.?$/u.test(t) && !/(?:มก|กก|ซม|มม|มล|ชม|ดร)\.$/u.test(t))
    t=t.replace(/\.?$/u,'…');
  if (giveUp.test(s) && notNow.test(s))
    t=t.replace(/^((?:ได้โปรด|โปรด)?อย่า)(ยอมแพ้|ถอดใจ|ล้มเลิก)(?:ซะ)?(?=เลย|นะ|[.!！…]|$)/u,'$1เพิ่ง$2');
  if (rush.test(s))
    t=t.replace(/^(ไม่จำเป็น(?:ที่จะ|ที่)?ต้อง|ไม่มีความจำเป็น(?:ที่จะ|ที่)?ต้อง)(?:เร่งรีบ|รีบร้อน|รีบ)(?=นะ|เลย|[.!…]|$)/u,'ไม่ต้องรีบ');
  if (notYet.test(s) && !/[?？]/u.test(s))
    t=t.replace(/^(ไข้|อุณหภูมิ(?:ร่างกาย)?|อาการไข้|อาการปวด|ราคา|น้ำ)(?:ไม่ได้|ไม่)(ลด(?:ลง)?|หาย|ดีขึ้น)(?=$|[.!…])/u,'$1ยังไม่$2');
  if (tone==='regression' && /이번 생|今世|[这這]一?世|this life|esta vida|kehidupan ini|kiếp này|cette vie|diesem leben|этой жизни/iu.test(s))
    t=t.replace(/^(?:ใน)?ชีวิตนี้[, ]*(?=(?:ฉัน|ผม|ข้า|เรา|จะ|ไม่มีวัน|ไม่))/u,'ชาตินี้');
  if (tone==='court' && monarch.test(s)) {
    if (/передумать|reconsider|reconsid|三思|考え直|다시 생각/iu.test(s))
      t=t.replace(/^ข้าพระพุทธเจ้าขอให้ท่านพิจารณาใหม่(?=[.!…]|$)/u,'ฝ่าบาท โปรดทรงพิจารณาอีกครั้ง');
    t=t.replace(/^(?:พระบาทสมเด็จพระเจ้าอยู่หัว|พระองค์ท่าน|ฝ่าพระบาท|พระองค์|ท่านผู้มีเกียรติ|ท่าน)[, ]*(?=ได้โปรด|กรุณา|โปรด|ขอ|ทรง)/u,'ฝ่าบาท ')
      .replace(/^(ฝ่าบาท)[, ]*(?:ได้โปรด|กรุณา|โปรด)\s*(?:ทรง)?(?:ลอง)?(?:พิจารณา(?:การตัดสินใจของพระองค์)?|คิด)(?:ดู)?(?:ใหม่(?:อีกครั้ง)?|อีกครั้ง)(?=[.!！…]|$)/u,'$1 โปรดทรงพิจารณาอีกครั้ง');
  }
  if (['wuxia','xianxia'].includes(tone) && masterAddress.test(s)) {
    t=t.replace(/^(?:คุณครู(?:คะ|ครับ)?|ปรมาจารย์|มาสเตอร์|เจ้านาย|นายท่าน|(?:พระ|ท่าน)?อาจารย์|ครู)[, ]*(?=โปรด|กรุณา|ได้โปรด|ยกโทษ|อภัย|ขอ)/u,'ท่านอาจารย์ ')
      .replace(/^(ท่านอาจารย์ )(?:กรุณา|ได้โปรด|โปรด)?(?:ให้อภัย|ยกโทษให้)(?:แก่)?(?:สาวก|นักเรียน|ลูกศิษย์|ศิษย์)(?:ของ(?:ท่าน|คุณ|ข้าพเจ้า))?(?:ด้วย)?(?=[.!…]|$)/u,'$1โปรดอภัยให้ศิษย์ด้วย');
    if (/弟子|徒[儿兒]|제자|disciple|đệ tử|ученик/iu.test(s))
      t=t.replace(/^ท่านอาจารย์ โปรดยกโทษให้ฉัน(?:ลูกศิษย์|ด้วย)(?=[.!…]|$)/u,'ท่านอาจารย์ โปรดอภัยให้ศิษย์ด้วย');
  }
  if (tone==='hunter' && guild.test(s) && !/สมาคม.*กิลด์|กิลด์.*สมาคม/u.test(t))
    t=t.replace(/(?:ผู้นำ|หัวหน้า|ประธาน)(?:ของ)?(?:สมาคม|กิลด์|กิลด)(?=ได้|ถูก|หาย|มา|ไป|ไม่|สั่ง|กำลัง|[ ,.!…]|$)/gu,'หัวหน้ากิลด์')
      .replace(/กิลด์มาสเตอร์/gu,'หัวหน้ากิลด์');
  if (['villainess','court','historical'].includes(tone) && crown.test(s)) {
    t=t.replace(/^(?:เจ้าชาย(?:ผู้สืบทอด|รัชทายาท|มงกุฎ)|มงกุฎเจ้าชาย|สมเด็จพระบรมโอรสาธิราชฯ?)/u,'องค์รัชทายาท')
      .replace(/^เจ้าชาย(?=ยกเลิกการหมั้น|ถอนหมั้น|ทำลายการหมั้น)/u,'องค์รัชทายาท')
      .replace(/^(องค์รัชทายาท|มกุฎราชกุมาร|รัชทายาท)\s*(?:ทรง|ได้)?(?:ยุติ|ยกเลิก|ทำลาย)การหมั้น(?:หมาย)?/u,'$1ถอนหมั้น');
  }
  if (tone==='fantasy' && /魔力|마력|마나|mana|maná|ma lực|ман[аы]/iu.test(s) &&
      /耗[尽盡]|残っていない|다 떨어|out of|sin maná|sem mana|sudah habis|đã cạn|n['’]ai plus|aufgebraucht|закончилась/iu.test(s))
    t=t.replace(/^ไม่มีเวท(?:ย์)?มนตร์เหลืออีกแล้ว(?=$|[!！.])/u,'พลังเวทหมดแล้ว')
      .replace(/^(?:เวท(?:ย์)?มนตร์|พลังเวทย์)(ของฉัน|ของผม|ของข้า)?(?:หายไป|หมดลง)แล้ว(?=$|[!！.])/u,'พลังเวท$1หมดแล้ว')
      .replace(/^มานา(ของฉัน|ของผม|ของข้า)?กำลังจะหมด(?=$|[!！.])/u,'มานา$1หมดแล้ว');
  if (tone==='medical' && /^まだ熱が/u.test(s))
    t=t.replace(/^ไข้ของฉัน(?=ยังไม่ลด)/u,'ไข้');
  if (['gl','bl','shojo','drama'].includes(tone) && /^ずっと会いたかった[。!…]*$/u.test(s))
    t=t.replace(/^(ฉัน|ผม|เรา)อยากจะพบ(คุณ|เธอ|นาย)เสมอ$/u,'$1อยากเจอ$2มาตลอด');
  if (tone==='comedy' && /jok|kidd|plaisant|brome|brinc|bercanda|농담|冗談|玩笑|đùa|witz|шут/iu.test(s))
    t=t.replace(/^คุณ(?:จะ)?ต้อง(?:กำลัง)?ล้อเล่น(?:กับ)?(ฉัน|ผม|เรา)?(?:อยู่|แน่|ใช่ไหม)?[!?.]*$/u,
      (_,who)=>'ล้อ'+(who||'กัน')+'เล่นใช่ไหมเนี่ย!')
      .replace(/^คุณล้อเล่น[ ,]+ฉันหวังว่า[!?.]*$/u,'ล้อกันเล่นใช่ไหมเนี่ย!');
  if (tone==='horror' && /돌아보|振り向|回[头頭]|look back|atrás|trás|menoleh|quay đầu|retourne|dreh dich|оборачивай/iu.test(s))
    t=t.replace(/^อย่ามองย้อนกลับไป(?=…|\.{3}|!|$)/u,'อย่าหันกลับไปมอง');
  if (tone==='daily' && rush.test(s))
    t=t.replace(/^คุณสามารถทำมันช้า\s*ๆ[.]?$/u,'ค่อย ๆ ทำก็ได้');
  if (/^(?:it['’]s none of your business|none of your business|no es asunto tuyo|não é da sua conta|это не твоё дело)[.!…]*$/iu.test(s))
    t=t.replace(/^(?:มัน|นั่น)?ไม่ใช่ธุรกิจของ(คุณ|เธอ|นาย|แก)(?=$|[.!…])/u,'ไม่ใช่เรื่องของ$1');
  if (tone==='natural')
    t=t.replace(/^มันไม่ใช่เรื่องของ(คุณ|เธอ|นาย|แก)(?=[.!…]|$)/u,'ไม่ใช่เรื่องของ$1');
  if (tone==='office')
    t=t.replace(/เลื่อน(การประชุม|นัด(?:หมาย)?)(?:ไปจนถึง|จนถึง|เป็น)วันพรุ่งนี้/u,'เลื่อน$1ไปพรุ่งนี้');
  if (tone==='cooking' && /꼬집|ひとつまみ|一小撮|pinch|pizca|pitada|sejumput|nhúm|pincée|prise|щепот/iu.test(s))
    t=t.replace(/^(?:เพิ่ม|เติม|ใส่)(เกลือ|น้ำตาล|พริกไทย)(?:เล็กน้อย|นิดหน่อย)(?=[.!]|$)/u,'ใส่$1หนึ่งหยิบมือ');
  return preciseTerms(s,t,tone);
}

// In informal Spanish the verb often identifies the addressee. Thai can
// leave that subject implicit. Keep contrastive tú, usted and reported speech.
function spokenSpanish(source, thai, tone) {
  if (!['natural','daily','school','shojo','romance','comedy','drama','seinen','adult_18','bl','gl'].includes(tone)
      || /[«»]/u.test(source+thai)) return thai;
  const s=source.toLowerCase().replace(/^[¡¿]\s*|[!?…]+$/gu,'').trim();
  if (/(?:^|[^\p{L}])(?:usted(?:es)?|tú|yo|ella|él)(?!\p{L})/u.test(s)) return thai;
  // A parent coming over is the subject, not a statement of the speaker's identity.
  const visit=s.match(/^(?:se me olvid[oó]|olvid[eé]) que (?:mi )?(mamá|papá|madre|padre) (?:ven[ií]a|vendr[aá]|iba a venir|viene) hoy$/u);
  if (visit) {
    const parent=/^m/u.test(visit[1])?'แม่':'พ่อ';
    return thai.replace(/^((?:ฉัน|ผม|หนู)?ลืม(?:ไป)?(?:เลย)?ว่า)\s*(?:(?:ฉัน|ผม|หนู)เป็น)?(แม่|พ่อ)(?:ของ(?:ฉัน|ผม|หนู))?\s*(?:จะ)?มาวันนี้/u,
      (all,lead,word)=>word===parent?lead+parent+'จะมาวันนี้':all);
  }
  const call=s.match(/^(mamá|papá|herman[oa] mayor)(?:[,!] *[¿¡]?| [¿¡]) *(.*)$/u);
  const question=call?call[2]:s;
  let line=thai, prefix='';
  if (call) {
    const title=call[1]==='mamá'?/^(?:คุณ)?แม่/u:call[1]==='papá'?/^(?:คุณ)?พ่อ/u:/^พี่(?:ชาย|สาว)?/u;
    if (!title.test(line)) return thai;
    const name=line.match(title)[0];
    prefix=(name.startsWith('พี่')?'พี่':name)+' ';
    line=line.slice(name.length);
    const particle=line.match(/^(คะ|ครับ|จ๋า|ขา)(?=[ ,])/u)?.[1] || '';
    if (particle) prefix=prefix.trimEnd()+particle+' ';
    line=line.slice(particle.length).replace(/^[ ,]+/u,'');
  }
  const before=line;
  if (/^qu[eé] (?:est[aá]s haciendo|haces)$/u.test(question))
    line=line.replace(/^(?:คุณ|เธอ)?(?:กำลัง)?ทำอะไร(?:อยู่)?(?=$|เหรอ|คะ|ครับ|เนี่ย|[!?…])/u,'ทำอะไรอยู่');
  else if (/^d[oó]nde est[aá]s$/u.test(question))
    line=line.replace(/^(?:คุณ|เธอ)?อยู่(?:ที่)?ไหน/u,'อยู่ไหน');
  else if (/^(?:me puedes ayudar|puedes ayudarme)(?:,? por favor)?$/u.test(question))
    line=line.replace(/^(?:คุณ|เธอ)?(?:สามารถ)?ช่วย(ฉัน|ผม|หนู)?(?:ได้)?(?:ไหม|หรือไม่)/u,'ช่วย$1หน่อยได้ไหม');
  else if (/^(?:a ?d[oó]nde vas|qu[eé] te pasa|me escuchas|me oyes|me entiendes|est[aá]s bien|qu[eé] (?:quieres|dices|piensas|quieres decir))$/u.test(question))
    line=line.replace(/^(?:คุณ|เธอ)(?=จะไป|ไปไหน|ได้ยิน|เข้าใจ|ฟัง|โอเค|สบายดี|เป็นอะไร|ไม่เป็นไร|อยาก|ต้องการ|พูด|คิด|หมายความ)/u,'');
  else if (/^por qu[eé] (?:te|me) /u.test(question))
    line=line.replace(/^(ทำไม)?(?:คุณ|เธอ)(?=ถึง|โอเค|สบายดี|เป็นอะไร|ไม่เป็นไร|อยาก|ต้องการ|พูด|คิด)/u,'$1');
  else if (call && /^(?:espera|esc[uú]chame|puedes |ven )/u.test(question))
    line=line.replace(/^(?:คุณ|เธอ)(?=รอ|ฟัง|ช่วย|มา)/u,'');
  else return thai;
  if (line===before && !(call && /^(?:ทำอะไรอยู่|อยู่ไหน|ช่วย|รอ|ฟัง|มา)/u.test(line))) return thai;
  return prefix+line;
}

export function contextualDialogue(source,thai,tone='natural') {
  if (!source || !thai || /["“”「」『』]/u.test(thai+source)) return thai;
  const s=clean(source);
  let t=spokenSpanish(s,spanishTravel(s,phrasing(source,thai,tone),tone),tone);
  if (notYet.test(s) && !/[?？]/u.test(s) && !/[,，;。!]/u.test(s))
    t=t.replace(/^(ฉัน|ผม|เรา|คุณ|เธอ|เขา|คำสาป)?ไม่ได้(หายไป|กลับมา|เริ่ม|ไป|ออกไป|มาถึง|ตัดสินใจ|บอก)(?=$|[.!…])/u,'$1ยังไม่ได้$2')
      .replace(/^คำสาปยังไม่ได้หายไป$/u,'คำสาปยังไม่หายไป');
  if (denial.test(s)) {
    t=t.replace(/^(?:นั่น|นี่)?ไม่ใช่สิ่งที่(ฉัน|ผม|เรา|หนู|ข้า)หมายถึง(?=$|[.!…]|ค่ะ|ครับ)/u,'$1ไม่ได้หมายความแบบนั้น');
  }
  if (teasing.test(s) && !['sports','medical'].includes(tone)) {
    t=t.replace(/^(?:คุณ)?(?:กำลัง)?(?:ดึงขา|ล้อเล่น|จับแขน)(ฉัน|ผม|เรา|หนู)(?:อยู่)?(เหรอ|ใช่ไหม|หรือเปล่า)/u,'ล้อ$1เล่น$2');
  }
  if (invitation.test(s)) t=t.replace(/^คุณจะไม่กลับบ้านกับ(?:ฉัน|ผม)เหรอ[?？]?$/u,'กลับบ้านด้วยกันไหม?');
  if (martialAddress.test(s) && ['wuxia','xianxia'].includes(tone)) {
    t=t.replace(/^(?:โทษประหารชีวิต|พี่น้องทั้งหลาย|พี่ศิษย์พี่|พี่ใหญ่|พี่ชาย|ลูกศิษย์อาวุโส)[ ,]*(?=อย่า|หยุด|โปรด|ท่าน|ข้า)/u,'ศิษย์พี่ ');
    if (noStrain.test(s)) t=t.replace(/^ศิษย์พี่\s*(?:หยุดดื้อได้แล้ว|อย่า(?:หักโหม|กดดันตัวเอง|พยายาม|ฝืนตัวเอง)(?:จน|มาก)?(?:เกินไป|นะ)?)(?=$|[.!…])/u,'ศิษย์พี่ อย่าฝืนเลย');
  }
  if (tone==='fantasy' && spellcaster.test(s) && /คำสาป|คาถา|เวทมนตร์/u.test(t))
    t=t.replace(/^(?:นักมายากล|นักเวทย์|พ่อมด|แม่มด)(?:ก็|ได้)?(?=ถอน|ทำลาย|ร่าย|แก้)/u,'จอมเวท');
  if (tone==='xianxia' && /突破|돌파|brok(?:e|en) through|đột phá|menembus tahap|durchbruch|прорыв/iu.test(s))
    t=t.replace(/^(ฉัน|ผม|เรา|ข้า)?ยัง(?:ไม่(?:สามารถ)?ทะลุผ่านได้|ไม่ทะลุ(?:เลย)?|ทะลุผ่านไม่ได้|ไม่(?:ได้)?ก้าวหน้าเลย|(?:ไม่มา|มาไม่)ถึงขั้นนี้เลย)(?=$|[.!…])/u,'$1ยังทะลวงขั้นไม่ได้');
  if (tone==='regression' && pastLife.test(s))
    t=t.replace(/(?:ใน)?(?:ชีวิต|ชาติ)ก่อนหน้านี้/u,'ในชาติก่อน');
  if (tone==='villainess' && engagement.test(s))
    t=t.replace(/^(ฉัน|ดิฉัน|ผม|ข้า)?(จะ|กำลัง|ต้องการที่จะ)?(?:ยกเลิก|ยุติ)การหมั้น(?:หมาย)?(?:ของ\1)?(?=$|[.!…])/u,'$1$2ถอนหมั้น')
      .replace(/ต้องการที่จะถอนหมั้น/u,'ต้องการถอนหมั้น');
  if (tone==='polite' && /^(?:โปรด|กรุณา)รอสักครู่\.$/u.test(t)) t=t.slice(0,-1);
  if (tone==='shonen' && /^pass hinter dir auf$/iu.test(s)) t=t.replace(/^ระวังตัวเอง(?=[!！]|$)/u,'ระวังข้างหลัง');
  if (tone==='shonen' && /뒤를|後ろ|身[后後]|watch your back|detrás|atrás|belakang|phía sau|derrière|hinter dir|сзади/iu.test(s))
    t=t.replace(/^ระวัง(?:ข้าง)?หลัง(?:ของ)?คุณ(?=$|[!！])/u,'ระวังข้างหลัง');
  if (tone==='game' && /ฟื้นฟู/u.test(t) && /(?:회복|回復|恢复|恢復|recover|recuper|récupér|regenerier|hồi phục|memulihkan|восстанов)/iu.test(s))
    t=t.replace(/^(?:คุณได้รับการฟื้นฟู (\d+) (HP|MP)|(?:คุณได้)?(?:ฟื้นฟู )?(HP|MP) (?:ฟื้นฟู )?(\d+))$/u,
      (_,a,h,k,b)=>'ฟื้นฟู '+(a||b)+' '+(h||k));
  if (tone==='drama' && /…|\.{3}/u.test(source))
    t=t.replace(/^(ฉัน|ผม|เรา|หนู)แค่(?:… \1)?อยากให้(คุณ|เธอ|นาย)ฟัง(?:\1)?$/u,'$1แค่… อยากให้$2ฟัง')
      .replace(/^เพียงแค่… ฟัง(ฉัน|ผม|เรา)$/u,'แค่… ฟัง$1หน่อย');
  if (tone==='horror')
    t=t.replace(/^เราไม่ใช่คนเดียวที่นี่(?=$|[.…!])/u,'ที่นี่ไม่ได้มีแค่เรา');
  if (tone==='mystery') t=t.replace(/^บางที(เขา|เธอ|มัน|คนร้าย)อาจจะ/u,'$1อาจจะ');
  if (tone==='school' && /^¡?(?:선생님|先生|老[师師]|teacher|profesor|professor|monsieur le professeur|учитель|herr lehrer)[,、! ]/iu.test(s))
    t=t.replace(/^(?:ศาสตราจารย์|อาจารย์)(?:โปรด)?รอสักครู่(?=$|[!！])/u,'อาจารย์ รอเดี๋ยวก่อน');
  if (tone==='sports' && /전반전|前半|上半[场場]/u.test(s))
    t=t.replace(/^(?:เหลือเวลาอีก )?(\d+) นาที(?:ก่อน| )จบครึ่งแรก(?=[!！]|$)/u,'อีก $1 นาทีจะหมดครึ่งแรก');
  if (tone==='scifi' && /산소|酸素|氧[气氣]|oxygen|ox[ií]g[eê]n|oksigen|ôxy|oxygène|sauerstoff|кислород/iu.test(s))
    t=t.replace(/^(?:เหลือเวลา (\d+) นาทีสำหรับออกซิเจน|ออกซิเจน(?:ทิ้งไว้|คงอยู่ต่อไปอีก|ที่เหลืออยู่) (\d+) นาที)(?=$|[.!])/u,
      (_,a,b)=>'เหลือออกซิเจนอีก '+(a||b)+' นาที');
  if (tone==='cooking' && /약불|弱火|小火|low heat|fuego lento|fogo baixo|api kecil|nhỏ lửa|feu doux|schwacher hitze|слабом огне/iu.test(s))
    t=t.replace(/^(?:หลน|ปล่อยให้เคี่ยว)(?:ด้วยไฟอ่อน)?เป็นเวลา (\d+) นาที(?:ด้วยไฟอ่อน)?(?=$|[.!])/u,'เคี่ยวด้วยไฟอ่อน $1 นาที');
  if (tone==='military') {
    if (/^(?:stand by|待命|bereithalten|siaga)(?=[.,!\s]|$)/iu.test(s))
      t=t.replace(/^(?:ยืนเคียงข้าง|สแตนด์บาย)[. ]*(?=อย่ายิง|ห้ามยิง)/u,'รอคำสั่ง ');
    if (/không được nổ súng/iu.test(s)) t=t.replace(/ห้ามเปิดไฟ(?=$|[!！.])/u,'ห้ามยิง');
    if (/^chờ lệnh/iu.test(s)) t=t.replace(/^รอรับออเดอร์[. ]*/u,'รอคำสั่ง ');
  }
  if (/^(?:tell me the truth|dime la verdad|dis-moi la vérité|sag mir die wahrheit|скажи мне правду|katakan yang sebenarnya)$/iu.test(s))
    t=t.replace(/^บอก(ฉัน|ผม|เรา|หนู)ความจริง(?=$|[.!…])/u,'บอกความจริง$1มา');
  if (tone==='daily' && /^(?:걱정하지 마|心配しないで|[别別]担心|don['’]t worry|no te preocupes|não se preocupe|jangan khawatir|đừng lo|ne t['’]inquiète pas|mach dir keine sorgen|не волнуйся)$/iu.test(s))
    t=t.replace(/^ไม่ต้องกังวล\.?$/u,'ไม่ต้องห่วง');
  if (tone==='medical' && /^(?:혈압이|血圧が|血[压壓]正在|blood pressure is)/iu.test(s) && !/내 |제 |私|我|my /iu.test(s))
    t=t.replace(/^ความดัน(โลหิต)?ของฉัน(?=กำลังลด|ลดลง|ตก)/u,'ความดัน$1');
  if (['bl','gl','shojo','drama','adult_18'].includes(tone)) {
    if (/계속|ずっと|一直|all along|siempre|sempre|toujours|immer|всегда|selalu|luôn/iu.test(s)) t=t.replace(/^(ฉัน|ผม|เรา|หนู)ชอบ(เธอ|นาย|คุณ)เสมอ(?=$|[.!…])/u,'$1ชอบ$2มาตลอด');
    if (/^ずっと好きだった(?:よ|んだ)?$/u.test(s)) t=t.replace(/^ฉัน(?:รัก|ชอบ)มันเสมอ$/u,'ชอบมาตลอดเลย');
    if (/^(?:正直に言って|[说說][实實][话話]吧)$/u.test(s)) t=t.replace(/^(?:ด้วยความสัตย์จริง|เอาตรงๆนะ)\.?$/u,'บอกมาตรง ๆ เถอะ');
    if (/^(?:싫어[!., ]*만지지\s*마|嫌だ[。!、 ]*触らないで)$/u.test(s))
      t=t.replace(/^(?:ฉัน)?(?:เกลียด|ไม่ชอบ)มัน[.! ]*อย่าแตะ(?:ต้อง)?มัน[!！]?$/u,'ไม่! อย่าแตะตัว!');
  }
  return t;
}

// Both readings are valid in different scenes. Present them in the editor
// and let the reader choose rather than treating either as an automatic fix.
export function ambiguousReading(source,thai) {
  if (!source || !thai || /["“”「」]/u.test(thai)) return;
  if (/\b(?:berbicara|bicara|berkata)\b/iu.test(source) && /\bpelan\b/iu.test(source)
      && /พูด(?:เงียบ\s*ๆ|เบา|ช้า)/u.test(thai)) {
    const variant=word=>thai.replace(/พูด(?:เงียบ\s*ๆ|เบา|ช้า)(?:ลง)?\s*/u,'พูด'+word+'ลง');
    return {note:'ตรวจว่าให้พูดช้าลงหรือเบาลงตามบริบท',options:[variant('ช้า'),variant('เบา')]};
  }
  if (/hủy hôn/iu.test(source) && /(?:ยกเลิกการ(?:อภิเษก)?สมรส|ถอนหมั้น)/u.test(thai)) {
    const marriage=/รัชทายาท|เจ้าชาย|เจ้าหญิง|อภิเษก/u.test(thai)?'ยกเลิกการอภิเษกสมรส':'ยกเลิกการสมรส';
    const variant=word=>thai.replace(/(?:ยกเลิกการ(?:อภิเษก)?สมรส|ถอนหมั้น)/u,word);
    return {note:'ตรวจว่าถอนหมั้นหรือยกเลิกการสมรส',options:[variant('ถอนหมั้น'),variant(marriage)]};
  }
}

export function dialogueNotes(source='',thai='',tone='natural',manual=false) {
  const notes=[], s=source.trim();
  const choice=!manual && ambiguousReading(s,thai);
  if (choice) notes.push(choice.note);
  if (/นะนะ(?:คะ|ครับ)|ไม่ไม่ได้|!ว่า|ได้น่าที่จะ/u.test(thai)) notes.push('ตรวจคำซ้ำและจุดตัดประโยค');
  if (contextualDialogue(s,thai,tone)!==thai) notes.push('ตรวจความหมายและสำนวนตามบริบท');
  const spoken = spokenKorean(s,thai,tone);
  if (spoken !== thai && spoken !== dialoguePauses(thai))
    notes.push('ตรวจสำนวนเกาหลีที่แปลตรงตัว');
  if (/(?:^|\s)[|_](?:\s|$)|[|_]$|^[A-Z]\s+[A-Z]{2,}\s+\p{Ll}|[赛賽]\s*[现現]$/u.test(s) ||
      /^(?:.*\s)?(?:mi|mon|ma|mes|the|my|your|karena|und|et|and|и)$/iu.test(s) && /\s/u.test(s)) notes.push('ตรวจบรรทัดที่อาจขาดหรือมีเศษ OCR');
  if (emphaticPraise(s) && !/สุดยอด|ยอดเยี่ยม|เยี่ยม|วิเศษ|มหัศจรรย์|งดงาม|แจ๋ว/u.test(thai)) notes.push('ตรวจคำอุทานแยกพยางค์');
  if (hasForeignSentence(thai) || /[가-힣ぁ-ヿ一-龯А-Яа-яЁё]/u.test(thai)) notes.push('มีข้อความภาษาอื่นค้างอยู่');
  if (easyReading(s,tone) && !/ง่าย|กล้วย|หมู|เรื่องเด็ก|สบาย|จิ๊บ|เล็กน้อย|ไม่ยาก/u.test(thai)) notes.push('ตรวจสำนวนที่หมายถึงง่ายมาก');
  if (/幅\s*子(?=\s*(?:まで|を|が|も|の|は))|(?:^|\s)lvar biasa\b|\bramvan(?:ku|mu|nya)?\b/iu.test(s)) notes.push('ตรวจอักษรที่ OCR อาจอ่านผิด');
  if (/\bvolando\b/iu.test(s) && !/บิน|เหาะ|ลอย|เร็ว|รีบ/u.test(thai)) notes.push('ตรวจลักษณะการเคลื่อนที่');
  if (sibling.test(s) && /^น้อง/u.test(thai)) notes.push('ลำดับพี่น้องสลับกัน');
  if (senior.test(s) && /^ผู้อาวุโส/u.test(thai)) notes.push('ตรวจคำเรียกรุ่นพี่');
  if (sect.test(s) && wrongSect.test(thai)) notes.push('ตรวจคำเรียกศิษย์ร่วมสำนัก');
  if (fantasyItem(s,tone) && /ยาพิษ/u.test(thai)) notes.push('ตรวจชนิดของยาวิเศษ');
  if (tone==='hunter' && /^hold the gate[!.]*$/iu.test(s) && /ยึดประตู/u.test(thai)) notes.push('ตรวจคำสั่งตั้งรับ');
  return notes;
}

// Only modify fresh fallback translations. Saved text uses the opt-in review UI.
export function naturalDialogue(source,raw,tone='natural') {
  const s=source.trim(), t=clean(s);
  let out=raw;
  if (!out || !s) return out;
  if (emphaticPraise(s)) return 'สุดยอดไปเลย!';
  if (easyReading(s,tone) && /เค้ก|กินขนม|ไม่ง่ายไปกว่านี้|อาหารเช้า|กินโจ๊ก/u.test(out)) {
    return (['polite','court','office'].includes(tone)?'ทำได้ไม่ยาก':'ง่ายนิดเดียว')+(/[!！]$/u.test(s)?'!':'');
  }
  if (sibling.test(s)) out=out.replace(/^(?:น้อง(?:สาว|ชาย)?|พี่(?:สาว|ชาย))(?=[\s,!]|ช่วย|โปรด|กรุณา)/u,'พี่ ')
    .replace(/^พี่\s*(?:โปรด|กรุณา)?ช่วย(?:ฉัน|ผม)?(?:ด้วย|หน่อย)[.!]?$/u,'พี่ ช่วยหน่อยสิ');
  if (senior.test(s) && !['historical','court'].includes(tone)) {
    out=out.replace(/^ผู้อาวุโส/u,'รุ่นพี่').replace(/^รุ่นพี่\s*(?:กรุณา)?รอสักครู่(?:นะ)?/u,'รุ่นพี่ รอเดี๋ยวก่อนนะ');
  }
  if (['natural','school','daily','shojo','comedy'].includes(tone)) {
    // A sibling label alone does not specify birth order in these languages.
    if (/^(?:sis|hermana|mana|schwesterherz|сестрёнка)[,! ]/iu.test(s) &&
        /help|hand|mano|mão|hilf|помоги/iu.test(s))
      out=out.replace(/^(?:พี่|น้อง)(?:สาว)?(?:คะ)?\s*(?:โปรด)?ช่วย(?:ฉัน)?(?:หน่อย|ด้วย)(?:ค่ะ|สิ)?[.!]?$/u,'ช่วยหน่อยสิ!');
    if (/^grande sœur[,!]/iu.test(s)) out=out.replace(/^พี่ใหญ่(?=ช่วย)/u,'พี่ ');
    if (/^(?:profess?or(?:a)?|herr professor|madame la professeure|профессор|pak guru|thưa thầy)[, ]/iu.test(s)) {
      out=out.replace(/^(?:มาดาม)?(?:ศาสตราจารย์|อาจารย์)(?:คะ)?[, ]*(?:คุณ)?(?:กรุณา|ช่วย)?รอ(?:ฉัน)?(?:อีกหน่อย|สักครู่)(?:ได้ไหม)?[!?]?$/u,'อาจารย์ รอสักครู่ได้ไหม');
    }
    if (/^không phải em cứu anh\b/iu.test(s) && /chính anh đã cứu em[.!]?$/iu.test(s))
      out=out.replace(/^ไม่ใช่ฉันที่ช่วยคุณ คุณคือผู้ที่ช่วยชีวิตฉัน$/u,'ฉันไม่ได้ช่วยพี่หรอก พี่ต่างหากที่ช่วยฉันไว้');
    if (/salv|sauvé|menyelamatkan|спас/iu.test(s))
      out=out.replace(/^(ฉันไม่ใช่คนที่ช่วยคุณ|ไม่ใช่ฉันที่ช่วยคุณ|ฉันไม่ได้ช่วยคุณ) คุณคือผู้ที่ช่วยชีวิตฉัน$/u,'$1 คุณต่างหากที่ช่วยฉันไว้');
  }
  if (sect.test(s)) out=out.replace(wrongSect,'ศิษย์พี่').replace(/^ศิษย์พี่\s*รอสักครู่(?:นะ)?/u,'ศิษย์พี่ รอเดี๋ยวก่อน');
  if (['wuxia','xianxia'].includes(tone)) {
    if (/[别別]逞[强強]/u.test(s)) out=out.replace(/หยุดเข้มแข็งได้แล้ว/u,'อย่าฝืนเลย');
    if (/^你受[伤傷]了$/u.test(t)) out=out.replace(/^คุณได้รับบาดเจ็บ$/u,'ท่านบาดเจ็บอยู่นะ');
    if (/^[师師]父[, ]*\s*我[还還][没沒]突破$/u.test(t)) out=out.replace(/(?:ผม|ฉัน)ยังไม่ได้ทะลวง(?:เลย)?$/u,'ข้ายังทะลวงขั้นไม่ได้');
    if (/^再[给給]我(?:\d+|[一二三四五六七八九十]+)天$/u.test(t)) out=out.replace(/^ให้เวลา(?:ฉัน|ผม)อีก/u,'ขอเวลาข้าอีก');
  }
  if (/^lvar biasa$/iu.test(t) && /^เลเวลธรรมดา/u.test(out)) out=out.replace(/^เลเวลธรรมดา/u,'สุดยอดไปเลย');
  if (tone==='fantasy' && /\bramvanku\b/iu.test(s)) out=out.replace(/(?:ramvan|แรมวาน)(?=\s*ของฉัน)/giu,'ยาวิเศษ');
  if (tone==='fantasy' && /me llevas volando al\b/iu.test(s))
    out=out.replace(/พาฉันไป(?=แข่งขัน|ประกวด)/u,'พาฉันบินไป');
  if (fantasyItem(s,tone)) {
    out=out.replace(/ยาพิษ/gu,'ยาวิเศษ').replace(/ยา(?=อะไร|[ ,…]|$)/gu,'ยาวิเศษ');
    if (/prendre une potion|взять зелье/iu.test(s) && /vêtements|одежду/iu.test(s))
      out=out.replace(/(?:แม้แต่|คุณยัง)?คิดที่จะกินยาวิเศษ/u,'แถมยังหยิบยาวิเศษ').replace(/ และ(?:ของฉันด้วยซ้ำ)?$/u,'มาด้วย…');
  }
  if (['hunter','military','historical','fantasy'].includes(tone) && /^hold the gate$/iu.test(t))
    out=out.replace(/^(?:ยึด|ถือ)ประตู(?=[!.]|$)/u,tone==='hunter'?'ต้านไว้ที่ประตูมิติ':'ต้านไว้ที่ประตู');
  if (tone==='regression') {
    const m=t.match(/^회귀한\s*지\s*(\d+)\s*년$/u);
    if (m && /^\d+\s*ปีแล้วที่(?:ฉัน|ผม)จากไป[.]?$/u.test(out)) out='ย้อนเวลากลับมาได้ '+m[1]+' ปีแล้ว';
    if (/^이번 생에는 놓치지 않(?:는다|겠다)$/u.test(t)) out=out.replace(/^อย่าพลาดกับชาตินี้/u,'ชาตินี้ฉันจะไม่พลาดอีก');
  }
  if (tone==='villainess' && /^原作の悪役令嬢とは違う(?:わ|の)?$/u.test(t) && /^ฉบับแปลแตกต่างจากนางร้าย/u.test(out))
    out='ฉันไม่เหมือนคุณหนูนางร้ายในต้นฉบับหรอกนะ';
  if (tone==='cooking' && /出汁/u.test(s)) out=out.replace(/น้ำน้ำซุป/u,'น้ำซุป').replace(/น้ำซุปนี้ลึกซึ้งมาก/u,'น้ำซุปนี่รสลุ่มลึกจริง ๆ');
  if (tone==='shonen' && /^(?:kak,? )?tunggu dulu$/iu.test(t)) out=out.replace(/รอสักครู่/u,'รอก่อน');
  if (tone==='drama' && /^a gente dá um jeito$/iu.test(t)) out=out.replace(/^เราหาทาง$/u,'เดี๋ยวเราก็หาทางได้');
  if (/^(?:anh|chị) đợi em một chút nhé$/iu.test(t)) out=out.replace(/^กรุณารอฉันสักครู่$/u,'พี่ รอหน่อยนะ');
  if (/^em sắp đến rồi$/iu.test(t)) out=out.replace(/^ฉันเกือบจะถึงแล้ว$/u,'ใกล้ถึงแล้ว');
  if (tone==='fantasy' && /^(?:you even thought of bringing|du hast sogar an)/iu.test(s))
    out=out.replace(/^คุณเคย(?:คิดที่จะนำ|นึกถึง)(.+)ด้วยซ้ำ$/u,'แถมยังนึกถึง$1ด้วย').replace(/^คุณเคยคิดที่จะนำ(.+)มาด้วย/u,'แถมยังเอา$1มาด้วย');
  if (tone==='fantasy' && /^cậu |^.{0,9}hãy xem cậu /iu.test(s))
    out=out.replace(/ท่านนำ/u,'เธอเอา').replace(/ยาชนิดใด/u,'ยาอะไร');
  if (tone==='fantasy' && /^you got away last time[,!.]?$/iu.test(s)) out=out.replace(/หนีไป$/u,'หนีรอดไปได้');
  if (tone==='fantasy' && /cannot escape/iu.test(s)) out=out.replace(/หลบหนีไม่ได้/u,'หนีไม่พ้นแน่');
  if (tone==='gl' && /^先輩[、,]/u.test(s)) out=out.replace(/เฝ้าดูรุ่นพี่ของฉันมานานแล้ว/u,'มองรุ่นพี่มาตลอดเลย');
  if (tone==='sports' && /전반전 종료/u.test(s)) out=out.replace(/^ครึ่งแรก (\d+) นาทีก่อนจบ/u,'อีก $1 นาทีจะจบครึ่งแรก');
  if (tone==='office' && /^부장님/u.test(s)) out=out.replace(/^ผู้จัดการ วันนี้ก็โอที/u,'หัวหน้าฝ่าย วันนี้ก็ทำโอที');
  if (/^还有\d+分钟/u.test(t)) out=out.replace(/เหลือเวลาอีกเพียง (\d+) นาทีเท่านั้น/u,'ยังเหลืออีก $1 นาที');
  return polishPronounsBySource(s,out,tone);
}

const PRONOUN_HAIR_AFTER_RE = /^(?:จะ)?(?:ร่วง|ยาว|สั้น|หงอก|เสีย|บาง|ขาด|แห้ง|สวย|นุ่ม|หอม|ดำ|ทอง|แดง|ขาว|น้ำตาล|ยุ่ง|เปียก|ฟู|ตรง|หยิก|หนา|มัน|พันกัน|ปิดหน้า|ปรกหน้า|ปลิว|กระเซิง|หน้าม้า|เปีย|หางม้า|บ๊อบ|ของ(?:ฉัน|เธอ|เขา|คุณ|นาย|พี่|น้อง))/u;
const PRONOUN_HAIR_BEFORE_RE = /(?:ตัด|สระ|หวี|ทำ|ย้อม|ดัด|มัด|ถัก|ลูบ|จับ|ดึง|กระชาก|เป่า|เช็ด|ไว้|โกน|เสย|ปัด|ทัด|ทรง|เส้น|ปลาย|โคน|สี|กลิ่น|ตรวจดู|จัด|เกล้า|สาง|ขยี้)$/u;
const PRONOUN_HAIR_POSS_BEFORE_RE = /(?:สี|กลิ่น|ทรง|เส้น|ปลาย|โคน|สภาพ|ความยาว)$/u;
const PRONOUN_KHUN_TITLE_AFTER_RE = /^(?:แม่|พ่อ|ครู|หมอ|หนู|ชาย|หญิง|นาย|ปู่|ย่า|ตา|ยาย|ลุง|ป้า|น้า|อา|พี่|น้อง|ลูกค้า|ท่าน|ค่า|ภาพ|สมบัติ|ธรรม|ประโยชน์)/u;
const PRONOUN_SUBJ_PREFIX = '(?:^|[\\s!?…。,]|แต่|เพราะ|ถ้า|ว่า|งั้น|แล้ว|ส่วน|หรือ|ถึง|เมื่อ|ตอน|จน|หาก|วันนี้)';
const PRONOUN_VERBS = '(?:จะ|ไม่|ก็|กำลัง|เคย|ยัง|เพิ่ง|แค่|คง|อาจ|น่าจะ|ควร|ได้|โดน|ถูก|อยาก|คิด|ขอ(?!ง)|รู้สึก|ต้อง|ชอบ|รัก|เกลียด|โกรธ|ห่วง|เป็น|อยู่|มี|รู้|เข้าใจ|เห็น|มอง|ฟัง|ได้ยิน|พูด|บอก|ถาม|ตอบ|เรียก|ทำ|ไป|มา|กลับ|รอ|ช่วย|ลืม|จำ|เชื่อ|ไว้ใจ|ไว้วางใจ|กลัว|เจ็บ|หิว|เหนื่อย|ง่วง|ดีใจ|เสียใจ|ยินดี|พร้อม|โอเค|สบายดี|ไหว|แน่ใจ|มั่นใจ|สงสัย|หวัง|สัญญา|สาบาน|รับปาก|ตาม|หา|เจอ|พบ|กิน|ทาน|ดื่ม|นอน|ตื่น|เดิน|วิ่ง|หนี|สู้|แพ้|ชนะ|ตาย|รอด|เลือก|ยอม|หยุด|เริ่ม|เลิก|ลอง|ส่ง|รับ|เก็บ|ทิ้ง|ซื้อ|ขาย|จ่าย|เปิด|ปิด|ใช้|เอา|ให้|พา|ถือ|กอด|จูบ|ฆ่า|ปล่อย|บ้า|กล้า|เก่ง|เอง|ด้วย|คนเดียว)';
const PRONOUN_OBJ_PREFIX = '(?:ของ|กับ|ให้|เพื่อ|ถึง|ต่อ|ตัว|ช่วย|บอก|เชื่อ|ไว้ใจ|ไว้วางใจ|รอ|ตามหา|ตาม|มาหา|ไปหา|หา|มอง|ฟัง|ถาม|เรียก|เจอ|พบ|รัก|ชอบ|เกลียด|โกรธ|คิดถึง|เป็นห่วง|ห่วง|เข้าใจ|ขอโทษ|กอด|จูบ|พา|ปล่อย|ทิ้ง|ปกป้อง|แคร์|ฆ่า|กลัว|ยกโทษให้|สนใจ|ไม่สนใจ|เพื่อน|พ่อ|แม่|พี่|น้อง|ครอบครัว|บ้าน|ห้อง|รถ|หัวใจ|ชีวิต|แฟน|สามี|ภรรยา|คนรัก|หัวหน้า|เจ้านาย)';
const PRONOUN_OBJ_AFTER = '(?=$|[\\s,.!?…]|นะ|สิ|หน่อย|ด้วย|ก่อน|มาก|ไหม|มั้ย|หรือเปล่า|ได้ไหม|เหรอ|จริง|ครับ|ค่ะ|คะ|แล้ว|อยู่|เหมือนกัน|เลย|ตลอด|ได้|ไม่|ก็|จะ|ที่|นี้|นั้น|ไป|มา|กำลัง|ยัง|เพิ่ง|เคย|คง|อาจ|ต้อง|อยาก|เถอะ|ไว้|เถิด|ซะ|ที|บ้าง)';

function replaceAddresseeKhun(thai, target) {
  const subjRe = new RegExp(`(${PRONOUN_SUBJ_PREFIX})(คุณ)(?=${PRONOUN_VERBS}|[ ,!?]|$)`, 'gu');
  const objRe = new RegExp(`(${PRONOUN_OBJ_PREFIX})(คุณ)${PRONOUN_OBJ_AFTER}`, 'gu');
  const sub = (all, prefix, word, offset, full) => {
    const after = full.slice(offset + prefix.length + word.length);
    const before = full.slice(Math.max(0, offset + prefix.length - 3), offset + prefix.length);
    if (/(?:ขอบ|พระ|บุญ)$/.test(before) || PRONOUN_KHUN_TITLE_AFTER_RE.test(after)) return all;
    return prefix + target;
  };
  return thai.replace(subjRe, sub).replace(objRe, sub);
}

function replaceSelfPronoun(thai, target) {
  const subjRe = new RegExp(`(${PRONOUN_SUBJ_PREFIX})(ดิฉัน|ฉัน|ผม)(?=${PRONOUN_VERBS})`, 'gu');
  const objRe = new RegExp(`(${PRONOUN_OBJ_PREFIX})(ดิฉัน|ฉัน|ผม)${PRONOUN_OBJ_AFTER}`, 'gu');
  let out = thai.replace(subjRe, (all, prefix, word, offset, full) => {
    const idx = offset + prefix.length;
    const after = full.slice(idx + word.length);
    const before = full.slice(Math.max(0, idx - 12), idx);
    if (word === 'ผม' && (PRONOUN_HAIR_AFTER_RE.test(after) || PRONOUN_HAIR_BEFORE_RE.test(before))) return all;
    return prefix + target;
  });
  out = out.replace(objRe, (all, prefix, word, offset, full) => {
    const idx = offset + prefix.length;
    const after = full.slice(idx + word.length);
    const beforePrefix = full.slice(Math.max(0, offset - 12), offset);
    if (word === 'ผม' && (PRONOUN_HAIR_AFTER_RE.test(after) || (prefix === 'ของ' && PRONOUN_HAIR_POSS_BEFORE_RE.test(beforePrefix)))) return all;
    if (prefix === 'ของ' && word === 'ฉัน' && /ผม$/.test(beforePrefix)) return all;
    return prefix + target;
  });
  return out;
}

function polishPronounsBySource(source, thai, tone = 'natural') {
  if (!source || !thai || /["“”「」『』«»]/u.test(source + thai) || /[\r\n]/u.test(thai)) return thai;
  const s = source.normalize('NFKC').trim();
  let out = thai;

  if (tone === 'wuxia' || tone === 'xianxia') {
    let humbleSelf = false;
    if (/前辈|前輩/u.test(s)) {
      out = out.replace(/นักเรียนชั้นปีสุดท้าย|รุ่นพี่อาวุโส|คนรุ่นก่อน/gu, 'ผู้อาวุโส');
      if (/请留步|請留步/u.test(s)) {
        out = out.replace(/ผู้อาวุโส\s*(?:กรุณา|โปรด)?\s*รอสักครู่/u, 'ผู้อาวุโส โปรดหยุดก่อน');
      }
    }
    if (/晚辈|晚輩/u.test(s)) {
      humbleSelf = true;
      if (/不敢/u.test(s)) {
        out = out.replace(/คนรุ่นใหม่ไม่กล้า(?:ทำ)?/u, 'ผู้น้อยมิกล้า');
      } else {
        out = out.replace(/คนรุ่นใหม่|รุ่นน้อง/gu, 'ผู้น้อย');
      }
    }
    if (/在下/u.test(s)) {
      humbleSelf = true;
      if (/告辞|告辭/u.test(s)) {
        out = out.replace(/(?:ฉัน|ผม|ข้า)(?:กำลังลาพักร้อน|ขอตัว(?:ลา)?ก่อน|ขอลา)/u, 'ข้าน้อยขอตัวลา');
      } else {
        out = replaceSelfPronoun(out, 'ข้าน้อย');
      }
    }
    if (/属下|屬下/u.test(s)) {
      humbleSelf = true;
      if (/遵命|领命|領命/u.test(s)) {
        out = out.replace(/ลูกน้อง(?:ของเจ้า)?(?:ต้อง)?เชื่อฟัง|ผู้ใต้บังคับบัญชา(?:รับ|เชื่อฟัง)[^!。…]*/u, 'ข้าน้อยน้อมรับคำสั่ง');
      } else {
        out = out.replace(/ลูกน้อง|ผู้ใต้บังคับบัญชา/gu, 'ข้าน้อย');
      }
    }
    if (/师姐|師姐|사저/u.test(s)) {
      out = out.replace(/^พี่สาว(?=[ ,!]|รอ|อย่า|ระวัง|ช่วย|ไป|มา)/u, 'ศิษย์พี่ ')
        .replace(/^ศิษย์พี่\s+/u, 'ศิษย์พี่ ');
    }
    if (/师妹|師妹|사매/u.test(s)) {
      out = out.replace(/^น้องสาว(?=[ ,!]|รอ|อย่า|ระวัง|ช่วย|ไป|มา)/u, 'ศิษย์น้อง ')
        .replace(/^ศิษย์น้อง\s+/u, 'ศิษย์น้อง ');
    }
    if (/师兄|師兄|사형/u.test(s)) {
      out = out.replace(/^พี่ใหญ่(?=[ ,!]|ระวัง|รอ|อย่า|หยุด|โปรด|ท่าน|ข้า|ช่วย|มา|ไป)/u, 'ศิษย์พี่ ')
        .replace(/^ศิษย์พี่\s+/u, 'ศิษย์พี่ ');
    }
    if (/本少[爷爺]/u.test(s)) {
      humbleSelf = true;
      out = out.replace(/นายน้อยคนนี้/u, 'คุณชายอย่างข้า');
    }
    if (!humbleSelf && /(?:我|本座|本尊|老夫|老子|나|내가|난|저|제가|俺|僕|私|わし|\b(?:i|me|my|myself)\b)/iu.test(s)) {
      out = replaceSelfPronoun(out, 'ข้า');
    }
    if (/(?:你|汝|尔|爾|너|네가|넌|お前|貴様|君|\b(?:you|your|yourself)\b)/iu.test(s) && !/(?:您|前辈|前輩|师父|師父|陛下|殿下)/u.test(s)) {
      out = replaceAddresseeKhun(out, 'เจ้า');
      if (!/(?:她|彼女|그녀|\b(?:she|her)\b|ella)/iu.test(s)) {
        out = out.replace(/(ปล่อย|ฆ่า|กลัว|ชอบ|ช่วย|รอ|บอก)เธอ(?=$|[\s,.!?…]|ไป|มา|นะ|สิ|ก่อน|ด้วย|ได้)/gu, '$1เจ้า');
      }
    }
    return out.replace(/[ \t]{2,}/g, ' ').trim();
  }

  if (tone === 'court') {
    if (/朕/u.test(s)) {
      out = replaceSelfPronoun(out, 'เรา').replace(/(^|[\s!?…。,])ข้า(?=[ก-๙])/gu, '$1เรา');
    } else if (/本宫|本宮/u.test(s)) {
      out = replaceSelfPronoun(out, 'ข้า');
    } else if (/臣妾/u.test(s)) {
      out = replaceSelfPronoun(out, 'หม่อมฉัน');
    } else if (/微臣|^臣(?:明白|遵旨|领旨|領旨|不敢|告退)/u.test(s)) {
      out = replaceSelfPronoun(out, 'กระหม่อม');
    }
    if (/你大[胆膽]/u.test(s)) {
      out = out.replace(/^คุณกล้า(?=[!！.]|$)/u, 'เจ้าช่างบังอาจ');
    }
    if (/你/u.test(s) && !/(?:您|陛下|殿下)/u.test(s)) {
      out = replaceAddresseeKhun(out, 'เจ้า');
    }
    return out;
  }

  if (['polite', 'office', 'court', 'historical', 'wuxia', 'xianxia'].includes(tone)) {
    return out;
  }

  // Conversational / action tones.
  if (/貴様|てめ[えぇ]|きさま/u.test(s)) {
    out = replaceAddresseeKhun(out, 'แก');
  } else if (/お前|おまえ|あんた/u.test(s)) {
    const rough = /[!！]|んだよ|だろ|ふざけるな|やめろ|黙れ|何者|許さ|殺|馬鹿|バカ/u.test(s);
    out = replaceAddresseeKhun(out, rough ? 'แก' : 'นาย');
  }

  if (/[가-힣]/u.test(s) && !/(?:요|습니다|습니까|세요|십시오|시죠|군요|네요)[!?….\s]*$/u.test(s)) {
    if (/(?:너|네가|니가|넌|너는|너를|널)/u.test(s) || /^야[,!\s]/u.test(s)) {
      out = replaceAddresseeKhun(out, 'นาย');
    }
    if (/^오빠(?:[,!\s]|$)/u.test(s)) {
      out = out.replace(/^โอปป้า(?=[ ,!]|$)/u, 'พี่');
    }
    if (/(?:오빠|형|누나|언니)/u.test(s) && /[어아야지니냐가와해줘봐자][!?….\s]*$/u.test(s)) {
      out = out.replace(/^พี่(?:คะ|ค่ะ|ครับ)(?:…|\.{3})?\s*/u, 'พี่ ')
        .replace(/(จะไปไหน|ไปไหน|ทำอะไร|อยู่ไหน|กินข้าวหรือยัง|เป็นอะไร|เหนื่อยไหม|หิวไหม)(?:คะ|ค่ะ|ครับ)(?=[?？!]*$)/u, '$1');
    }
  }

  if (/(?:お兄ちゃん|お姉ちゃん)/u.test(s) && /(?:の|よ|ね|て)[?？!！。…\s]*$/u.test(s) && !/(?:です|ます|ください)/u.test(s)) {
    out = out.replace(/^พี่(?:คะ|ค่ะ|ครับ)(?:…|\.{3})?\s*/u, 'พี่ ')
      .replace(/(จะไปไหน|ไปไหน|ทำอะไร|อยู่ไหน)(?:คะ|ค่ะ|ครับ)(?=[?？!]*$)/u, '$1');
  }

  if (/\bmày\b/iu.test(s)) {
    out = replaceAddresseeKhun(out, 'แก');
  }
  if (/\b(?:lu|lo|elu|elo)\b/iu.test(s) && /\b(?:gue|gw|gua)\b/iu.test(s)) {
    out = replaceAddresseeKhun(out, 'แก');
  }
  if (/^kak\b/iu.test(s)) {
    out = out.replace(/^พี่สาว(?=[ ,!]|$)/u, 'พี่');
  }
  if ((/\bdu\b/iu.test(s) && !/\bsie\b/i.test(s)) || (/(?:^|[^\p{L}])ты(?!\p{L})/iu.test(s) && !/(?:^|[^\p{L}])вы(?!\p{L})/iu.test(s))) {
    out = out.replace(/^คุณบ้าไปแล้ว/u, 'นายบ้าไปแล้ว');
  }

  return out;
}
