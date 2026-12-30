// Access lasts for this document. A one-use marker carries an intentional entry through navigation.
const entryKey = 'hanru.enterPrivate';
export const privateSpace = typeof sessionStorage !== 'undefined' && sessionStorage.getItem(entryKey) === '1';
if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(entryKey);
const pendingKey = 'hanru.pendingPrivateInput';
export const pendingPrivateInput = privateSpace ? sessionStorage.getItem(pendingKey) : '';
if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(pendingKey);
export const shelfName = privateSpace ? 'ชั้นส่วนตัว' : 'ชั้นทั่วไป';
export const globalScope = privateSpace ? '__private_global__' : '__global__';
export function adultLabel(value = '') {
  return /(?:^|[^0-9])18\s*(?:\+|%2b)|🔞|\b(?:nsfw|hentai|pornographic|erotica|onahole|adults?[-_ ]only|newxtoon\d*)\b/i.test(String(value));
}
export const privateSeries = s => Boolean(s && (s.privateShelf || s.tone === 'adult_18' ||
  (s.privateShelf !== false && adultLabel(s.title))));
export const inShelf = s => Boolean(s) && privateSeries(s) === privateSpace;
export const allowedTone = tone => privateSpace || tone !== 'adult_18';
export function changeShelf(enter, input = '') {
  if (enter && input) sessionStorage.setItem(pendingKey,input);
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
  const matches = value => {
    const text = String(value || '').toLowerCase();
    return adultLabel(text) || terms.has(text) || terms.has(text.split(/[?#]/)[0]);
  };
  const sensitive = row => typeof row === 'string' ? matches(row) :
    [row?.value,row?.label,row?.title,row?.url,row?.query,row?.contentRating,row?.name].some(matches) ||
    (Array.isArray(row?.history) && row.history.some(sensitive)) ||
    (Array.isArray(row?.searchResults) && row.searchResults.some(sensitive));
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
  const shortcutsKey = 'hanru_browser_shortcuts';
  const shortcuts = read(shortcutsKey,[]);
  const visible = split(shortcuts,'hanru_private_shortcuts');
  if (visible !== shortcuts) localStorage.setItem(shortcutsKey,JSON.stringify(visible));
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
