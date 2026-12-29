import { ruleSuggestion, checkCandidate } from './local-review.js';
import * as translationClient from './translator-offline.js';
import { translatePageOffline } from './translator-offline.js';
import { applySpeakerVoice, assessLine, nearbyContext, readingOrder, sceneLine } from './scene-language.js';
import { isValidTranslatedBubble, isCorruptedLegacyFallbackBubble } from './translation-reliability.js';

function overlap(a, b) {
  return Math.max(0, Math.min(a.xmax, b.xmax) - Math.max(a.xmin, b.xmin)) *
    Math.max(0, Math.min(a.ymax, b.ymax) - Math.max(a.ymin, b.ymin));
}

// Preserve the primary geometry. New regions must be distinct from dialogue and stamps.
export function mergeOcrReview(result, second, threshold = .72) {
  const area = b => (b.xmax - b.xmin) * (b.ymax - b.ymin);
  for (const b of result.bubbles) {
    if (!(b.confidence < threshold)) continue;
    const other = second.bubbles.find(c => c.confidence > b.confidence + 0.1 &&
      isValidTranslatedBubble(c) && overlap(c, b) > 0.6 * Math.max(area(b), area(c)));
    if (other) Object.assign(b, { original: other.original, thai: other.thai, confidence: other.confidence });
  }

  const occupied = [...result.bubbles, ...(result.watermarks || []), ...(second.watermarks || [])];
  const missing = [];
  for (const candidate of [...second.bubbles, ...(second.draft?.missing || [])]) {
    if (!(candidate.confidence >= 0.85) || !candidate.original?.trim() ||
        !(candidate.xmax > candidate.xmin && candidate.ymax > candidate.ymin) ||
        isCorruptedLegacyFallbackBubble(candidate, second.width || result.width, second.height || result.height) ||
        occupied.some(b => overlap(b, candidate) > 0)) continue;
    const bubble = { ...candidate, id: 'review_' + occupied.length };
    occupied.push(bubble);
    if (isValidTranslatedBubble(bubble)) result.bubbles.push(bubble);
    else missing.push(bubble);
  }
  result.bubbles.sort((a, b) => a.ymin - b.ymin || a.xmin - b.xmin);
  if (missing.length) {
    result.draft = { version: result.resumeVersion, ready: result.bubbles, missing, watermarks: result.watermarks };
  }
}

// A fresh detector can move boxes. Only consume an unambiguous match once;
// an unrelated translation elsewhere on the page must not clear a missing line.
export function recoverMissingRegions(result, second) {
  const area = b => (b.xmax-b.xmin)*(b.ymax-b.ymin);
  const candidates = second.bubbles.filter(b=>isValidTranslatedBubble(b) && b.confidence >= .72 &&
    !result.bubbles.some(ready=>overlap(ready,b) > .5*Math.min(area(ready),area(b))));
  const missing = result.draft.missing;
  const matches = box=>candidates.filter(b=>overlap(box,b) >= .55*Math.max(area(box),area(b)) && area(b)>0);
  const remaining = missing.filter(box=>{
    const hits = matches(box);
    if (hits.length!==1 || missing.some(other=>other!==box && matches(other).includes(hits[0]))) return true;
    const {original,thai,confidence} = hits[0];
    result.bubbles.push({...box,original,thai,confidence});
    return false;
  });
  result.bubbles.sort((a,b)=>a.ymin-b.ymin || a.xmin-b.xmin);
  result.draft = remaining.length ? {...result.draft,ready:result.bubbles,missing:remaining} : null;
}

// Limit additional model calls to flagged lines. Never overwrite the original draft.
export async function reviewRiskyLines(result, common, isCurrent, translate=translationClient.translateSingleClient) {
  if (result.draft || !isCurrent()) return;
  const remote=common.workerUrl && !common.economy && !common.liveRead;
  const scene=readingOrder(result.bubbles || [],common.readingMode==='manga_rtl');
  let remaining=2;
  for(const [i,b] of scene.entries()) {
    if (!isCurrent() || common.signal?.aborted) break;
    if (b.manual || b.hidden || !b.original || !b.thai || b.role==='sfx' || b.aiSuggestion ||
        (b.confidence!=null && b.confidence<.72)) continue;
    const notes=assessLine(b,common,common.glossary).notes.filter(n=>n!=='OCR ไม่ชัด');
    if (!notes.length) continue;
    if (!remote || (b.fallback && !result.reviewAvailable) || !remaining) {
      const suggestion=ruleSuggestion(b,common,common.glossary);
      if (suggestion) b.ruleSuggestion=suggestion;
      continue;
    }
    remaining--;
    common.onProgress?.('ตรวจความหมายและสำนวน');
    const context=nearbyContext(scene,i,i,common.prevContext || [],common.voices || []);
    context.push(sceneLine(b),'Review Thai draft '+b.thai.slice(0,100)+' · '+notes.join(', ')+' · return corrected Thai only');
    try {
      const thai=await translate(b.original,common.sourceLang,common.tone,common.glossary || [],common.workerUrl,
        context,{...common,force:true,reviewOnly:true});
      if (!isCurrent()) break;
      if (checkCandidate(b,thai,common,common.glossary)) {
        b.aiSuggestion={source:b.original,before:b.thai,thai,provider:'worker'};
      }
    } catch (err) {
      if (common.signal?.aborted) throw err;
      result.reviewUnavailable=true;
      remaining=0;
    }
    if (!b.aiSuggestion) {
      const suggestion=ruleSuggestion(b,common,common.glossary);
      if (suggestion) b.ruleSuggestion=suggestion;
    }
  }
}

