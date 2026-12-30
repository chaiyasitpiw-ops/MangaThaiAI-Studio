// Suggestions are opt-in edits. Neither the rules nor the browser translator
// can change a saved line until the reader accepts the proposed wording.
import { alternatives } from './language-review.js';
import { assessLine } from './scene-language.js';
import { isValidTranslatedBubble } from './translation-reliability.js';
import { fallbackDialogue } from './genre-guides.js';

const sourceCodes={jp:'ja',kr:'ko',cn:'zh',en:'en',es:'es',fr:'fr',ru:'ru',vi:'vi',de:'de',pt:'pt',id:'id'};

export function checkCandidate(line,thai,series,terms=[]) {
  if (!thai || thai===line.thai || !isValidTranslatedBubble({...line,thai})) return false;
  if (line.confidence!=null && line.confidence<.72) return false;
  const before=assessLine(line,series,terms).notes;
  const after=assessLine({...line,thai},series,terms).notes;
  return !after.length && before.length>0;
}

export function ruleSuggestion(line,series,terms=[]) {
  if (line.manual || !line.original || !line.thai || line.hidden || line.role==='sfx') return;
  const {original,thai}=line;
  const candidates=[fallbackDialogue(series?.tone,series?.style,original,thai)];
  // Restrict moving a negation to unquoted reported speech with a single verb.
  if (/^(?:i|they|we|she|he|you) did(?: not|n['’]t) (?:say|claim|think) (?:that )?(?:i|you|he|she|we|they) (?:stole|left|lied|died|went|won|lost|knew)\b[^.!?]*[.!]?$/i.test(original.trim()) &&
      !/\b(?:not|never|no|nobody|nothing|nor|neither)\b/i.test(original.split(/(?:say|claim|think) /i).at(-1))) {
    candidates.push(thai.replace(/^(ฉัน|ผม|เรา|เขา|เธอ|คุณ|พวกเขา|พวกเรา)?(บอก|พูด|อ้าง|คิด)(ว่า(?:ฉัน|เขา|เธอ|คุณ|เรา|พวกเขา))ไม่ได้(?=ขโมย|จากไป|โกหก|ตาย|ไป|ชนะ|แพ้|รู้)/u,'$1ไม่ได้$2$3'));
  }
  if (/^(?:i|we|you|he|she|they) (?:have|has)n['’]t .+ yet[.!?]?$/i.test(original)) {
    candidates.push(thai.replace(/^(ฉัน|ผม|เธอ|เขา|เรา|พวกเรา|พวกเขา|คุณ)?ไม่ได้/u,'$1ยังไม่ได้'));
  }
  if (/^(?:i|we|you|he|she|they) (?:said|thought) (?:that )?(?:i|you|he|she|we|they) did(?: not|n['’]t) /i.test(original)) {
    candidates.push(thai.replace(/^(ฉัน|ผม|เรา|เขา|เธอ|คุณ|พวกเขา|พวกเรา)?ไม่ได้(บอก|พูด|คิด)(ว่า(?:ฉัน|เขา|เธอ|คุณ|เรา|พวกเขา))(?=ขโมย|จากไป|โกหก|ตาย|ไป|ชนะ|แพ้|รู้)/u,'$1$2$3ไม่ได้'));
  }
  candidates.push(...alternatives(line,terms));
  const replacement=candidates.find(t=>checkCandidate(line,t,series,terms));
  if (replacement) return {source:original,before:thai,thai:replacement,provider:'rules'};
}

export function suggestionFor(line) {
  if (line?.manual) return null;
  return [line?.ruleSuggestion,line?.aiSuggestion].find(p=>
    p?.thai && p.before===line.thai && p.source===line.original) || null;
}

function withTimeout(promise, ms, onTimeout) {
  let timer;
  const work = Promise.resolve().then(() => promise);
  work.catch(() => {});
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      try {
        resolve(onTimeout());
      } catch (err) {
        reject(err);
      }
    }, ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export async function devicePair(lang,api=globalThis.Translator) {
  const sourceLanguage=sourceCodes[lang];
  if (!sourceLanguage || !api?.availability || !api.create) return null;
  const pair={sourceLanguage,targetLanguage:'th'};
  try {
    // Never download a language pack in the background.
    return await withTimeout(api.availability(pair), 1500, () => 'unavailable')==='available' ? pair : null;
  } catch { return null; }
}

export async function deviceTranslation(source,lang,api=globalThis.Translator) {
  const pair=await devicePair(lang,api);
  if (!pair) throw Error('เครื่องนี้ยังไม่มีคู่ภาษาที่พร้อมใช้งาน');
  const engine=await withTimeout(api.create(pair), 6000, () => {
    throw Error('เครื่องนี้ใช้ตัวแปลในเครื่องนานเกินกำหนด');
  });
  try {
    const thai=(await withTimeout(engine.translate(source), 6000, () => {
      throw Error('ตัวแปลในเครื่องไม่ตอบสนอง');
    })).trim();
    if (!isValidTranslatedBubble({original:source,thai})) throw Error('ยังไม่ได้คำแปลไทยจากเครื่อง');
    return thai;
  } finally { engine?.destroy?.(); }
}
