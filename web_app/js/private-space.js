// Access lasts for this document. A one-use marker carries an intentional entry through navigation.
const entryKey = 'hanru.enterPrivate';
export const privateSpace = typeof sessionStorage !== 'undefined' && sessionStorage.getItem(entryKey) === '1';
if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(entryKey);
export const globalScope = privateSpace ? '__private_global__' : '__global__';
export function adultLabel(value = '') {
  return /(?:^|[^0-9])18\s*\+|🔞|\b(?:nsfw|hentai|pornographic|erotica)\b/i.test(String(value));
}
export const privateSeries = s => Boolean(s && (s.privateShelf || s.tone === 'adult_18' ||
  (s.privateShelf !== false && adultLabel(s.title))));
export const inShelf = s => Boolean(s) && privateSeries(s) === privateSpace;
export const allowedTone = tone => privateSpace || tone !== 'adult_18';
export function changeShelf(enter) {
  if (enter) sessionStorage.setItem(entryKey,'1');
  else sessionStorage.removeItem(entryKey);
  document.documentElement.classList.add('changing-shelf');
  location.replace(location.pathname);
}
let lockReader;
export function registerReaderLock(lock) { lockReader = lock; }
if (privateSpace) {
  document.documentElement.classList.add('private-space');
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    if (document.getElementById('readerOverlay')?.classList.contains('open') && lockReader?.()) return;
    changeShelf(false);
  });
  window.addEventListener('pagehide', () => document.documentElement.classList.add('changing-shelf'));
  window.addEventListener('pageshow', e => { if (e.persisted) changeShelf(false); });
}

// Move matching older browser entries before the browser builds its start screen.
export function separateHistory(terms) {
  const sensitive = row => {
    const value = JSON.stringify(row).toLowerCase();
    return adultLabel(value) || terms.some(term => term && value.includes(term.toLowerCase()));
  };
  const read = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
  };
  const split = (entries, target) => {
    const moved = entries.filter(sensitive);
    if (!moved.length) return entries;
    localStorage.setItem(target, JSON.stringify([...read(target,[]), ...moved]));
    return entries.filter(row=>!sensitive(row));
  };
  const recentKey = 'mangathai_x_browser_history_v1';
  const hist = read(recentKey,[]);
  const clean = split(hist,'hanru_private_history');
  if (hist !== clean) localStorage.setItem(recentKey,JSON.stringify(clean));
  const tabsKey = 'mangathai_x_browser_tabs_v1';
  const state = read(tabsKey,{tabs:[]});
  const moved = state.tabs.filter(sensitive);
  if (moved.length) {
    const privateTabs = read('hanru_private_tabs',{tabs:[]});
    privateTabs.tabs.push(...moved.filter(t=>!privateTabs.tabs.some(p=>p.id===t.id)));
    localStorage.setItem('hanru_private_tabs',JSON.stringify(privateTabs));
    state.tabs = state.tabs.filter(t=>!sensitive(t));
    localStorage.setItem(tabsKey,JSON.stringify(state));
  }
  return sensitive;
}