export async function translateWithReview({ src, common, settings, isCurrent }) {
  const mode = settings.translationMode || 'balanced';
  common = {...common, mode};
  let result = await translatePageOffline(src, common);
  if (!isCurrent()) return null;
  const retryRegions = result.draft?.missing?.length && common.allowFallbackOcr && common.resume?.missing?.length;
  if (retryRegions) {
    common.onProgress?.('อ่านตำแหน่งที่ยังขาดด้วย OCR สำรอง');
    try {
      const second = await translatePageOffline(src,{...common,mode:'balanced',force:true,resume:null,
        ocrEngine:common.ocrEngine === 'tesseract' ? 'paddle' : 'tesseract',
        allowFallbackOcr:false, onCheckpoint:undefined, nextImage:null});
      if (!isCurrent()) return null;
      recoverMissingRegions(result,second);
    } catch (error) {
      if (error.status === 429 || error.code === 'NETWORK_UNAVAILABLE') throw error;
      // Keep the original partial result when the alternate engine is unavailable.
    }
  }
  const empty = !result.bubbles?.length;
  // Paddle already re-reads low confidence boxes. Reserve the second full detector for quality mode.
  const uncertain = mode === 'quality' && result.bubbles?.some(b => b.confidence < .85);
  if (!result.draft && !retryRegions && (empty || common.verifyCoverage || (uncertain && !common.economy && !common.resume))) {
    common.onProgress?.('ตรวจซ้ำด้วย OCR อีกระบบ');
    const usedTesseract = common.ocrEngine === 'tesseract' || common.allowFallbackOcr;
    const ocrEngine = usedTesseract ? 'paddle' : 'tesseract';
    try {
      const second = await translatePageOffline(src, { ...common, allowFallbackOcr: false, onCheckpoint: empty ? common.onCheckpoint : undefined, ocrEngine, force: true, resume: null });
      if (empty) {
        // Two successful full-page reads must agree. Never infer a blank from a failed scan or draft.
        const verifiedBlank = result.noStoryText === true && second.noStoryText === true
          && Array.isArray(result.bubbles) && second.bubbles?.length === 0 && !second.draft
          && !common.resume?.missing?.length && !common.resume?.ready?.length
          && !result.missing?.length && !second.missing?.length;
        const watermarks = verifiedBlank && !second.watermarks?.length ? result.watermarks : second.watermarks;
        result = { ...second, watermarks, usedFallback: true, verifiedBlank };
      } else {
        mergeOcrReview(result, second, mode === 'quality' ? .85 : .72);
      }
    } catch (err) {
      if (empty && (err.code === 'OCR_RETRYABLE' || err.status === 429 || err.code === 'NETWORK_UNAVAILABLE' || !navigator.onLine)) throw err;
      if (!empty) result.reviewUnavailable = true;
    }
  }

  if (mode === 'quality' && isCurrent()) {
    for (const b of result.bubbles || []) if (!b.manual) b.thai = applySpeakerVoice(common,b);
    await reviewRiskyLines(result,common,isCurrent);
  }
  return result;
}

// Changing just the Thai style should never require detecting the same boxes again.
export async function restylePage(page, common, preview = false) {
  const all = [...(page.bubbles || []), ...(page.translationDraft?.missing || [])];
  const fixed = b => !preview && (b.manual || (b.manual == null && b.previousThai) || !b.original?.trim()) && isValidTranslatedBubble(b);
  const ready = all.filter(fixed).map(b=>({...b, manual:true}));
  const pending = all.filter(b=>!fixed(b) && b.original?.trim()).map(b=>({...b, thai:'', fallback:false, aiSuggestion:null, ruleSuggestion:null}));
  if (preview) pending.splice(3);
  if (!pending.length) {
    if (preview) throw Error('ยังไม่มีข้อความต้นฉบับ ลองแปลหน้านี้ก่อน');
    return {bubbles: ready, watermarks:page.watermarks};
  }
  common.onProgress?.('ใช้ข้อความเดิม · แปล ' + pending.length + ' กล่อง');
  const decodedImage = {naturalWidth:page.width || 1000,naturalHeight:page.height || 1000};
  return translatePageOffline(null, {...common, decodedImage, force:true, reuseText:true,
    nextImage:null, onCheckpoint:null, resume:{ready, missing:pending, watermarks:page.watermarks}});
}
