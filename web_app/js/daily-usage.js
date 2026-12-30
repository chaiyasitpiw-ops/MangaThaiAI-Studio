import { privateSpace } from './private-space.js';

// Count completed image translations, never URLs or titles. Workers AI resets at midnight UTC.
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
  const cards = [...document.querySelectorAll('[data-daily-usage]')];
  let request, timer;
  function showCount() {
    for (const card of cards) {
      card.querySelector('strong').textContent = 'วันนี้แปลภาพแล้ว ' + count().toLocaleString('th-TH') + ' หน้า';
    }
  }
  function render(message, quota) {
    for (const card of cards) {
      card.querySelector('span').textContent = message;
      const bar = card.querySelector('progress');
      bar.hidden = !quota;
      if (quota) { bar.max = quota.limit; bar.value = quota.remaining; }
    }
  }
  async function refresh() {
    clearTimeout(timer);
    request?.abort();
    request = null;
    showCount();
    if (document.hidden || !cards.some(c => c.getClientRects().length)) return;
    const base = getSettings().workerUrl?.trim().replace(/\/+$/, '');
    const now = Date.now();
    timer = setTimeout(refresh, Math.min(120000, 86400000 - now % 86400000 + 100));
    if (!base) return render('ไม่ได้ตั้งค่า Workers AI');
    const ctrl = new AbortController();
    request = ctrl;
    const timeout = setTimeout(() => ctrl.abort(), 6000);
    render('กำลังตรวจโควตา Workers AI…');
    try {
      const response = await fetch(base + '/quota', {signal:ctrl.signal, cache:'no-store', credentials:'omit'});
      if (!response.ok) throw Error();
      const data = await response.json();
      if (request !== ctrl) return;
      if (data.aiConfigured === false) return render('ไม่ได้เปิด Workers AI · การแปลทั่วไปไม่ใช้โควตานี้');
      if (data.available && Number.isFinite(data.limit) && data.limit > 0 &&
          Number.isFinite(data.remaining) && data.remaining >= 0 && data.remaining <= data.limit) {
        const fmt = n => n.toLocaleString('th-TH');
        render('Workers AI เหลือ ' + fmt(data.remaining) + ' / ' + fmt(data.limit) + ' นิวรอน' +
          (data.exhaustedByWorker ? ' · พักใช้งานชั่วคราว' : ''), data);
      } else if (data.exhaustedByWorker) render('Workers AI พักใช้งาน · ยังไม่ทราบยอดคงเหลือ');
      else render('Workers AI ไม่แจ้งยอดคงเหลือ');
    } catch {
      if (request === ctrl) render('ตรวจโควตา Workers AI ไม่ได้ · แตะเพื่อลองใหม่');
    } finally { clearTimeout(timeout); }
  }
  const observer = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) refresh();
  });
  for (const card of cards) {
    card.innerHTML = '<strong></strong><span role="status"></span><progress aria-label="โควตา Workers AI คงเหลือ" hidden></progress>' +
      '<small>นับเฉพาะชั้นนี้บนเครื่อง · แอปไม่จำกัดจำนวนหน้า<br>นับใหม่ 07:00 น. เวลาไทย · แตะเพื่ออัปเดต</small>';
    card.onclick = refresh;
    observer.observe(card);
  }
  document.getElementById('setWorkerUrl')?.addEventListener('change', refresh);
  window.addEventListener('hanru-page-translated', showCount);
  window.addEventListener('storage', e => { if (e.key === key) showCount(); });
  document.addEventListener('visibilitychange', refresh);
}
