// Local estimates, based on the per-request rate chosen by the reader.
const key = 'hanru.usage.v1';
export function usage() {
  const date = new Date().toISOString().slice(0, 10);
  const empty = { date, day: 0, month: 0, calls: 0, hits: 0 };
  try {
    const item = JSON.parse(localStorage.getItem(key));
    if (item?.date?.slice(0, 7) === date.slice(0, 7))
      return { ...item, date, day: item.date === date ? item.day : 0 };
  } catch {}
  return empty;
}
export function cacheHit() {
  try {
    const u = usage();
    u.hits++;
    localStorage.setItem(key, JSON.stringify(u));
  } catch {}
}
export function estimate(count, s) {
  return (count * Number(s.requestPrice || 0)).toFixed(2);
}
export async function reserveGemini() {
  if (typeof localStorage === 'undefined') return;
  const reserve = () => {
    const s = JSON.parse(localStorage.getItem('mangathai_x_settings_v2') || '{}');
    const price = Number(s.requestPrice || 0);
    const u = usage();
    if (
      ((s.dailyLimit || s.monthlyLimit) && !price) ||
      (s.dailyLimit && u.day + price > s.dailyLimit + 1e-8) ||
      (s.monthlyLimit && u.month + price > s.monthlyLimit + 1e-8)
    )
      throw Object.assign(Error('ถึงงบประมาณ Gemini ที่ตั้งไว้แล้ว'), { code: 'BUDGET_LIMIT' });
    u.calls++;
    u.day += price;
    u.month += price;
    localStorage.setItem(key, JSON.stringify(u));
  };
  if (globalThis.navigator?.locks?.request) return navigator.locks.request('hanru.gemini.usage', reserve);
  reserve();
}
export function logIssue(error, area = 'app') {
  try {
    // Keep only categories. URLs, keys and private dialogue must never reach reports.
    const items = JSON.parse(localStorage.getItem('hanru.diagnostics') || '[]');
    const code = String(error?.code || error?.name || 'Error');
    items.unshift({
      at: new Date().toISOString(),
      area,
      code: /^[a-z0-9_]{1,40}$/i.test(code) ? code : 'Error',
      status: Number(error?.status) || 0
    });
    localStorage.setItem('hanru.diagnostics', JSON.stringify(items.slice(0, 80)));
  } catch {}
}
