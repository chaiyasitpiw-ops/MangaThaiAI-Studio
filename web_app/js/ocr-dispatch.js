import { recognizePageWithPaddle, recognizeRegionWithPaddle } from './ocr-paddle.js';

let worker, disabled = false, loaded = null, pending = null, consecutiveFailures = 0;
export function workerLanguage() { return loaded; }
export function releaseOcrWorker() {
  const instance = worker;
  worker = null;
  loaded = null;
  pending?.(Object.assign(Error('ยกเลิก OCR เพื่อคืนหน่วยความจำ'), {code:'OCR_CANCELLED'}));
  instance?.terminate();
}
const supportsWorker = () => !disabled && typeof Worker !== 'undefined'
  && typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap === 'function';

function requestWorker(instance, options, bitmap, flags = {}) {
  const { warm = false, region = false } = flags;
  return new Promise((resolve, reject) => {
    let done = false, timer;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (pending === cancel) pending = null;
      instance.onmessage = null;
      instance.onerror = null;
      if (err) reject(err); else resolve(value);
    };
    const cancel = err => finish(err);
    const heartbeat = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(Object.assign(Error('OCR timeout'), {code:'TIMEOUT'})), 150000);
    };
    heartbeat();
    pending = cancel;
    instance.onerror = e => { e.preventDefault?.(); finish(Error(e.message || 'OCR worker error')); };
    instance.onmessage = ({data}) => {
      if (data.progress) { heartbeat(); try { options.onProgress?.(data.progress); } catch (err) { finish(err); } return; }
      if (data.error) { finish(Object.assign(Error(data.error), data.code ? {code: data.code} : {})); return; }
      if (worker !== instance) { finish(Object.assign(Error('OCR cancelled'),{code:'OCR_CANCELLED'})); return; }
      loaded = options.langKey;
      consecutiveFailures = 0;
      finish(null, warm ? data.warmed === true : region ? data.regionText : data.result);
    };
    try {
      instance.postMessage({bitmap, warm, region, mode:options.mode, detailedScan:options.detailedScan,
        langKey:options.langKey, workerUrl:options.workerUrl}, bitmap ? [bitmap] : []);
    } catch (error) { bitmap?.close(); finish(error); }
  });
}

// The caller serializes warm-up and scanning on the same OCR lane. No second
// worker, no duplicate model bytes, no new model or reduced OCR quality.
export async function warmOcrWorker(options) {
  if (!supportsWorker() || options.signal?.aborted) return false;
  if (worker && loaded === options.langKey) return true;
  let instance;
  const abort = () => { if (worker === instance) releaseOcrWorker(); };
  try {
    instance = worker ||= new Worker(new URL('./ocr-worker.js', import.meta.url));
    options.signal?.addEventListener('abort',abort,{once:true});
    if (options.signal?.aborted) { abort(); return false; }
    return await requestWorker(instance, options, null, { warm: true });
  } catch {
    if (worker === instance) releaseOcrWorker();
    return false;
  } finally { options.signal?.removeEventListener('abort',abort); }
}

// Page OCR calls are serialized by scanQueue. Reuse loaded models between pages.
export async function scanPage(img, options) {
  if (supportsWorker()) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let instance;
      try {
        instance = worker ||= new Worker(new URL('./ocr-worker.js', import.meta.url));
        const bitmap = await createImageBitmap(img);
        if (instance !== worker) { bitmap.close(); throw Object.assign(Error('OCR cancelled'),{code:'OCR_CANCELLED'}); }
        return await requestWorker(instance, options, bitmap);
      } catch (err) {
        if (err.code === 'OCR_CANCELLED' || (instance && instance !== worker)) throw err;
        releaseOcrWorker();
        consecutiveFailures++;
        const transient = err.code === 'OCR_RETRYABLE' || err.code === 'TIMEOUT';
        if (transient && attempt === 0 && consecutiveFailures < 2) {
          options.onProgress?.('รีเซ็ตตัวอ่านภาพชั่วคราวแล้วลองใหม่...');
          continue;
        }
        if (consecutiveFailures >= 2 || !transient) {
          disabled = true;
          options.onProgress?.('กำลังสลับไปใช้ OCR ในเบราว์เซอร์');
        }
        break;
      }
    }
  }
  return recognizePageWithPaddle(img, options);
}

export async function scanRegion(canvasOrImg, options) {
  if (supportsWorker()) {
    let instance;
    try {
      instance = worker ||= new Worker(new URL('./ocr-worker.js', import.meta.url));
      const bitmap = await createImageBitmap(canvasOrImg);
      if (instance !== worker) { bitmap.close(); throw Object.assign(Error('OCR cancelled'),{code:'OCR_CANCELLED'}); }
      return await requestWorker(instance, options, bitmap, { region: true });
    } catch (err) {
      if (err.code === 'OCR_CANCELLED' || (instance && instance !== worker)) throw err;
      releaseOcrWorker();
      consecutiveFailures++;
      if (consecutiveFailures >= 2) disabled = true;
    }
  }
  return recognizeRegionWithPaddle(canvasOrImg, options);
}
