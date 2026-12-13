import { translatePageOffline } from './translator-offline.js';
import { translatePageWithGemini } from './translator-gemini.js';
import { isValidTranslatedBubble } from './translation-reliability.js';

// Keep the first geometry. Only replace text when the second engine agrees on location.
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
    const ocrEngine = useGemini || common.ocrEngine === 'tesseract' ? 'paddle' : 'tesseract';
    try {
      const second = await translatePageOffline(src, { ...common, onCheckpoint: empty ? common.onCheckpoint : undefined, ocrEngine, force: true, resume: null });
      if (empty) {
        result = second;
        result.usedFallback = true;
      } else if (!second.draft) {
        for (const b of result.bubbles) {
          if (!(b.confidence < 0.72)) continue;
          const other = second.bubbles.find(
            (c) =>
              c.confidence > b.confidence + 0.1 &&
              isValidTranslatedBubble(c) &&
              Math.max(0, Math.min(c.xmax, b.xmax) - Math.max(c.xmin, b.xmin)) *
                Math.max(0, Math.min(c.ymax, b.ymax) - Math.max(c.ymin, b.ymin)) >
                0.6 * Math.max((b.xmax - b.xmin) * (b.ymax - b.ymin), (c.xmax - c.xmin) * (c.ymax - c.ymin))
          );
          if (other)
            Object.assign(b, { original: other.original, thai: other.thai, confidence: other.confidence });
        }
      }
    } catch (err) {
      if (err.status === 429 || err.code === 'NETWORK_UNAVAILABLE' || !navigator.onLine) throw err;
    }
  }

  return result;
}
