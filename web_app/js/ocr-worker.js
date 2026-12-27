// Classic worker lets ONNX Runtime load its browser bundle with importScripts.
self.onmessage = async ({ data: { bitmap, langKey, workerUrl, mode, detailedScan, warm } }) => {
  try {
    const { recognizePageWithPaddle, preparePaddleModels } = await import('./ocr-paddle.js');
    const options = { langKey, mode, detailedScan, workerUrl, onProgress: progress => postMessage({ progress }) };
    if (warm) {
      await preparePaddleModels(options);
      postMessage({ warmed: true });
    } else {
      const result = await recognizePageWithPaddle(bitmap, options);
      postMessage({ result });
    }
  } catch (error) {
    postMessage({ error: error.message });
  } finally {
    bitmap?.close();
  }
};
