import { translatePageOffline } from './translator-offline.js';
import { translatePageWithGemini } from './translator-gemini.js';
import { isValidTranslatedBubble } from './translation-reliability.js';

function overlap(a, b) {
  return Math.max(0, Math.min(a.xmax, b.xmax) - Math.max(a.xmin, b.xmin)) *
    Math.max(0, Math.min(a.ymax, b.ymax) - Math.max(a.ymin, b.ymin));
}

// Preserve the primary geometry. New regions must be distinct from dialogue and stamps.
export function mergeOcrReview(result, second) {
  const area = b => (b.xmax - b.xmin) * (b.ymax - b.ymin);
  for (const b of result.bubbles) {
    if (!(b.confidence < 0.72)) continue;
    const other = second.bubbles.find(c => c.confidence > b.confidence + 0.1 &&
      isValidTranslatedBubble(c) && overlap(c, b) > 0.6 * Math.max(area(b), area(c)));
    if (other) Object.assign(b, { original: other.original, thai: other.thai, confidence: other.confidence });
  }

  const occupied = [...result.bubbles, ...(result.watermarks || []), ...(second.watermarks || [])];
  const missing = [];
  for (const candidate of [...second.bubbles, ...(second.draft?.missing || [])]) {
    if (!(candidate.confidence >= 0.85) || !candidate.original?.trim() ||
        !(candidate.xmax > candidate.xmin && candidate.ymax > candidate.ymin) ||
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

export async function translateWithReview({ src, common, settings, useGemini, isCurrent }) {
  let result = useGemini
    ? await translatePageWithGemini(src, {
        ...common,
        apiKey: settings.geminiApiKey,
        model: settings.geminiModel
      })
    : await translatePageOffline(src, common);
  if (!isCurrent()) return null;
  const empty = !result.bubbles?.length;
  const uncertain = result.bubbles?.some((b) => b.confidence < 0.72);
  if (!result.draft && (empty || (uncertain && !common.economy))) {
    common.onProgress('ตรวจซ้ำด้วย OCR อีกระบบ');
    const usedTesseract = common.ocrEngine === 'tesseract' || common.allowFallbackOcr;
    const ocrEngine = useGemini || usedTesseract ? 'paddle' : 'tesseract';
    try {
      const second = await translatePageOffline(src, { ...common, allowFallbackOcr: false, onCheckpoint: empty ? common.onCheckpoint : undefined, ocrEngine, force: true, resume: null });
      if (empty) {
        result = second;
        result.usedFallback = true;
      } else {
        mergeOcrReview(result, second);
      }
    } catch (err) {
      if ((empty && err.code === 'OCR_RETRYABLE') || err.status === 429 || err.code === 'NETWORK_UNAVAILABLE' || !navigator.onLine) throw err;
    }
  }

  return result;
}
