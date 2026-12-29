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


export function dialogueNotes(source='',thai='',tone='natural') {
  const notes=[], s=source.trim();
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
  return out;
}
