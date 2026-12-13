import { translatePageOffline } from './translator-offline.js';
import { translatePageWithGemini } from './translator-gemini.js';
import { retryableTranslationError, isValidTranslatedBubble } from './translation-reliability.js';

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
      const second = await translatePageOffline(src, { ...common, ocrEngine, force: true, resume: null });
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

// Preserve page order for dialogue context. Retry transient failures after the first pass.
export async function runPagePasses({
  order,
  state,
  active,
  needsTranslation,
  rememberQueue,
  prefetchNextPages,
  translateSinglePage,
  updateEtaDisplay,
  onRecheck
}) {
  const retryPages = [];
  const permanentErrors = new Set();
  async function runPage(idx, pass) {
    if (!active() || state.cancelQueue) return;
    if (!needsTranslation(state.pages[idx])) return;
    if (!navigator.onLine) {
      rememberQueue('offline');
      state.cancelQueue = true;
      return;
    }
    prefetchNextPages(idx, 1);
    try {
      await translateSinglePage(idx, false);
    } catch (err) {
      if (!active()) return;
      const connectionLost = !navigator.onLine || err.code === 'NETWORK_UNAVAILABLE';
      if (
        connectionLost ||
        err.status === 429 ||
        err.code === 'API_KEY_INVALID' ||
        /API_KEY_INVALID/i.test(err.message)
      ) {
        if (err.status === 429) rememberQueue('quota', Date.now() + 1000 * (err.retryAfter || 60));
        else rememberQueue(connectionLost ? 'offline' : 'key');
        state.cancelQueue = true;
        return;
      }
      if (!retryableTranslationError(err)) permanentErrors.add(idx);
      else if (pass === 0) retryPages.push(idx);
    }
    if (active()) {
      state.queueDoneThisRun++;
      updateEtaDisplay();
    }
  }

  for (const idx of order) {
    if (!active() || state.cancelQueue) break;
    await runPage(idx, 0);
  }
  // Pass 1: retry pages captured during Pass 0
  if (active() && !state.cancelQueue && retryPages.length) {
    state.queueTotalThisRun += retryPages.length;
    for (const idx of retryPages) {
      if (!active() || state.cancelQueue) break;
      await runPage(idx, 1);
    }
  }
  // Pass 2: verification & auto-recheck sweep across all pages still missing translation
  if (active() && !state.cancelQueue) {
    const stillMissing = state.pages
      .map((p, i) => (needsTranslation(p) && !permanentErrors.has(i) ? i : -1))
      .filter((i) => i >= 0);
    if (stillMissing.length) {
      onRecheck(stillMissing.length);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (!active() || state.cancelQueue) return;
      state.queueTotalThisRun += stillMissing.length;
      for (const idx of stillMissing) {
        if (!active() || state.cancelQueue) break;
        await runPage(idx, 2);
      }
    }
  }
}
