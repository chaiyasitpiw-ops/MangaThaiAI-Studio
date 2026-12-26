/** Free cloud backend: GitHub Actions does OCR+translate; phone only sends image URLs and polls the result. */
const moduleUrl = new URL(import.meta.url);
const pagesOwner = moduleUrl.hostname.match(/^([a-z0-9-]+)\.github\.io$/i)?.[1];
const pagesRepo = moduleUrl.pathname.match(/^\/([a-z0-9_.-]+)\/js\/cloud-actions\.js$/i)?.[1];
export const GH_REPO = pagesOwner && pagesRepo
  ? pagesOwner + '/' + pagesRepo : 'chaiyasitpiw-ops/MangaThaiAI-Studio';

export async function checkFreeRepo(token, signal) {
  const response = await fetch('https://api.github.com/repos/' + GH_REPO, {
    headers:{Authorization:'Bearer ' + token}, cache:'no-store', signal:signal || AbortSignal.timeout(15000)
  });
  if (!response.ok) throw Error('ตรวจสอบ GitHub ไม่สำเร็จ (' + response.status + ') ตรวจ Token และสิทธิ์เข้าถึง ' + GH_REPO);
  if ((await response.json()).visibility !== 'public') throw Error('รองรับเฉพาะโปรเจกต์สาธารณะ เพื่อป้องกันค่าใช้จ่าย GitHub Actions');
}
