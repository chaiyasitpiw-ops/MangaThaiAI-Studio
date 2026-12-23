// Classic worker lets ONNX Runtime load its browser bundle with importScripts.
self.onmessage = async ({ data: { bitmap, langKey, workerUrl, mode, detailedScan } }) => {
  try {
    const { recognizePageWithPaddle } = await import('./ocr-paddle.js');
    const result = await recognizePageWithPaddle(bitmap, {
      langKey, mode, detailedScan,
      workerUrl,
      onProgress: (progress) => postMessage({ progress })
    });
    postMessage({ result });
  } catch (error) {
    postMessage({ error: error.message });
  } finally {
    bitmap.close();
  }
};
