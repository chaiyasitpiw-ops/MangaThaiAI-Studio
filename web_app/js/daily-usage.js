import { privateSpace } from './private-space.js';
import { usage } from './usage.js';

// Count completed image translations locally on this device, never URLs or titles.
const shelfKey = isPrivate => isPrivate ? 'hanru.private.dailyPages' : 'hanru.dailyPages';
const key = shelfKey(privateSpace);
const today = () => new Date().toISOString().slice(0, 10);
const fallback = new Map();
function count(storageKey = key) {
  try {
    const saved = fallback.get(storageKey) || JSON.parse(localStorage.getItem(storageKey));
    return saved?.day === today() && Number.isSafeInteger(saved.pages) ? saved.pages : 0;
  } catch { return 0; }
}

export function recordTranslatedPages(pages = 1, isPrivate = privateSpace) {
  const storageKey = shelfKey(isPrivate);
  const item = {day: today(), pages: count(storageKey) + pages};
  try { localStorage.setItem(storageKey, JSON.stringify(item)); fallback.delete(storageKey); }
  catch { fallback.set(storageKey, item); }
  if (storageKey === key) window.dispatchEvent(new Event('hanru-page-translated'));
}

export function installDailyUsage(getSettings) {
  void getSettings;
  const cards = [...document.querySelectorAll('[data-daily-usage]')];
  function showCount() {
    const pagesText = 'วันนี้แปลภาพแล้ว ' + count().toLocaleString('th-TH') + ' หน้า';
    const hits = Number(usage()?.hits) || 0;
    const statusText = 'ฟรี 100% ไม่จำกัดจำนวนหน้า · OCR บนเครื่อง + แปลออนไลน์หลายแหล่ง' +
      (hits > 0 ? ' · ประหยัดจากแคช ' + hits.toLocaleString('th-TH') + ' บรรทัด' : '');
    for (const card of cards) {
      const strong = card.querySelector('strong');
      const status = card.querySelector('span');
      if (strong) strong.textContent = pagesText;
      if (status) status.textContent = statusText;
    }
  }
  for (const card of cards) {
    card.innerHTML = '<strong></strong><span role="status"></span>' +
      '<small>นับเฉพาะชั้นนี้บนเครื่อง · ไม่มีโควตาหรือค่าใช้จ่าย</small>';
    card.onclick = showCount;
  }
  showCount();
  window.addEventListener('hanru-page-translated', showCount);
  window.addEventListener('storage', e => { if (e.key === key) showCount(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) showCount();
  });
}
