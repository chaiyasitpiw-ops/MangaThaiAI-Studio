import { recognizePageWithPaddle } from './ocr-paddle.js';

let worker,
  disabled = false,
  loaded = null,
  pending = null;
export function workerLanguage() {
  return loaded;
}
export function releaseOcrWorker() {
  worker?.terminate();
  worker = null;
  loaded = null;
  pending?.(Error('ยกเลิก OCR เพื่อคืนหน่วยความจำ'));
}
// Page OCR calls are serialized by ocrChain. Reuse the loaded models between pages.
export async function scanPage(img, options) {
  if (
    !disabled &&
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function'
  ) {
    try {
      worker ||= new Worker(new URL('./ocr-worker.js', import.meta.url));
      const bitmap = await createImageBitmap(img);
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('OCR timeout')), 150000);
        pending = (err) => {
          clearTimeout(timer);
          reject(err);
        };
        worker.onerror = (e) => {
          clearTimeout(timer);
          e.preventDefault();
          reject(Error(e.message));
        };
        worker.onmessage = ({ data }) => {
          if (data.progress) return options.onProgress?.(data.progress);
          clearTimeout(timer);
          if (data.error) reject(Error(data.error));
          else {
            loaded = options.langKey;
            resolve(data.result);
          }
        };
        worker.postMessage({ bitmap, mode:options.mode, detailedScan:options.detailedScan, langKey: options.langKey, workerUrl: options.workerUrl }, [bitmap]);
      });
    } catch (err) {
      if (!worker && pending) throw err;
      worker?.terminate();
      worker = null;
      loaded = null;
      disabled = true;
      options.onProgress?.('กำลังสลับไปใช้ OCR ในเบราว์เซอร์');
    } finally {
      pending = null;
    }
  }
  return recognizePageWithPaddle(img, options);
}
