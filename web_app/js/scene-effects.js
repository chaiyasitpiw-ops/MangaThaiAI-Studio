import { getSettings } from './db.js';

export function sceneMood(bubbles = []) {
  const text = bubbles.filter(b => !b.hidden).map(b => [b.mood,b.thai,b.original].join(' ')).join(' ');
  if (/ฝนตก|สายฝน|พายุ|ซ่าา|\brain(?:ing)?\b|雨/i.test(text)) return 'rain';
  if (/กลัว|สยอง|ผี|หลอน|หวาด|สั่น|fear|怖/i.test(text)) return 'fear';
  if (/โกรธ|เดือด|ต่อสู้|ตะโกน|ระเบิด|ตูม|!!|！！|angry/i.test(text)) return 'fire';
  if (/บอกรัก|รักเธอ|เขิน|โรแมนติก|ใจเต้น|จูบ|love|[💕❤]/iu.test(text)) return 'rose';
  if (/กลางคืน|ราตรี|แสงจันทร์|night/i.test(text)) return 'night';
  return 'calm';
}

// Each row keeps the same intent in casual, gentle, forceful and hesitant registers.
const expressions = [
  [/^(?:คุณ|เธอ|นาย|แก)?(?:กำลัง)?ทำอะไรอยู่$/, 'ทำไรอยู่?', 'ทำอะไรอยู่เหรอ?', 'ทำอะไรอยู่น่ะ?!', 'ทำ… ทำอะไรอยู่เหรอ?'],
  [/^(?:คุณ|เธอ|นาย)?(?:กำลัง|จะ)?ไปไหน$/, 'ไปไหนอะ?', 'จะไปไหนเหรอ?', 'จะไปไหนกันแน่?!', 'จะ… ไปไหนเหรอ?'],
  [/^(?:คุณ|เธอ|นาย)?เป็นอะไรไหม$/, 'เป็นไรมั้ย?', 'ไม่เป็นอะไรใช่ไหม?', 'เป็นอะไรไหม?!', 'ปะ… เป็นอะไรไหม?'],
  [/^อย่าไป$/, 'อย่าไปนะ', 'อย่าไปเลยนะ…', 'อย่าไปเด็ดขาด!', 'อย่า… อย่าไปเลย'],
  [/^(?:หยุด|หยุดนะ)$/, 'หยุดก่อน', 'หยุดเถอะนะ', 'หยุดเดี๋ยวนี้!', 'หยุด… หยุดก่อน'],
  [/^รอ(?:ก่อน|เดี๋ยว|สักครู่)$/, 'เดี๋ยวก่อน', 'รอสักนิดนะ', 'รอก่อน!', 'ระ… รอก่อนนะ'],
  [/^ขอโทษ(?:นะ)?$/, 'โทษทีนะ', 'ขอโทษนะ…', 'ขอโทษจริง ๆ!', 'คือว่า… ขอโทษนะ'],
  [/^ขอบคุณ(?:นะ)?$/, 'ขอบใจนะ', 'ขอบคุณมากนะ', 'ขอบคุณจริง ๆ!', 'คือ… ขอบคุณนะ']
];

// Suggestions never overwrite a translation until the reader picks one in the editor.
export function toneIdeas(b, relation = '', preferred = '') {
  if (!b.thai?.trim() || ['sfx','system','narration'].includes(b.role)) return [];
  const mood = sceneMood([b]);
  const text = b.thai.trim().replace(/[.!！?？…]+$/u, '');
  if (!text || !/[ก-๙]/.test(text)) return [];
  const question = /[?？]$|ไหม|เหรอ|หรือเปล่า|ทำไม|ทำอะไร|ใคร|ที่ไหน/.test(b.thai);
  const short = text.replace(/ในขณะนี้/g,'ตอนนี้').replace(/ไม่มีความจำเป็นต้อง/g,'ไม่ต้อง')
    .replace(/คุณกำลังทำอะไรอยู่/g,'ทำอะไรอยู่').replace(/หรือเปล่า$/,'รึเปล่า').replace(/ใช่หรือไม่$/,'ใช่ไหม');
  const soft = short.replace(/ทำอะไรอยู่$/,'ทำอะไรอยู่เหรอ');
  const choices = [
    ['กันเอง', short.replace(/ทำอะไรอยู่$/,'ทำไรอยู่') + (question ? '?' : '')],
    ['นุ่มนวล', soft + (question ? '…?' : '…')],
    ['หนักแน่น', text + (question ? '?!' : '!')],
    ['ลังเล', 'เอ่อ… ' + short + (question ? '?' : '…')],
    ['สุภาพ', text.replace(/^(แก|นาย|เธอ)(?=กำลัง|จะ|ทำ|คิด|เป็น)/,'คุณ') + (question ? '?' : '')]
  ];
  const phrase = expressions.find(([pattern]) => pattern.test(text));
  if (phrase) for (let i=0; i<4; i++) choices[i][1] = phrase[i+1];
  const best = ({fire:'หนักแน่น',fear:'ลังเล',rose:'นุ่มนวล'})[mood] ||
    (/สุภาพ|ทางการ|เจ้านาย/.test(relation) ? 'สุภาพ' : preferred);
  const seen = new Set([b.thai.trim()]);
  return choices.sort(([a],[b]) => Number(b === best) - Number(a === best))
    .filter(([,value]) => !seen.has(value) && seen.add(value)).slice(0,3);
}

export function createEffects(prefs, notify, audio) {
  const light = document.getElementById('sceneLight');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let context, noise, current, lastImpact = 0;
  function silence() {
    noise?.stop();
    noise?.disconnect();
    noise = null;
  }
  function close() {
    silence();
    context?.close().catch(() => {});
    context = current = null;
    light.hidden = true;
  }
  function enableAudio() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) {
      audio.enabled = false;
      return notify('เบราว์เซอร์นี้ไม่รองรับเสียงบรรยากาศ');
    }
    context ||= new Audio();
    context.resume().catch(() => notify('แตะเปิดเสียงอีกครั้ง'));
  }
  function playRain() {
    // Locally generated filtered noise, no samples, network or music.
    const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i=0; i<data.length; i++) data[i] = (Math.random() - 0.5) * 0.06;
    noise = context.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const filter = context.createBiquadFilter();
    filter.frequency.value = 2200;
    noise.connect(filter).connect(context.destination);
    noise.start();
  }
  function apply(page) {
    if (!page || !prefs.ambience || document.hidden || getSettings().economy || navigator.connection?.saveData) {
      light.hidden = true;
      silence();
      current = null;
      return;
    }
    const mood = sceneMood(page.bubbles);
    light.dataset.scene = mood;
    light.hidden = false;
    if (current !== page.id && mood === 'fire' && prefs.impact && !reduced.matches && Date.now()-lastImpact > 1200) {
      navigator.vibrate?.(24);
      lastImpact = Date.now();
    }
    current = page.id;
    if (mood !== 'rain' || !audio.enabled) silence();
    else if (context && !noise) playRain();
  }
  return { close, apply, enableAudio };
}
