/** Free cloud backend: GitHub Actions does OCR+translate; phone only sends image URLs and polls the result. */
export const GH_REPO = 'chaiyasitpiw-ops/MangaThaiAI-Studio';

export async function runCloudTranslate({ token, images, referer = '', lang = 'en', profile = '{}', onStatus, signal }) {
  if (!token) throw new Error('ยังไม่ได้ใส่ GitHub Token ในตั้งค่า');
  const jobId = 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };
  const r = await fetch(`https://api.github.com/repos/${GH_REPO}/actions/workflows/translate_chapter.yml/dispatches`, {
    method: 'POST', headers, signal,
    body: JSON.stringify({ ref: 'main', inputs: { job_id: jobId, images: JSON.stringify(images), referer, lang, profile } })
  });
  if (!r.ok) throw new Error(`ส่งงานไม่สำเร็จ (${r.status}) ตรวจสิทธิ์ Token`);
  const t0 = Date.now();
  while (Date.now() - t0 < 30 * 60 * 1000) {
    if (signal?.aborted) throw new Error('ยกเลิก');
    await new Promise((resolve, reject) => {
      const onAbort = () => { clearTimeout(timer); reject(signal.reason || new Error('ยกเลิก')); };
      const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, 8000);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
    const s = Math.round((Date.now() - t0) / 1000);
    onStatus?.(`☁️ รอเซิร์ฟเวอร์ฟรีแปล... ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
    const g = await fetch(`https://api.github.com/repos/${GH_REPO}/contents/results/${jobId}.json?ref=results&t=${Date.now()}`,
      { headers: { ...headers, Accept: 'application/vnd.github.raw+json' }, signal });
    if (g.status === 200) {
      const result = await g.json();
      if (result?.job !== jobId) throw new Error('คลาวด์ส่งผลไม่ตรงกับงานที่ขอ');
      return result;
    }
    if (g.status !== 404) throw new Error(`อ่านผลคลาวด์ไม่สำเร็จ (${g.status}) ลองใหม่ภายหลัง`);
  }
  throw new Error('หมดเวลา (30 นาที)');
}
