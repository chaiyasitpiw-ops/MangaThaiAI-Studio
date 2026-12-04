/** Free cloud backend: GitHub Actions does OCR+translate; phone only sends image URLs and polls the result. */
export const GH_REPO = 'chaiyasitpiw-ops/MangaThaiAI-Studio';

export async function runCloudTranslate({ token, images, referer = '', lang = 'en', onStatus, signal }) {
  if (!token) throw new Error('ยังไม่ได้ใส่ GitHub Token ในตั้งค่า');
  const jobId = 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };
  const r = await fetch(`https://api.github.com/repos/${GH_REPO}/actions/workflows/translate_chapter.yml/dispatches`, {
    method: 'POST', headers,
    body: JSON.stringify({ ref: 'main', inputs: { job_id: jobId, images: JSON.stringify(images), referer, lang } })
  });
  if (r.status !== 204) throw new Error(`ส่งงานไม่สำเร็จ (${r.status}) ตรวจสิทธิ์ Token`);
  const t0 = Date.now();
  while (Date.now() - t0 < 30 * 60 * 1000) {
    if (signal?.aborted) throw new Error('ยกเลิก');
    await new Promise((res) => setTimeout(res, 8000));
    const s = Math.round((Date.now() - t0) / 1000);
    onStatus?.(`☁️ รอเซิร์ฟเวอร์ฟรีแปล... ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
    const g = await fetch(`https://api.github.com/repos/${GH_REPO}/contents/results/${jobId}.json?ref=results&t=${Date.now()}`,
      { headers: { ...headers, Accept: 'application/vnd.github.raw+json' } });
    if (g.status === 200) return await g.json();
  }
  throw new Error('หมดเวลา (30 นาที)');
}
