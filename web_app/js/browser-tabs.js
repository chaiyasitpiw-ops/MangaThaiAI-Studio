import { addContentMonitor } from './browser-recovery.js';
import { recordTranslatedPages } from './daily-usage.js';
import { scopedSeries } from './chronology.js';
/**
 * Hanru — Interactive Multi-Tab All-Web Browser & Search
 */

import { adultLabel, globalScope, privateSpace, inShelf } from './private-space.js';
import { fetchJsonWithTimeout, formatMissingPagesTh, isCompleteImageTranslation, mapLimited, retryableTranslationError, splitTranslationBatches, stableBatchMarker } from './translation-reliability.js';
import { getSettings, saveSettings } from './db.js';
import { chapterBridge, validChapters, renderChapterPicker, carryChapterLinks } from './chapter-picker.js';
import { escapeHtml } from './dom-utils.js';

const STORAGE_TABS_KEY = privateSpace ? 'hanru_private_tabs' : 'mangathai_x_browser_tabs_v1';
const STORAGE_HISTORY_KEY = privateSpace ? 'hanru_private_history' : 'mangathai_x_browser_history_v1';
const MAX_TABS = 15;
const IS_MOBILE = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
const MAX_MOUNTED_IFRAMES = IS_MOBILE ? 2 : 4;
const MAX_TAB_HISTORY = 25;
const MAX_RECENT_HISTORY = 12;
const BLOCKED_AD_NAV_HOST_RE = /(?:^|\.)(?:juicyads\.com|jads\.co|massive-hall\.com|popads\.net|popcash\.net|exoclick\.com|exosrv\.com|magsrv\.com|realsrv\.com|hilltopads\.net|propellerads\.com|monetag\.com|adsterra\.com|highperformanceformat\.com|profitablegate\w*\.com|clickadu\.com|adcash\.com|trafficjunky\.net|onclkds\.com|pushame\.com|cougr\.com)$/i;

const AD_NETWORK = /(?:^|\.)(?:doubleclick\.net|googlesyndication\.com|googleadservices\.com|googletagservices\.com|adnxs\.com|adform\.net|taboola\.com|outbrain\.com|criteo\.com|criteo\.net|trafficstars\.com|popads\.net|adsterra\.com|adservice\.google\.com|ads\.yahoo\.com)$/i;
const TRACKERS = /(?:^|\.)(?:google-analytics\.com|googletagmanager\.com|hotjar\.com|connect\.facebook\.net|clarity\.ms)$/i;
const AD_ELEMENTS = 'ins.adsbygoogle,[data-ad-slot],[data-ad-client],.ad-banner,.ad-container,.ad-overlay,.ad-slot,.advertisement,[id^="google_ads_iframe_"],[id^="div-gpt-ad-"]';
const STRICT_ELEMENTS = ',.popup-ad,.floating-ad,.sponsored-links,.sticky-ads,.push-notification,.notification-prompt,iframe,object,embed';

export function blockedResource(raw, base, mode = 'normal') {
  if (!raw || mode === 'off') return false;
  try {
    let url = new URL(raw, base);
    if (url.pathname === '/image' && url.searchParams.has('url')) url = new URL(url.searchParams.get('url'), base);
    // Base64 image bytes can coincidentally contain path fragments like /AD/.
    if (url.protocol === 'data:' && /^image\//i.test(url.pathname)) return false;
    const host = url.hostname.replace(/\.$/, '');
    return BLOCKED_AD_NAV_HOST_RE.test(host) || AD_NETWORK.test(host)
      || /\/(?:ads?|adserver|adverts?|advertising|popunder|adshow\.php)(?:\/|$)/i.test(url.pathname)
      || (mode !== 'normal' && TRACKERS.test(host));
  } catch { return false; }
}

// Runs inside the isolated frame. Only examine newly inserted or modified elements.
function watchPageAds(selector, mode) {
  const attrs = ['src','href','data-src','data-original'];
  const resources = 'script,link,img,iframe,source,video,a';
  const query = selector + ',' + resources;
  function check(node) {
    if (node.matches(selector) || (node.matches(resources) &&
        attrs.some(attr => blockedResource(node.getAttribute(attr),document.baseURI,mode)))) {
      node.remove();
      return true;
    }
    return false;
  }
  new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target.isConnected) check(record.target);
        continue;
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || !node.isConnected || check(node)) continue;
        if (node.childElementCount) node.querySelectorAll(query).forEach(check);
      }
    }
  }).observe(document,{subtree:true, childList:true, attributes:true,
    attributeFilter:[...attrs,'class','id','data-ad-client','data-ad-slot']});
}

// Parse in a detached document. The result must only run in an opaque sandbox.
export function filterBrowserHtml(html, target, mode, imageEndpoint = '') {
  if (mode === 'off' && !imageEndpoint) return html;
  const doc = document.implementation.createHTMLDocument('');
  doc.documentElement.innerHTML = html;
  if (mode === 'off') {
    addContentMonitor(doc, imageEndpoint);
    return '<!doctype html>' + doc.documentElement.outerHTML;
  }
  const selector = AD_ELEMENTS + (mode === 'normal' ? '' : STRICT_ELEMENTS);
  const remove = query => doc.querySelectorAll(query).forEach(node => node.remove());
  remove(selector);
  remove('meta[http-equiv="refresh" i]');
  for (const node of doc.querySelectorAll('script[src],link[href],img,iframe[src],source,video[src],a[href]')) {
    if (['src','href','data-src','data-original'].some(attr => blockedResource(node.getAttribute(attr),target,mode))) {
      node.remove();
    }
  }
  if (mode === 'reader') {
    remove('script:not([data-mangax-bridge]),video,audio,aside,.sidebar,.comments,.social-share');
    for (const node of doc.querySelectorAll('*')) {
      for (const attr of [...node.attributes]) if (/^on/i.test(attr.name)) node.removeAttribute(attr.name);
    }
    for (const img of doc.images) {
      if (img.dataset.src) img.setAttribute('src', img.dataset.src);
    }
  }
  if (!doc.querySelector('base')) {
    const base = doc.createElement('base');
    base.href = target;
    doc.head.prepend(base);
  }
  const chapters = doc.createElement('script');
  chapters.textContent = chapterBridge;
  doc.querySelector('base').after(chapters);
  const style = doc.createElement('style');
  style.textContent = selector + '{display:none!important;pointer-events:none!important}';
  doc.head.append(style);
  // Only serialize our constants, never any URL or source HTML into executable code.
  const watcher = doc.createElement('script');
  const safeMode = ['normal','strict','reader'].includes(mode) ? mode : 'normal';
  watcher.textContent = '(()=>{const AD_NETWORK=' + AD_NETWORK + ',TRACKERS=' + TRACKERS +
    ',BLOCKED_AD_NAV_HOST_RE=' + BLOCKED_AD_NAV_HOST_RE + ';' + blockedResource.toString() +
    ';(' + watchPageAds.toString() + ')(' + JSON.stringify(selector) + ',' + JSON.stringify(safeMode) + ')})();';
  doc.head.prepend(watcher);
  addContentMonitor(doc, imageEndpoint);
  return '<!doctype html>' + doc.documentElement.outerHTML;
}

function isBlockedAdNavUrl(rawUrl) {
  try {
    const h = new URL(String(rawUrl || '').trim()).hostname.toLowerCase();
    return BLOCKED_AD_NAV_HOST_RE.test(h);
  } catch {
    return false;
  }
}

const browserPaths = {
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  arrow:'M4 12h16m-7-7 7 7-7 7',
  close:'m6 6 12 12M6 18 18 6',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  plus:'M4 12h16M12 4v16',
  paste:'M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8 12h8M8 16h5',
  history:'M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2',
  trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c-6 6-6 14 0 20 6-6 6-14 0-20Z',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  bubble:'M3 5h18v12H11l-5 4v-4H3zM7 9h10M7 13h6',
  code:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  community:'M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM17 4a4 4 0 0 1 0 7m1 3q4 1 4 6'
};
function browserIcon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${browserPaths[name]}"/></svg>`;
}
const siteIcons = {
  MD: browserIcon('book'), WT: browserIcon('bubble'), WK: 'W', PT: 'P',
  RD: browserIcon('community'), GH: browserIcon('code'), NX: browserIcon('book')
};
const QUICK_SITES = [
  ...(privateSpace ? [{ name: 'Newxtoon5', url: 'https://newxtoon5.com/', badge: 'NX' }] : []),
  { name: 'MangaDex', url: 'https://mangadex.org/', badge: 'MD' },
  { name: 'WEBTOON', url: 'https://www.webtoons.com/', badge: 'WT' },
  { name: 'Wikipedia ไทย', url: 'https://th.wikipedia.org/', badge: 'WK' },
  { name: 'Pantip', url: 'https://pantip.com/', badge: 'PT' },
  { name: 'Reddit', url: 'https://old.reddit.com/', badge: 'RD' },
  { name: 'GitHub', url: 'https://github.com/', badge: 'GH' }
];

function makeId(prefix = 'tab') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function getHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function classifyOmniboxInput(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { kind: 'empty', query: '' };

  let urlCandidate = '';
  if (/^https?:\/\//i.test(trimmed)) {
    urlCandidate = trimmed;
  } else if (!/\s/.test(trimmed) && /^([a-z0-9-]+(?:\.[a-z0-9-]+)+|localhost|127\.0\.0\.1)(?::\d+)?(?:[\/?#].*)?$/i.test(trimmed)) {
    urlCandidate = /^(?:localhost|127\.0\.0\.1)\b/i.test(trimmed) ? `http://${trimmed}` : `https://${trimmed}`;
  } else {
    return { kind: 'search', query: trimmed };
  }

  try {
    const u = new URL(urlCandidate);
    const path = u.pathname.toLowerCase();
    const isMangaDexChapter = /(?:^|\.)mangadex\.org$/i.test(u.hostname) && /^\/chapter\//i.test(path);
    const isChapterPath = /\/chapters?(?:\/|$)|\/ch(?:ap(?:ter)?)?[-_.]?\d+|\/ep(?:isode)?[-_\/.]?\d+|\/read\/|\/view\/|\/cap(?:itulo|ítulo)?[-_\/.]?\d+|\/(?:serie|series|manga|manhwa|manhua|comic|webtoon|obra)\/[^/]+\/\d+(?:\.\d+)?(?:\/\d+)?\/?$|\.html?$/i.test(path);
    if (isMangaDexChapter || isChapterPath) {
      return { kind: 'chapter', url: u.href };
    }
    return { kind: 'browse', url: u.href };
  } catch {
    return { kind: 'search', query: trimmed };
  }
}

export function parseSearchEngineNavUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    const h = u.hostname.toLowerCase();
    const p = u.pathname.toLowerCase();
    if (/^(?:www\.|m\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/.test(h)) {
      if (['/', '/webhp', '/ncr', '/search'].includes(p)) {
        const q = (u.searchParams.get('q') || '').trim();
        return q ? { kind: 'search', query: q } : { kind: 'home' };
      }
      return null;
    }
    if (/^(?:www\.|m\.)?bing\.com$/.test(h)) {
      if (['/', '/search'].includes(p)) {
        const q = (u.searchParams.get('q') || '').trim();
        return q ? { kind: 'search', query: q } : { kind: 'home' };
      }
      return null;
    }
    if (/^(?:www\.|html\.|lite\.)?duckduckgo\.com$/.test(h)) {
      if (['/', '/html', '/html/', '/lite', '/lite/'].includes(p)) {
        const q = (u.searchParams.get('q') || '').trim();
        return q ? { kind: 'search', query: q } : { kind: 'home' };
      }
      return null;
    }
    if (h === 'search.yahoo.com') {
      if (p === '/' || p.startsWith('/search')) {
        const q = (u.searchParams.get('p') || u.searchParams.get('q') || '').trim();
        return q ? { kind: 'search', query: q } : { kind: 'home' };
      }
      return null;
    }
  } catch {}
  return null;
}

function includeAdultResults(tab) {
  return privateSpace && (tab?.includeAdult ?? true);
}

// The RSS fallback sometimes returns a generic provider homepage for every hit.
// Keep regular search rankings intact and only check the fallback feed.
function relevantResults(data, query) {
  const hits = Array.isArray(data?.results) ? data.results : [];
  if (data?.engine !== 'multi-web') return hits;
  const terms = query.toLowerCase().replace(/18\s*\+/g, '').match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  if (!terms.length) return hits;
  return hits.filter(hit => {
    const text = [hit.title, hit.domain, hit.url, hit.snippet].join(' ').toLowerCase();
    return terms.some(term => text.includes(term));
  });
}

function directSearchLinks(query, includeAdult) {
  const q = encodeURIComponent(query);
  return `
    <a class="browser-google-link" target="_blank" rel="noopener noreferrer"
       href="https://www.google.com/search?q=${q}${includeAdult ? '&amp;safe=off' : ''}">Google ↗</a>
    <a class="browser-google-link" target="_blank" rel="noopener noreferrer"
       href="https://duckduckgo.com/?q=${q}${includeAdult ? '&amp;kp=-2' : ''}">DuckDuckGo ↗</a>`;
}

function normalizeBrowserOmnibox(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { kind: 'empty' };
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return { kind: 'url', url: new URL(trimmed).href };
    } catch {
      return { kind: 'search', query: trimmed };
    }
  }
  if (!/\s/.test(trimmed) && /^([a-z0-9-]+(?:\.[a-z0-9-]+)+|localhost|127\.0\.0\.1)(?::\d+)?(?:[\/?#].*)?$/i.test(trimmed)) {
    const proto = /^(?:localhost|127\.0\.0\.1)\b/i.test(trimmed) ? 'http://' : 'https://';
    try {
      return { kind: 'url', url: new URL(proto + trimmed).href };
    } catch {
      return { kind: 'search', query: trimmed };
    }
  }
  return { kind: 'search', query: trimmed };
}

function createFreshTab(overrides = {}) {
  return {
    id: makeId('tab'),
    mode: 'home',
    title: 'แท็บใหม่',
    url: '',
    query: '',
    history: [],
    historyIndex: -1,
    searchResults: [],
    searchNextCursor: '',
    searchEngine: '',
    detectedImages: [],
    isChapterPage: false,
    isSingleImagePage: false,
    detectedNextUrl: '',
    detectedPrevUrl: '',
    hasJsNextControl: false,
    hasJsPrevControl: false,
    pickMode: false,
    bannerDismissedUrl: '',
    blocked: false,
    pageLang: '',
    inPageState: 'idle',
    inPageShowingTranslated: false,
    inPageJobId: 0,
    inPageAbort: null,
    inPageTotalImages: 0,
    inPageDoneImages: 0,
    inPageTranslatedBubbles: 0,
    inPageTranslatedTexts: 0,
    inPagePhase: '',
    inPageUrl: '',
    updatedAt: Date.now(),
    ...overrides
  };
}

export function createBrowserTabs({
  showToast,
  onOpenChapterUrl,
  onBrowserPageSaved,
  offerPrivateShelf = () => showToast('เปิดจากชั้นส่วนตัวเพื่อดูรายการนี้'),
  onOverlayVisibilityChanged
}) {
  const overlay = document.getElementById('browserOverlay');
  const progressBar = document.getElementById('browserProgressBar');
  const progressFill = document.getElementById('browserProgressFill');
  const addressForm = document.getElementById('browserAddressForm');
  const addressLock = overlay?.querySelector('.browser-lock');
  const addressInput = document.getElementById('browserAddressInput');
  const suggestList = document.getElementById('browserSuggestList');
  const btnReload = document.getElementById('btnBrowserReload');
  const shield = document.getElementById('browserShield');
  // Do not store visited private hosts in shared preferences.
  const hostModes = new Map();
  const modeFor = tab => hostModes.get(getHostname(tab.url)) || 'normal';
  const cleanImages = (images, tab) => Array.isArray(images)
    ? images.filter(url => typeof url === 'string' && !blockedResource(url, tab.url, modeFor(tab))) : [];
  shield?.addEventListener('change', () => {
    const tab = getActiveTab();
    if (tab?.mode !== 'web') return;
    if (tab.inPageState === 'running') {
      shield.value = modeFor(tab);
      return showToast('หยุดแปลก่อนเปลี่ยนตัวกรอง');
    }
    hostModes.set(getHostname(tab.url), shield.value);
    btnReload.click();
  });
  const btnClose = document.getElementById('btnBrowserClose');
  const btnOpenExternal = document.getElementById('btnBrowserOpenExternal');

  const startView = document.getElementById('browserStartView');
  const searchView = document.getElementById('browserSearchView');
  const searchHeader = document.getElementById('browserSearchHeader');
  const searchMeta = document.getElementById('browserSearchMeta');
  const searchResultsEl = document.getElementById('browserSearchResults');
  const webView = document.getElementById('browserWebView');

  const chapterBanner = document.getElementById('browserChapterBanner');
  const chapterBannerText = document.getElementById('browserChapterBannerText');
  const btnOpenReaderBanner = document.getElementById('btnBrowserOpenReaderBanner');
  const btnTranslateBanner = document.getElementById('btnBrowserTranslateBanner');
  const btnBannerDismiss = document.getElementById('btnBrowserBannerDismiss');

  const btnBottomBack = document.getElementById('btnBrowserBottomBack');
  const btnBottomForward = document.getElementById('btnBrowserBottomForward');
  const btnHome = document.getElementById('btnBrowserHome');
  const btnPickImage = document.getElementById('btnBrowserPickImage');
  const btnTranslatePage = document.getElementById('btnBrowserTranslatePage');
  const btnTabsToggle = document.getElementById('btnBrowserTabsToggle');
  const browserTabCount = document.getElementById('browserTabCount');
  const btnNewTab = document.getElementById('btnBrowserNewTab');

  const tabsModal = document.getElementById('browserTabsModal');
  const btnCloseTabsModal = document.getElementById('btnCloseBrowserTabsModal');
  const btnModalNewTab = document.getElementById('btnBrowserModalNewTab');
  const btnCloseAllTabs = document.getElementById('btnBrowserCloseAllTabs');
  const tabsGrid = document.getElementById('browserTabsGrid');

  const navBadge = document.getElementById('navBrowserTabBadge');
  const readerTabCount = document.getElementById('readerTabCount');

  let state = loadPersistedState();
  let recentHistory = loadRecentHistory();
  let suggestSeq = 0;
  let suggestTimer = null;
  const pendingSteps = new Map();
  const pendingNavSteps = new Map();
  const pendingTranslatePayloads = new Map();

  function loadPersistedState() {
    try {
      const raw = localStorage.getItem(STORAGE_TABS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.tabs) && parsed.tabs.length) {
          const tabs = parsed.tabs.slice(0, MAX_TABS).map((t) => {
            const seNav = t?.mode === 'web' && t?.url ? parseSearchEngineNavUrl(t.url) : null;
            if (seNav?.kind === 'home') {
              return createFreshTab({
                ...t,
                mode: 'home',
                url: '',
                query: '',
                title: 'แท็บใหม่',
                detectedImages: [],
                isChapterPage: false,
                isSingleImagePage: false,
                detectedNextUrl: '',
                detectedPrevUrl: '',
                hasJsNextControl: false,
                hasJsPrevControl: false,
                pickMode: false,
                blocked: false
              });
            }
            if (seNav?.kind === 'search') {
              return createFreshTab({
                ...t,
                mode: 'search',
                url: '',
                query: seNav.query,
                title: `ค้นหา: ${seNav.query}`,
                detectedImages: [],
                isChapterPage: false,
                isSingleImagePage: false,
                detectedNextUrl: '',
                detectedPrevUrl: '',
                hasJsNextControl: false,
                hasJsPrevControl: false,
                pickMode: false,
                blocked: false
              });
            }
            return createFreshTab({
              ...t,
              title: t?.mode === 'home' ? 'แท็บใหม่' : (t?.title || 'แท็บใหม่'),
              detectedImages: [],
              isChapterPage: false,
              isSingleImagePage: false,
              detectedNextUrl: '',
              detectedPrevUrl: '',
              hasJsNextControl: false,
              hasJsPrevControl: false,
              pickMode: false,
              blocked: false
            });
          });
          const activeId = tabs.some((t) => t.id === parsed.activeTabId) ? parsed.activeTabId : tabs[0].id;
          return { tabs, activeTabId: activeId };
        }
      }
    } catch {}
    const initial = createFreshTab();
    return { tabs: [initial], activeTabId: initial.id };
  }

  function saveState() {
    try {
      const compactTabs = state.tabs.slice(0, MAX_TABS).map((t) => ({
        id: t.id,
        mode: t.mode,
        title: (t.title || 'แท็บใหม่').slice(0, 120),
        url: t.url || '',
        query: t.query || '',
        history: Array.isArray(t.history) ? t.history.slice(-MAX_TAB_HISTORY) : [],
        historyIndex: Number.isFinite(t.historyIndex) ? t.historyIndex : -1,
        searchResults: Array.isArray(t.searchResults) ? t.searchResults.slice(0, 20) : [],
        searchNextCursor: t.searchNextCursor || '',
        searchTerm: t.searchTerm || '',
        includeAdult: t.includeAdult,
        searchEngine: t.searchEngine || '',
        updatedAt: t.updatedAt || Date.now()
      }));
      localStorage.setItem(STORAGE_TABS_KEY, JSON.stringify({
        activeTabId: state.activeTabId,
        tabs: compactTabs
      }));
      return true;
    } catch { return false; }
  }

  function loadRecentHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(h => typeof h?.value === 'string' &&
        (h.kind === 'search' || (h.kind === 'url' && /^https?:\/\//i.test(h.value)))).slice(0, MAX_RECENT_HISTORY) : [];
    } catch {
      return [];
    }
  }

  function pushRecentHistory(entry) {
    if (!entry?.label) return;
    recentHistory = [
      { ...entry, ts: Date.now() },
      ...recentHistory.filter((item) => item.value !== entry.value || item.kind !== entry.kind)
    ].slice(0, MAX_RECENT_HISTORY);
    try {
      localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(recentHistory));
    } catch {}
  }

  function clearRecentHistory() {
    const scope = privateSpace ? 'ชั้นส่วนตัว' : 'ชั้นทั่วไป';
    if (!confirm('ล้างประวัติเข้าเว็บและค้นหาทั้งหมดใน'+scope+'บนเครื่องนี้หรือไม่? แท็บที่เปิดอยู่ คลัง คำแปล และตำแหน่งอ่านจะยังอยู่')) return false;
    recentHistory = [];
    // Retain only the current location in each open tab. The old Back/Forward
    // paths and imported URL suggestions must not survive the history clear.
    for (const tab of state.tabs) {
      tab.history = [{mode:tab.mode, url:tab.mode==='web'?tab.url||'':'', query:tab.mode==='search'?tab.query||'':''}];
      tab.historyIndex = 0;
      if (tab.mode !== 'search') {
        tab.searchResults = [];
        tab.searchNextCursor = '';
        tab.searchTerm = '';
      }
    }
    let ok = true;
    try {
      localStorage.removeItem(STORAGE_HISTORY_KEY);
      saveSettings({searchHistory:[]});
    } catch { ok = false; }
    ok = saveState() && ok;
    renderStartView();
    syncNavButtons(getActiveTab());
    showToast(ok ? 'ล้างประวัติเข้าเว็บและค้นหาแล้ว' : 'ล้างประวัติไม่สำเร็จทั้งหมด กรุณาลองอีกครั้ง');
    return ok;
  }

  function getActiveTab() {
    return state.tabs.find((t) => t.id === state.activeTabId) || state.tabs[0];
  }

  function getWorkerBase() {
    return (getSettings().workerUrl || '').trim().replace(/\/+$/, '');
  }

  function getBrowseProxyUrl(targetUrl) {
    const workerBase = getWorkerBase();
    if (!workerBase) return targetUrl;
    return `${workerBase}/browse?url=${encodeURIComponent(targetUrl)}`;
  }

  function setLoadingProgress(active, pct = 65) {
    if (!progressBar || !progressFill) return;
    progressBar.classList.toggle('active', Boolean(active));
    progressFill.style.width = active ? `${Math.min(98, Math.max(10, pct))}%` : '0%';
  }

  function updateTabCountBadges() {
    const countText = String(state.tabs.length);
    if (browserTabCount) browserTabCount.textContent = countText;
    if (navBadge) {
      navBadge.textContent = countText;
      navBadge.style.display = state.tabs.length > 1 ? 'inline-flex' : 'none';
    }
    if (readerTabCount) readerTabCount.textContent = countText;
  }

  function isTabTranslatedForCurrentUrl(tab) {
    return Boolean(
      tab &&
      tab.mode === 'web' &&
      tab.url &&
      (tab.inPageState === 'done' || tab.inPageState === 'stopped') &&
      tab.inPageUrl === tab.url &&
      (tab.inPageTranslatedBubbles > 0 || tab.inPageTranslatedTexts > 0)
    );
  }

  const picker = document.getElementById('browserChapterPicker');
  function syncPicker(tab) {
    const base = tab.mode === 'web' ? tab.url : '';
    const editing = document.activeElement === picker.querySelector('input') && picker.dataset.base === base;
    const draft = editing ? document.activeElement.value : '';
    picker.dataset.base = base;
    renderChapterPicker(picker,base,base ? tab.chapterLinks : [],url=>{
      if (tab !== getActiveTab() || tab.url !== base || blockedResource(url,base,modeFor(tab))) return;
      loadUrlOnTab(tab,url,{pushHist:true});
    });
    const input = picker.querySelector('input');
    if (editing && input) {
      input.value = draft;
      input.focus({preventScroll:true});
    }
  }

  function syncNavButtons(tab) {
    const canBack = Boolean(tab && tab.historyIndex > 0);
    const canForward = Boolean(tab && tab.historyIndex >= 0 && tab.historyIndex < tab.history.length - 1);
    if (btnBottomBack) btnBottomBack.disabled = !canBack;
    if (btnBottomForward) btnBottomForward.disabled = !canForward;
    if (btnReload) btnReload.disabled = !tab || tab.mode === 'home';
    if (btnOpenExternal) btnOpenExternal.hidden = !(tab && tab.mode === 'web' && tab.url);

    const canWeb = Boolean(tab && tab.mode === 'web' && tab.url && !tab.blocked);
    const count = tab?.detectedImages?.length || 0;
    if (btnPickImage) {
      btnPickImage.disabled = !canWeb;
      btnPickImage.classList.toggle('active', Boolean(canWeb && tab.pickMode));
    }
    if (btnTranslatePage) {
      btnTranslatePage.disabled = !canWeb && !tab?.blocked;
      btnTranslatePage.classList.remove('is-translating', 'is-translated', 'is-original');
      if (tab?.blocked) {
        btnTranslatePage.textContent = 'แปลจากรูป';
      } else if (!canWeb) {
        btnTranslatePage.textContent = '✨ แปลทั้งหน้า';
      } else if (tab.inPageState === 'running') {
        btnTranslatePage.classList.add('is-translating');
        btnTranslatePage.textContent = tab.inPageTotalImages > 0
          ? `⏳ แปล ${tab.inPageDoneImages}/${tab.inPageTotalImages} (หยุด)`
          : '⏳ กำลังแปล... (หยุด)';
      } else if (isTabTranslatedForCurrentUrl(tab)) {
        if (tab.inPageShowingTranslated) {
          btnTranslatePage.classList.add('is-translated');
          btnTranslatePage.textContent = '👁 ดูต้นฉบับ';
        } else {
          btnTranslatePage.classList.add('is-original');
          btnTranslatePage.textContent = '✨ แปลไทย';
        }
      } else if (count >= 1) {
        btnTranslatePage.textContent = `✨ แปลทั้งหน้า (${count} รูป)`;
      } else {
        btnTranslatePage.textContent = '✨ แปลทั้งหน้า';
      }
    }
  }

  function syncChapterBanner(tab) {
    if (!chapterBanner || !chapterBannerText) return;
    const canWeb = Boolean(tab && tab.mode === 'web' && tab.url && !tab.blocked);
    const count = canWeb ? (tab.detectedImages?.length || 0) : 0;
    const hasTx = canWeb && isTabTranslatedForCurrentUrl(tab);
    const running = canWeb && tab.inPageState === 'running';
    const shouldShow = canWeb && tab.bannerDismissedUrl !== tab.url && (count >= 1 || running || hasTx);

    if (!shouldShow) {
      chapterBanner.style.display = 'none';
      if (btnOpenReaderBanner) btnOpenReaderBanner.style.display = 'none';
      return;
    }

    if (running) {
      chapterBannerText.textContent = tab.inPagePhase || `กำลังแปลในหน้านี้ ${tab.inPageDoneImages}/${tab.inPageTotalImages}...`;
      if (btnTranslateBanner) btnTranslateBanner.textContent = '⏹ หยุดแปล';
      if (btnOpenReaderBanner) btnOpenReaderBanner.style.display = 'none';
    } else if (tab.inPagePending?.size && tab.inPageUrl === tab.url) {
      const pending = formatMissingPagesTh([...tab.inPagePending], 5);
      chapterBannerText.textContent = `⚠️ แปลแล้ว ${tab.inPageDoneImages}/${tab.inPageTotalImages} รูป • ${pending}`;
      if (btnTranslateBanner) btnTranslateBanner.textContent = 'แปลส่วนที่เหลือ (' + tab.inPagePending.size + ')';
      if (btnOpenReaderBanner) btnOpenReaderBanner.style.display = 'inline-flex';
    } else if (hasTx) {
      const parts = [];
      if (tab.inPageDoneImages > 0) parts.push(`${tab.inPageDoneImages} รูป`);
      if (tab.inPageTranslatedTexts > 0) parts.push(`${tab.inPageTranslatedTexts} ข้อความ`);
      const summary = parts.join(' • ');
      if (tab.inPageShowingTranslated) {
        chapterBannerText.textContent = summary ? `✅ แปลทั้งหน้าแล้ว (${summary})` : '✅ แปลทั้งหน้าแล้ว';
        if (btnTranslateBanner) btnTranslateBanner.textContent = '👁 ต้นฉบับ';
      } else {
        chapterBannerText.textContent = summary ? `กำลังแสดงต้นฉบับ (${summary})` : 'กำลังแสดงต้นฉบับ';
        if (btnTranslateBanner) btnTranslateBanner.textContent = '✨ แปลไทย';
      }
      if (btnOpenReaderBanner) btnOpenReaderBanner.style.display = count >= 2 ? 'inline-flex' : 'none';
    } else if (count === 1 && (tab.detectedNextUrl || tab.hasJsNextControl)) {
      chapterBannerText.textContent = 'พบภาพทีละรูป • แปลรูปนี้และกดดูรูปต่อไปได้ไม่จำกัด';
      if (btnTranslateBanner) btnTranslateBanner.textContent = '✨ แปล & ดูต่อ';
      if (btnOpenReaderBanner) btnOpenReaderBanner.style.display = 'none';
    } else if (count === 1) {
      chapterBannerText.textContent = 'พบ 1 รูปภาพในหน้านี้ • แปลในหน้านี้ได้ทันที';
      if (btnTranslateBanner) btnTranslateBanner.textContent = '✨ แปลทั้งหน้า';
      if (btnOpenReaderBanner) btnOpenReaderBanner.style.display = 'inline-flex';
    } else if (tab.isChapterPage && count >= 2) {
      chapterBannerText.textContent = `พบตอนมังงะ (${count} หน้า) • แปลในหน้านี้ได้เลย`;
      if (btnTranslateBanner) btnTranslateBanner.textContent = '✨ แปลทั้งหน้า';
      if (btnOpenReaderBanner) btnOpenReaderBanner.style.display = 'inline-flex';
    } else {
      chapterBannerText.textContent = `พบ ${count} รูปภาพ • แปลในหน้านี้ หรือแตะ 🎯 เลือกรูป`;
      if (btnTranslateBanner) btnTranslateBanner.textContent = '✨ แปลทั้งหน้า';
      if (btnOpenReaderBanner) btnOpenReaderBanner.style.display = 'inline-flex';
    }

    chapterBanner.style.display = 'flex';
  }

  function hideSuggestions() {
    if (!suggestList) return;
    suggestList.style.display = 'none';
    suggestList.innerHTML = '';
  }

  async function fetchAndRenderSuggestions(raw) {
    if (!suggestList) return;
    const q = String(raw || '').trim();
    const norm = normalizeBrowserOmnibox(q);
    if (!q || q.length < 2 || norm.kind === 'url' || (!privateSpace && adultLabel(q))) {
      hideSuggestions();
      return;
    }
    const workerBase = getWorkerBase();
    if (!workerBase) {
      hideSuggestions();
      return;
    }
    const seq = ++suggestSeq;
    try {
      const res = await fetch(`${workerBase}/suggest?q=${encodeURIComponent(q)}`);
      if (!res.ok || seq !== suggestSeq) return;
      const data = await res.json();
      if (seq !== suggestSeq || document.activeElement !== addressInput) return;
      const list = (Array.isArray(data?.suggestions) ? data.suggestions : [])
        .filter((s) => includeAdultResults(getActiveTab()) || !adultLabel(s))
        .slice(0, 7);
      if (!list.length) {
        hideSuggestions();
        return;
      }
      suggestList.innerHTML = list.map((item) => `
        <button type="button" class="browser-suggest-item" data-suggest-q="${escapeHtml(item)}">
          <span>🔎</span>
          <span class="browser-suggest-text">${escapeHtml(item)}</span>
        </button>
      `).join('');
      suggestList.style.display = 'flex';
      suggestList.querySelectorAll('[data-suggest-q]').forEach((btn) => {
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          const val = btn.dataset.suggestQ;
          if (addressInput) addressInput.value = val;
          hideSuggestions();
          navigateActiveToSearch(val);
          addressInput?.blur();
        });
      });
    } catch {
      hideSuggestions();
    }
  }

  function bindInlineSuggest({ inputEl, listEl, boxEl, clearBtnEl, onSubmitQuery }) {
    if (!inputEl || !listEl) return () => {};
    let timer = null;
    let seq = 0;
    let selected = -1;
    inputEl.setAttribute('role', 'combobox');
    inputEl.setAttribute('aria-controls', listEl.id);
    inputEl.setAttribute('aria-autocomplete', 'list');
    inputEl.setAttribute('aria-expanded', 'false');

    const syncClearBtn = () => {
      if (clearBtnEl) clearBtnEl.style.display = inputEl.value.trim() ? 'inline-flex' : 'none';
    };

    const hide = () => {
      clearTimeout(timer);
      seq++;
      selected = -1;
      inputEl.removeAttribute('aria-activedescendant');
      inputEl.setAttribute('aria-expanded', 'false');
      if (listEl) {
        listEl.style.display = 'none';
        listEl.innerHTML = '';
      }
      boxEl?.classList.remove('has-suggest');
    };

    const run = async (raw) => {
      if (!listEl) return;
      const q = String(raw || '').trim();
      const norm = normalizeBrowserOmnibox(q);
      if (!q || q.length < 2 || norm.kind === 'url' || (!privateSpace && adultLabel(q))) {
        hide();
        return;
      }
      const workerBase = getWorkerBase();
      if (!workerBase) {
        hide();
        return;
      }
      const mySeq = ++seq;
      try {
        const res = await fetch(`${workerBase}/suggest?q=${encodeURIComponent(q)}`);
        if (!res.ok || mySeq !== seq) return;
        const data = await res.json();
        if (mySeq !== seq || document.activeElement !== inputEl) return;
        const list = (Array.isArray(data?.suggestions) ? data.suggestions : [])
          .filter((s) => includeAdultResults(getActiveTab()) || !adultLabel(s))
          .slice(0, 6);
        if (!list.length) {
          hide();
          return;
        }
        listEl.innerHTML = list.map((item, i) => `
          <button type="button" role="option" tabindex="-1" id="${listEl.id}-${i}" class="browser-google-suggest-item" data-inline-suggest="${escapeHtml(item)}">
            <span class="browser-google-suggest-ico" aria-hidden="true">🔎</span>
            <span class="browser-google-suggest-text">${escapeHtml(item)}</span>
          </button>
        `).join('');
        listEl.style.display = 'flex';
        inputEl.setAttribute('aria-expanded', 'true');
        boxEl?.classList.add('has-suggest');
        listEl.querySelectorAll('[data-inline-suggest]').forEach((btn) => {
          btn.addEventListener('mousedown', (e) => e.preventDefault());
          btn.addEventListener('click', () => {
            const val = btn.dataset.inlineSuggest;
            inputEl.value = val;
            syncClearBtn();
            hide();
            inputEl.blur();
            onSubmitQuery(val);
          });
        });
      } catch {
        if (mySeq === seq) hide();
      }
    };

    syncClearBtn();
    inputEl.addEventListener('input', () => {
      syncClearBtn();
      hide();
      const val = inputEl.value || '';
      timer = setTimeout(() => run(val), 180);
    });
    inputEl.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      const options = listEl.children;
      if (options.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        selected = selected < 0 && step < 0 ? options.length - 1 : (selected + step + options.length) % options.length;
        for (const option of options) option.setAttribute('aria-selected', String(option === options[selected]));
        inputEl.setAttribute('aria-activedescendant', options[selected].id);
        options[selected].scrollIntoView({block:'nearest'});
      } else if (e.key === 'Enter' && options[selected]) {
        e.preventDefault();
        options[selected].click();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        hide();
      }
    });
    inputEl.addEventListener('blur', () => {
      // Allow a suggestion tap to finish without cancelling a refocused query.
      setTimeout(() => { if (document.activeElement !== inputEl) hide(); }, 160);
    });
    clearBtnEl?.addEventListener('click', () => {
      inputEl.value = '';
      syncClearBtn();
      hide();
      inputEl.focus();
    });

    return hide;
  }

  function renderStartView() {
    if (!startView) return;
    startView.innerHTML = `
      <div class="browser-start-page">
        <section class="browser-start-hero">
          <h1>วันนี้อ่านอะไรดี<span>?</span></h1>
          <form id="browserStartSearchForm" role="search" class="browser-google-search-wrap">
            <div id="browserStartSearchBox" class="browser-google-box">
              ${browserIcon('search')}
              <input id="browserStartSearchInput" type="text" inputmode="search" class="browser-start-search-input" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search" placeholder="ค้นหาชื่อเรื่อง หรือวางลิงก์" aria-label="ค้นหาชื่อเรื่อง เว็บไซต์ หรือวางลิงก์">
              <button type="button" id="btnBrowserStartClear" class="browser-google-clear" aria-label="ล้างคำค้นหา">${browserIcon('close')}</button>
              <button type="button" id="btnBrowserPaste" title="วางจากคลิปบอร์ด" aria-label="วางจากคลิปบอร์ด">${browserIcon('paste')}</button>
              <button type="submit" class="browser-start-go" aria-label="ค้นหาหรือเปิดลิงก์"><span>ค้นหา</span>${browserIcon('arrow')}</button>
            </div>
            <div id="browserStartSuggestList" class="browser-google-suggest" style="display:none;" role="listbox"></div>
          </form>
        </section>
        <section>
          <div class="browser-section-head">
            <h2>${browserIcon('grid')}ทางลัด</h2>
            <button type="button" id="btnAddShortcut" aria-expanded="false" aria-controls="browserShortcutForm">${browserIcon('plus')}เพิ่มทางลัด</button>
          </div>
          <form id="browserShortcutForm" hidden>
            <input name="site" maxlength="28" placeholder="ชื่อเว็บไซต์" aria-label="ชื่อเว็บไซต์" required>
            <input name="link" inputmode="url" autocapitalize="off" placeholder="ตัวอย่างเช่น example.com" aria-label="ลิงก์เว็บไซต์" required>
            <button type="submit">บันทึก</button>
            <button type="button" id="cancelShortcut">ยกเลิก</button>
          </form>
          <div class="browser-shortcuts"></div>
        </section>
        <section>
          <div class="browser-section-head">
            <h2>${browserIcon('history')}ประวัติล่าสุด</h2>
            <button type="button" id="btnBrowserClearRecent">${browserIcon('trash')}ล้างประวัติ</button>
          </div>
          <div class="browser-history-list"></div>
        </section>
      </div>
    `;
    startView.scrollTop = 0;
    bindShortcuts();
    renderRecent();
    startView.querySelector('#btnBrowserClearRecent').onclick = clearRecentHistory;
    const startForm = startView.querySelector('#browserStartSearchForm');
    const startInp = startView.querySelector('#browserStartSearchInput');
    const hideStartSuggest = bindInlineSuggest({
      inputEl: startInp,
      listEl: startView.querySelector('#browserStartSuggestList'),
      boxEl: startView.querySelector('#browserStartSearchBox'),
      clearBtnEl: startView.querySelector('#btnBrowserStartClear'),
      onSubmitQuery: (val) => navigateActiveToSearch(val)
    });

    const paste = startView.querySelector('#btnBrowserPaste');
    paste.hidden = !navigator.clipboard?.readText;
    paste.onclick = async () => {
      try {
        const text = (await navigator.clipboard.readText()).trim();
        if (!text) return showToast('คลิปบอร์ดไม่มีข้อความ');
        if (!startInp.isConnected || !overlay.classList.contains('is-start')) return;
        startInp.value = text;
        // Wait for explicit submission before sending clipboard text to a search provider.
        hideStartSuggest();
        startView.querySelector('#btnBrowserStartClear').style.display = 'inline-flex';
        startInp.focus();
      } catch {
        startInp.focus();
        showToast('วางลิงก์ในช่องค้นหาได้โดยตรง');
      }
    };
    startForm.onsubmit = (e) => {
      e.preventDefault();
      hideStartSuggest();
      const norm = normalizeBrowserOmnibox(startInp.value);
      if (norm.kind === 'url') navigateActiveToUrl(norm.url);
      else if (norm.kind === 'search') navigateActiveToSearch(norm.query);
      else startInp.focus();
    };
  }

  function bindShortcuts() {
    const list = startView.querySelector('.browser-shortcuts');
    const form = startView.querySelector('#browserShortcutForm');
    const toggle = startView.querySelector('#btnAddShortcut');
    const key = privateSpace ? 'hanru_private_shortcuts' : 'hanru_browser_shortcuts';
    let sites = [];
    try {
      sites = JSON.parse(localStorage.getItem(key) || '[]').filter(s =>
        s?.name && /^https?:\/\//i.test(s.url) && getHostname(s.url));
    } catch {}

    function render() {
      list.innerHTML = [...sites, ...QUICK_SITES].map((s, i) => `
        <div class="browser-shortcut">
          <button type="button" class="browser-shortcut-tile" data-browse-url="${escapeHtml(s.url)}" title="${escapeHtml(s.url)}">
            <span class="browser-site-icon" data-site="${i < sites.length ? 'custom' : s.badge}" aria-hidden="true">${i < sites.length ? browserIcon('globe') : siteIcons[s.badge]}</span>
            <span>${escapeHtml(s.name)}</span>
          </button>
          ${i < sites.length ? `<button type="button" class="remove-shortcut" data-remove="${i}" aria-label="ลบทางลัด ${escapeHtml(s.name)}">${browserIcon('close')}</button>` : ''}
        </div>`).join('');
    }
    function save(next) {
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        showToast('บันทึกทางลัดไม่ได้ กรุณาตรวจสอบพื้นที่จัดเก็บ');
        return false;
      }
      sites = next;
      render();
      return true;
    }
    function edit(open) {
      form.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (open) form.elements.site.focus();
      else { form.reset(); toggle.focus(); }
    }
    render();
    toggle.onclick = () => edit(form.hidden);
    form.querySelector('#cancelShortcut').onclick = () => edit(false);
    form.onsubmit = e => {
      e.preventDefault();
      const name = form.elements.site.value.trim();
      const {url} = normalizeBrowserOmnibox(form.elements.link.value);
      if (!name) return form.elements.site.focus();
      if (!url || new URL(url).username || new URL(url).password) {
        form.elements.link.focus();
        return showToast('ใส่ที่อยู่เว็บไซต์ที่ถูกต้อง เช่น example.com');
      }
      if (!privateSpace && [name,url].some(adultLabel)) return offerPrivateShelf(url);
      if ([...sites, ...QUICK_SITES].some(s => s.url === url)) return showToast('มีทางลัดนี้แล้ว');
      if (save([{name, url}, ...sites])) edit(false);
    };
    list.onclick = e => {
      const btn = e.target.closest('button');
      if (btn?.dataset.browseUrl) navigateActiveToUrl(btn.dataset.browseUrl);
      else if (btn?.dataset.remove !== undefined) {
        const index = Number(btn.dataset.remove);
        if (confirm('ลบทางลัด ' + sites[index].name + ' หรือไม่?')) save(sites.filter((_,i) => i !== index));
      }
    };
  }

  function renderRecent() {
    const list = startView.querySelector('.browser-history-list');
    list.innerHTML = recentHistory.map((h, i) => {
      const search = h.kind === 'search';
      const tab = !search && state.tabs.find(t => t.mode === 'web' && t.url === h.value);
      const label = tab?.title || h.label;
      const sub = search ? 'คำค้นหา' : h.value.replace(/^https?:\/\//i, '');
      const time = h.ts ? new Date(h.ts).toLocaleString('th-TH', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'}) : '';
      return `
        <div class="browser-history-row">
          <button type="button" class="browser-history-item" data-hist-val="${escapeHtml(h.value)}" title="${escapeHtml(h.value)}">
            <span class="history-symbol ${search ? 'query' : ''}">${browserIcon(search ? 'search' : 'globe')}</span>
            <span class="history-copy">
              <strong>${escapeHtml(label)}</strong>
              <span>${escapeHtml(sub)}</span>
            </span>
            ${tab ? '<span class="history-resume">กลับไปที่แท็บ</span>' : `<span class="history-time">${time}</span>`}
            ${browserIcon('arrow')}
          </button>
          <button type="button" class="history-remove" data-remove="${i}" aria-label="นำ ${escapeHtml(label)} ออกจากรายการล่าสุด" title="นำออกจากรายการล่าสุด">${browserIcon('close')}</button>
        </div>`;
    }).join('') || '<div class="browser-history-empty">เว็บไซต์และคำค้นหาล่าสุดจะแสดงที่นี่</div>';
    list.querySelectorAll('.browser-history-item').forEach((btn, i) => {
      const h = recentHistory[i];
      btn.onclick = () => {
        if (h.kind === 'search') return navigateActiveToSearch(h.value);
        const tab = state.tabs.find(t => t.mode === 'web' && t.url === h.value);
        if (tab) switchToTab(tab.id);
        else navigateActiveToUrl(h.value);
      };
    });
    list.querySelectorAll('[data-remove]').forEach(btn => {
      btn.onclick = () => {
        const next = recentHistory.filter((_,i) => i !== Number(btn.dataset.remove));
        try { localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(next)); }
        catch { return showToast('นำรายการออกไม่ได้'); }
        recentHistory = next;
        renderRecent();
      };
    });
  }

  function renderSearchHeader(query) {
    if (!searchHeader) return;
    const qStr = String(query || '');
    if (searchHeader.dataset.renderedQuery === qStr && searchHeader.firstElementChild) return;
    searchHeader.dataset.renderedQuery = qStr;
    searchHeader.innerHTML = `
      <button type="button" id="btnBrowserResultsGoogleHome" class="browser-google-mini-logo" aria-label="กลับหน้าแรกเบราว์เซอร์" title="กลับหน้าแรกเบราว์เซอร์">Hanru</button>
      <form id="browserResultsSearchForm" class="browser-results-search-form">
        <div class="browser-google-search-wrap">
          <div id="browserResultsSearchBox" class="browser-google-box is-compact">
            <input id="browserResultsSearchInput" type="text" inputmode="search" aria-label="ค้นหาหรือวางลิงก์" class="browser-start-search-input" value="${escapeHtml(qStr)}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search" placeholder="ค้นหาหรือวางลิงก์">
            <button type="button" id="btnBrowserResultsClear" class="browser-google-clear" aria-label="ล้างคำค้นหา" style="display:none;">✕</button>
            <button type="submit" class="browser-results-submit-btn" aria-label="ค้นหา">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            </button>
          </div>
          <div id="browserResultsSuggestList" class="browser-google-suggest" style="display:none;" role="listbox"></div>
        </div>
      </form>
    `;

    const resForm = searchHeader.querySelector('#browserResultsSearchForm');
    const resInp = searchHeader.querySelector('#browserResultsSearchInput');
    const resBox = searchHeader.querySelector('#browserResultsSearchBox');
    const resSuggest = searchHeader.querySelector('#browserResultsSuggestList');
    const resClear = searchHeader.querySelector('#btnBrowserResultsClear');
    const hideResSuggest = bindInlineSuggest({
      inputEl: resInp,
      listEl: resSuggest,
      boxEl: resBox,
      clearBtnEl: resClear,
      onSubmitQuery: (val) => navigateActiveToSearch(val)
    });

    searchHeader.querySelector('#btnBrowserResultsGoogleHome')?.addEventListener('click', goHomeOnActiveTab);
    resForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      hideResSuggest();
      const norm = normalizeBrowserOmnibox(resInp?.value || '');
      if (norm.kind === 'url') navigateActiveToUrl(norm.url);
      else if (norm.kind === 'search') navigateActiveToSearch(norm.query);
    });
  }

  function renderSearchView(tab, loading = false, errorMsg = '') {
    if (!searchView || !searchMeta || !searchResultsEl) return;
    renderSearchHeader(tab.query);
    if (loading) {
      searchMeta.textContent = `กำลังค้นหา "${tab.query}"...`;
      searchResultsEl.innerHTML = `
        <div class="browser-search-skeleton"></div>
        <div class="browser-search-skeleton"></div>
        <div class="browser-search-skeleton"></div>
      `;
      return;
    }
    const includeAdult = includeAdultResults(tab);
    const items = relevantResults({ results: tab.searchResults, engine: tab.searchEngine }, tab.searchTerm || tab.query)
      .filter(r=>includeAdult || ![r.title,r.url,r.snippet,r.contentRating].some(adultLabel));
    searchMeta.innerHTML = `
      <div class="browser-search-options">
        ${privateSpace ? `<label><input type="checkbox" id="browserIncludeAdult" ${includeAdult ? 'checked' : ''}> รวมผล 18+</label>` : '<span>ชั้นทั่วไป</span>'}
        ${directSearchLinks(tab.query, includeAdult)}
      </div>
      <span>${items.length} ผลลัพธ์สำหรับ “${escapeHtml(tab.query)}”</span>`;
    searchMeta.querySelector('#browserIncludeAdult')?.addEventListener('change', e => {
      tab.includeAdult = e.target.checked;
      runSearchOnTab(tab, tab.query, false);
    });
    if (errorMsg || !items.length) {
      searchResultsEl.innerHTML = errorMsg
        ? `<div class="notice-box" style="display:block;">${escapeHtml(errorMsg)}</div>`
        : '<div class="empty-hint" style="padding:24px 0;">ไม่พบผลที่ตรงกัน ลองค้นโดยตรงด้วย Google หรือ DuckDuckGo ด้านบน</div>';
      return;
    }

    const cardsHtml = items.map((item) => {
      const domain = item.domain || getHostname(item.url) || 'web';
      const initial = (domain[0] || 'W').toUpperCase();
      return `
        <article class="browser-result-card">
          <div class="browser-result-site-row">
            <span class="browser-result-site-ico" aria-hidden="true">${escapeHtml(initial)}</span>
            <div class="browser-result-site-meta">
              <span class="browser-result-domain-name">${escapeHtml(domain)}</span>
              <span class="browser-result-url">${escapeHtml(item.url)}</span>
            </div>
          </div>
          <button type="button" class="browser-result-title" data-open-url="${escapeHtml(item.url)}">${escapeHtml(item.title || item.url)}</button>
          ${item.snippet ? `<p class="browser-result-snippet">${escapeHtml(item.snippet)}</p>` : ''}
          <div class="browser-result-actions">
            <button type="button" class="btn btn-primary btn-sm" data-open-url="${escapeHtml(item.url)}">เปิดในแท็บนี้</button>
            <button type="button" class="btn btn-secondary btn-sm" data-newtab-url="${escapeHtml(item.url)}">↗ แท็บใหม่</button>
          </div>
        </article>
      `;
    }).join('');

    const moreHtml = tab.searchNextCursor
      ? `<button type="button" id="btnBrowserSearchMore" class="btn btn-secondary btn-block browser-load-more-btn">ดูผลลัพธ์เพิ่มเติม ↓</button>`
      : '';

    searchResultsEl.innerHTML = cardsHtml + moreHtml;

    searchResultsEl.querySelectorAll('[data-open-url]').forEach((btn) => {
      btn.addEventListener('click', () => navigateActiveToUrl(btn.dataset.openUrl));
    });
    searchResultsEl.querySelectorAll('[data-newtab-url]').forEach((btn) => {
      btn.addEventListener('click', () => openUrl(btn.dataset.newtabUrl, { newTab: true }));
    });
    const moreBtn = searchResultsEl.querySelector('#btnBrowserSearchMore');
    moreBtn?.addEventListener('click', async () => {
      moreBtn.disabled = true;
      moreBtn.textContent = 'กำลังโหลดเพิ่มเติม...';
      await runSearchOnTab(tab, tab.query, false, { appendCursor: tab.searchNextCursor });
    });
  }

  function disposeIframe(f) {
    if (!f) return;
    // The translations and their blob URLs live in this frame only.
    const owner = state.tabs.find(t => t.id === f.dataset.tabId);
    if (owner) cancelInPageTranslation(owner);
    clearTimeout(f.contentTimer);
    try { f.cancelLoad?.(); } catch {}
    try {
      f.removeAttribute('srcdoc');
      f.src = 'about:blank';
    } catch {}
    f.remove();
  }

  function pruneStaleIframes() {
    if (!webView) return;
    const frames = [...webView.querySelectorAll('iframe.browser-frame')];
    const validIds = new Set(state.tabs.filter((t) => t.mode === 'web').map((t) => t.id));
    for (const f of frames) {
      if (!validIds.has(f.dataset.tabId)) disposeIframe(f);
    }
    const remaining = [...webView.querySelectorAll('iframe.browser-frame')];
    if (remaining.length <= MAX_MOUNTED_IFRAMES) return;
    const byRecency = [...state.tabs]
      .filter((t) => t.mode === 'web')
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const keepIds = new Set(byRecency.slice(0, MAX_MOUNTED_IFRAMES).map((t) => t.id));
    keepIds.add(state.activeTabId);
    for (const f of remaining) {
      if (!keepIds.has(f.dataset.tabId)) disposeIframe(f);
    }
  }

  function syncBlockedOverlay(tab) {
    if (!webView) return;
    let bar = webView.querySelector('.browser-blocked-bar');
    const shouldShow = Boolean(tab && tab.mode === 'web' && (tab.blocked || tab.empty) && tab.url);
    if (!shouldShow) {
      if (bar) bar.style.display = 'none';
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'browser-blocked-bar';
      webView.appendChild(bar);
    }
    const key = JSON.stringify([tab.id,tab.url,Boolean(tab.blocked)]);
    if (bar.dataset.key === key && bar.style.display === 'flex') return;
    bar.dataset.key = key;
    const hint = tab.blocked ? 'เปิดเว็บในแอปไม่ได้ ลองเปิดเว็บต้นฉบับแล้วเลือกภาพหน้าจอที่ต้องการแปล'
      : 'ยังไม่พบเนื้อหา ลองโหลดใหม่หรือเปิดเว็บต้นฉบับ';
    bar.innerHTML = `<p role="status">${hint}</p><a class="btn btn-primary btn-sm" href="${escapeHtml(tab.url)}" target="_blank" rel="noopener noreferrer">เปิดเว็บต้นฉบับ ↗</a><button type="button" class="btn btn-secondary btn-sm" data-act="retry-blocked">ลองโหลดใหม่</button>`;
    bar.querySelector('[data-act="retry-blocked"]')?.addEventListener('click', () => {
      cancelInPageTranslation(tab, { reset: true });
      loadUrlOnTab(tab, tab.url, { pushHist: false, forceReload: true });
    });
    if (tab.empty && !tab.blocked) {
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'btn btn-secondary btn-sm';
      dismiss.textContent = 'ซ่อน';
      dismiss.onclick = () => { tab.empty = false; syncBlockedOverlay(tab); };
      bar.append(dismiss);
    }
    bar.style.display = 'flex';
  }

  function showWebFallback(tab) {
    cancelInPageTranslation(tab);
    tab.blocked = true;
    tab.isChapterPage = tab.isSingleImagePage = tab.pickMode = false;
    tab.detectedImages = [];
    if (tab !== getActiveTab()) return;
    setLoadingProgress(false);
    syncChapterBanner(tab);
    syncNavButtons(tab);
    syncBlockedOverlay(tab);
  }

  function suspendIframesForReader(keepTabId = null) {
    if (!webView) return;
    for (const f of webView.querySelectorAll('iframe.browser-frame')) {
      if (keepTabId && f.dataset.tabId === keepTabId) continue;
      disposeIframe(f);
    }
  }

  async function loadFilteredFrame(frame, url, mode, tab) {
    const proxy = getBrowseProxyUrl(url);
    const mangaDex = getHostname(url) === 'mangadex.org';
    // A blocked document can fire load just like a successful page.
    const expectContent = () => {
      frame.contentTimer = setTimeout(() => {
        if (!frame.isConnected || tab.mode !== 'web' || tab.blocked) return;
        tab.empty = true;
        if (tab === getActiveTab()) {
          setLoadingProgress(false);
          syncBlockedOverlay(tab);
        }
      }, 15000);
    };
    if (proxy === url || (mode === 'off' && !mangaDex)) {
      if (proxy !== url) expectContent();
      frame.src = proxy;
      return;
    }
    const controller = new AbortController();
    frame.cancelLoad = () => controller.abort();
    const timer = setTimeout(frame.cancelLoad, 25000);
    try {
      const res = await fetch(proxy, {signal:controller.signal, credentials:'omit'});
      if (!res.ok || !res.headers.get('Content-Type')?.toLowerCase().includes('text/html')) {
        if (frame.isConnected) showWebFallback(tab);
        return;
      }
      const html = await res.text();
      if (!frame.isConnected) return;
      if (!html.trim()) return showWebFallback(tab);
      const filtered = filterBrowserHtml(html, url, mode, mangaDex ? getWorkerBase() + '/image' : '');
      expectContent();
      frame.setAttribute('sandbox', 'allow-scripts allow-forms');
      // Never combine srcdoc and allow-same-origin with third-party scripts.
      frame.srcdoc = filtered;
    } catch {
      if (!frame.isConnected) return;
      if (mode === 'normal' && !controller.signal.aborted) {
        expectContent();
        frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-same-origin');
        frame.src = proxy;
        showToast('ใช้ตัวกรองพื้นฐานของเว็บแทนชั่วคราว');
      } else {
        showWebFallback(tab);
      }
    } finally { clearTimeout(timer); }
  }

  function ensureTabIframe(tab, forceReload = false) {
    if (!webView || !tab?.url) return null;
    let frame = webView.querySelector(`iframe.browser-frame[data-tab-id="${CSS.escape(tab.id)}"]`);
    // A reused WindowProxy can still deliver the previous chapter's queued messages.
    if (frame && (forceReload || frame.dataset.targetUrl !== tab.url || frame.dataset.filter !== modeFor(tab))) {
      disposeIframe(frame);
      frame = null;
      if (tab === getActiveTab()) {
        syncNavButtons(tab);
        syncChapterBanner(tab);
      }
    }
    if (!frame) {
      tab.empty = false;
      frame = document.createElement('iframe');
      frame.className = 'browser-frame';
      frame.dataset.tabId = tab.id;
      frame.setAttribute('sandbox', modeFor(tab) === 'off' ? 'allow-scripts allow-forms allow-same-origin' : 'allow-scripts allow-forms');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.addEventListener('load', () => {
        if (!frame.isConnected || (!frame.hasAttribute('srcdoc') && !frame.hasAttribute('src'))) return;
        if (tab.id === state.activeTabId) setLoadingProgress(false);
        try {
          frame.contentWindow?.postMessage({ type: 'mangax:extract' }, '*');
          if (tab.pickMode) frame.contentWindow?.postMessage({ type: 'mangax:pickMode', enabled: true }, '*');
        } catch {}
      });
      webView.appendChild(frame);
      pruneStaleIframes();
    }
    if (forceReload || frame.dataset.targetUrl !== tab.url) {
      frame.dataset.targetUrl = tab.url;
      setLoadingProgress(true, 62);
      frame.dataset.filter = modeFor(tab);
      loadFilteredFrame(frame, tab.url, frame.dataset.filter, tab);
    }
    return frame;
  }

  function syncActiveView(reloadFrame = false) {
    const tab = getActiveTab();
    if (!tab) return;
    hideSuggestions();
    const home = tab.mode === 'home';
    if (overlay && overlay.classList.contains('is-start') !== home) {
      overlay.classList.toggle('is-start', home);
      // Share the same navigation controls in the start header and the reading toolbar.
      const nav = btnHome.parentElement;
      const tabs = btnNewTab.parentElement;
      const footer = overlay.querySelector('.browser-bottom-bar');
      if (home) btnClose.before(nav, tabs);
      else { footer.prepend(nav); footer.append(tabs); }
    }
    updateTabCountBadges();
    syncPicker(tab);
    syncNavButtons(tab);
    syncChapterBanner(tab);

    if (shield) {
      shield.hidden = tab.mode !== 'web';
      shield.value = modeFor(tab);
    }
    if (addressLock) {
      addressLock.innerHTML = tab.mode === 'web'
        ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>'
        : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    }
    if (addressInput) {
      addressInput.value = tab.mode === 'search' ? tab.query : tab.mode === 'web' ? tab.url : '';
    }

    if (startView) startView.style.display = tab.mode === 'home' ? 'block' : 'none';
    if (searchView) searchView.style.display = tab.mode === 'search' ? 'block' : 'none';
    if (webView) webView.style.display = tab.mode === 'web' ? 'block' : 'none';

    if (tab.mode === 'home') {
      setLoadingProgress(false);
      renderStartView();
    } else if (tab.mode === 'search') {
      setLoadingProgress(false);
      renderSearchView(tab);
    } else if (tab.mode === 'web') {
      const frame = ensureTabIframe(tab, reloadFrame);
      webView.querySelectorAll('iframe.browser-frame').forEach((f) => {
        f.style.display = f === frame ? 'block' : 'none';
      });
    }
    syncBlockedOverlay(tab);
    renderTabsModal();
  }

  function pushTabHistoryEntry(tab, entry) {
    if (!tab) return;
    const base = Array.isArray(tab.history) ? tab.history.slice(0, tab.historyIndex + 1) : [];
    const last = base[base.length - 1];
    if (last && last.mode === entry.mode && last.url === entry.url && last.query === entry.query) {
      tab.historyIndex = base.length - 1;
      tab.history = base;
      return;
    }
    base.push({ mode: entry.mode, url: entry.url || '', query: entry.query || '' });
    if (base.length > MAX_TAB_HISTORY) base.shift();
    tab.history = base;
    tab.historyIndex = base.length - 1;
  }

  function cancelInPageTranslation(tab, { reset = true } = {}) {
    if (!tab) return;
    tab.inPageJobId = (tab.inPageJobId || 0) + 1;
    if (tab.inPageAbort) {
      try { tab.inPageAbort.abort(); } catch {}
      tab.inPageAbort = null;
    }
    if (reset) {
      tab.inPageState = 'idle';
      tab.inPageShowingTranslated = false;
      tab.inPageTotalImages = 0;
      tab.inPagePending = null;
      tab.inPageRetry = null;
      tab.inPageDoneImages = 0;
      tab.inPageTranslatedBubbles = 0;
      tab.inPageTranslatedTexts = 0;
      tab.inPagePhase = '';
      tab.inPageUrl = '';
    } else if (tab.inPageTranslatedBubbles > 0 || tab.inPageTranslatedTexts > 0) {
      tab.inPageState = 'stopped';
      tab.inPageShowingTranslated = true;
      if (!tab.inPageUrl) tab.inPageUrl = tab.url || '';
    } else {
      tab.inPageState = 'idle';
      tab.inPageShowingTranslated = false;
      tab.inPagePhase = '';
      tab.inPageUrl = '';
    }
  }

  async function runSearchOnTab(tab, query, pushHist = true, { appendCursor = '' } = {}) {
    const q = String(query || '').trim();
    if (!q || !tab) return;
    hideSuggestions();
    if (!privateSpace && adultLabel(q)) return offerPrivateShelf(q);
    const isAppend = Boolean(appendCursor);
    if (!isAppend) {
      cancelInPageTranslation(tab, { reset: true });
      tab.pageLang = '';
    }
    tab.mode = 'search';
    tab.query = q;
    tab.url = '';
    tab.title = `ค้นหา: ${q}`;
    tab.detectedImages = [];
    tab.isChapterPage = false;
    tab.isSingleImagePage = false;
    tab.detectedNextUrl = '';
    tab.detectedPrevUrl = '';
    tab.hasJsNextControl = false;
    tab.hasJsPrevControl = false;
    tab.pickMode = false;
    tab.blocked = false;
    tab.updatedAt = Date.now();
    if (!isAppend) {
      tab.searchResults = [];
      tab.searchNextCursor = '';
      tab.searchTerm = q;
      tab.searchEngine = '';
      if (pushHist) pushTabHistoryEntry(tab, { mode: 'search', query: q });
      if (pushHist) pushRecentHistory({ kind: 'search', value: q, label: q, sub: 'ค้นหาเว็บ' });
    }
    saveState();

    const request = Symbol();
    tab.searchRequest = request;
    const isCurrent = () => tab.searchRequest === request && tab.mode === 'search' && tab.query === q;
    if (tab.id === state.activeTabId) {
      if (!isAppend) {
        syncActiveView();
        renderSearchView(tab, true);
      }
      setLoadingProgress(true, 55);
    }

    const workerBase = getWorkerBase();
    if (!workerBase) {
      if (tab.id === state.activeTabId) {
        setLoadingProgress(false);
        renderSearchView(tab, false, 'กรุณาตั้งค่า Cloudflare Worker URL ในหน้าตั้งค่าก่อนใช้ค้นหา');
      }
      return;
    }

    try {
      const includeAdult = includeAdultResults(tab);
      const search = async (term) => {
        const url = new URL(workerBase + '/search');
        url.searchParams.set('q', term);
        if (appendCursor) url.searchParams.set('cursor', appendCursor);
        if (includeAdult) url.searchParams.set('safe', 'off');
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Search HTTP ${res.status}`);
        const data = await res.json();
        const results = relevantResults(data, term).filter(r =>
          includeAdult || ![r.title, r.url, r.snippet, r.contentRating].some(adultLabel));
        return { ...data, results };
      };
      let data = await search(tab.searchTerm || q);
      if (!isCurrent()) return;
      // Retry mixed Thai / Latin queries using the alternate spelling, including on pagination.
      const alternate = q.replace(/โดจิน(?:ชิ)?/g, 'doujinshi');
      if (!isAppend && !data.results.length && !data.nextCursor && alternate !== q) {
        data = await search(alternate);
        if (!isCurrent()) return;
        tab.searchTerm = alternate;
      }
      const incoming = data.results;
      if (isAppend) {
        const seen = new Set(tab.searchResults.map((r) => r.url));
        for (const item of incoming) {
          if (item?.url && !seen.has(item.url)) {
            seen.add(item.url);
            tab.searchResults.push(item);
          }
        }
      } else {
        tab.searchResults = incoming;
      }
      tab.searchNextCursor = data?.nextCursor || '';
      tab.searchEngine = data?.engine || '';
      tab.updatedAt = Date.now();
      saveState();
      if (tab.id === state.activeTabId) {
        setLoadingProgress(false);
        renderSearchView(tab, false);
      }
    } catch (err) {
      if (isCurrent() && tab.id === state.activeTabId) {
        setLoadingProgress(false);
        if (isAppend) {
          showToast(`โหลดผลลัพธ์เพิ่มไม่สำเร็จ: ${err?.message || err}`);
          renderSearchView(tab, false);
        } else {
          renderSearchView(tab, false, `ค้นหาไม่สำเร็จ: ${err?.message || err}`);
        }
      }
    }
  }

  function loadUrlOnTab(tab, url, { pushHist = true, forceReload = false } = {}) {
    if (!tab || !url) return;
    let cleanUrl = String(url).trim();
    try {
      cleanUrl = new URL(cleanUrl).href;
    } catch {
      return;
    }
    if (!privateSpace && adultLabel(cleanUrl)) return offerPrivateShelf(cleanUrl);
    const seNav = parseSearchEngineNavUrl(cleanUrl);
    if (seNav?.kind === 'search') {
      runSearchOnTab(tab, seNav.query, pushHist);
      return;
    }
    if (seNav?.kind === 'home') {
      hideSuggestions();
      cancelInPageTranslation(tab, { reset: true });
      tab.pageLang = '';
      tab.mode = 'home';
      tab.url = '';
      tab.query = '';
      tab.title = 'แท็บใหม่';
      tab.detectedImages = [];
      tab.isChapterPage = false;
      tab.isSingleImagePage = false;
      tab.detectedNextUrl = '';
      tab.detectedPrevUrl = '';
      tab.hasJsNextControl = false;
      tab.hasJsPrevControl = false;
      tab.pickMode = false;
      tab.blocked = false;
      tab.updatedAt = Date.now();
      if (pushHist) pushTabHistoryEntry(tab, { mode: 'home' });
      saveState();
      if (tab.id === state.activeTabId) {
        syncActiveView();
        document.getElementById('browserStartSearchInput')?.focus();
      }
      return;
    }
    hideSuggestions();
    if (forceReload || tab.mode !== 'web' || tab.url !== cleanUrl) {
      cancelInPageTranslation(tab, { reset: true });
      tab.pageLang = '';
    }
    const host = getHostname(cleanUrl) || cleanUrl;
    const sameUrl = tab.url === cleanUrl;
    tab.chapterLinks = tab.mode === 'web' && !forceReload
      ? carryChapterLinks(tab.url,cleanUrl,tab.chapterLinks) : [];
    tab.mode = 'web';
    tab.url = cleanUrl;
    tab.query = '';
    tab.title = sameUrl && tab.title && tab.title !== 'Google' && tab.title !== 'แท็บใหม่' ? tab.title : host;
    tab.detectedImages = [];
    tab.isChapterPage = false;
    tab.isSingleImagePage = false;
    tab.detectedNextUrl = '';
    tab.detectedPrevUrl = '';
    tab.hasJsNextControl = false;
    tab.hasJsPrevControl = false;
    tab.pickMode = false;
    tab.bannerDismissedUrl = '';
    tab.blocked = false;
    tab.updatedAt = Date.now();
    if (pushHist) pushTabHistoryEntry(tab, { mode: 'web', url: cleanUrl });
    if (pushHist) pushRecentHistory({ kind: 'url', value: cleanUrl, label: host, sub: cleanUrl.slice(0, 60) });
    saveState();
    if (tab.id === state.activeTabId) {
      syncActiveView(forceReload);
    }
  }

  function navigateActiveToUrl(url) {
    const tab = getActiveTab();
    loadUrlOnTab(tab, url, { pushHist: true });
  }

  function navigateActiveToSearch(query) {
    const tab = getActiveTab();
    runSearchOnTab(tab, query, true);
  }

  function addTab({ makeActive = true, mode = 'home' } = {}) {
    if (state.tabs.length >= MAX_TABS) {
      const nonActive = state.tabs.filter((t) => t.id !== state.activeTabId).sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
      if (nonActive.length) closeTabById(nonActive[0].id);
    }
    const tab = createFreshTab({ mode });
    state.tabs.push(tab);
    if (makeActive) state.activeTabId = tab.id;
    saveState();
    syncActiveView();
    return tab;
  }

  function switchToTab(tabId) {
    if (!state.tabs.some((t) => t.id === tabId)) return;
    state.activeTabId = tabId;
    const tab = getActiveTab();
    if (tab) tab.updatedAt = Date.now();
    saveState();
    syncActiveView();
  }

  function closeTabById(tabId) {
    const tab = state.tabs.find((t) => t.id === tabId);
    if (tab) cancelInPageTranslation(tab, { reset: true });
    const frame = webView?.querySelector(`iframe.browser-frame[data-tab-id="${CSS.escape(tabId)}"]`);
    if (frame) disposeIframe(frame);
    const idx = state.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    state.tabs.splice(idx, 1);
    if (!state.tabs.length) {
      const fresh = createFreshTab();
      state.tabs.push(fresh);
      state.activeTabId = fresh.id;
    } else if (state.activeTabId === tabId) {
      const next = state.tabs[Math.min(idx, state.tabs.length - 1)];
      state.activeTabId = next.id;
    }
    saveState();
    syncActiveView();
  }

  function closeAllTabs() {
    for (const t of state.tabs) cancelInPageTranslation(t, { reset: true });
    webView?.querySelectorAll('iframe.browser-frame').forEach((f) => disposeIframe(f));
    const fresh = createFreshTab();
    state.tabs = [fresh];
    state.activeTabId = fresh.id;
    saveState();
    syncActiveView();
  }

  function renderTabsModal() {
    if (!tabsGrid) return;
    tabsGrid.innerHTML = state.tabs.map((t) => {
      const active = t.id === state.activeTabId;
      const icon = t.mode === 'search' ? '🔎' : t.mode === 'web' ? '🌐' : '🔎';
      const sub = t.mode === 'search' ? t.query : t.mode === 'web' ? t.url : 'Hanru';
      const imgCount = t.detectedImages?.length || 0;
      return `
        <div class="browser-tab-card ${active ? 'active' : ''}" data-select-tab="${escapeHtml(t.id)}">
          <div class="browser-tab-card-head">
            <span class="browser-tab-icon">${icon}</span>
            <span class="browser-tab-title">${escapeHtml(t.title || 'แท็บใหม่')}</span>
            <button type="button" class="browser-tab-close" data-close-tab="${escapeHtml(t.id)}" aria-label="ปิดแท็บ">✕</button>
          </div>
          <div class="browser-tab-url">${escapeHtml(sub)}</div>
          ${imgCount >= 1 ? `<div class="browser-tab-img-badge">📸 ${imgCount} รูป</div>` : ''}
        </div>
      `;
    }).join('');

    tabsGrid.querySelectorAll('[data-select-tab]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target?.closest?.('[data-close-tab]')) return;
        switchToTab(card.dataset.selectTab);
        closeTabsModal();
        openOverlayOnly();
      });
    });
    tabsGrid.querySelectorAll('[data-close-tab]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTabById(btn.dataset.closeTab);
      });
    });
  }

  function openOverlayOnly() {
    if (!overlay) return;
    overlay.classList.add('open');
    document.body.classList.add('overlay-active');
    onOverlayVisibilityChanged?.();
    syncActiveView();
  }

  function openBrowser() {
    const cur = getActiveTab();
    if (!cur || cur.mode !== 'home') {
      const existingHome = state.tabs.find((t) => t.mode === 'home');
      if (existingHome) {
        state.activeTabId = existingHome.id;
        existingHome.updatedAt = Date.now();
        saveState();
      } else {
        addTab({ makeActive: true, mode: 'home' });
      }
    }
    openOverlayOnly();
    if (!IS_MOBILE) {
      document.getElementById('browserStartSearchInput')?.focus();
    }
  }

  function goHomeOnActiveTab() {
    const tab = getActiveTab();
    if (!tab) return;
    cancelInPageTranslation(tab, { reset: true });
    tab.pageLang = '';
    tab.mode = 'home';
    tab.title = 'แท็บใหม่';
    tab.url = '';
    tab.query = '';
    tab.detectedImages = [];
    tab.isChapterPage = false;
    tab.isSingleImagePage = false;
    tab.detectedNextUrl = '';
    tab.detectedPrevUrl = '';
    tab.hasJsNextControl = false;
    tab.hasJsPrevControl = false;
    tab.pickMode = false;
    tab.blocked = false;
    tab.updatedAt = Date.now();
    pushTabHistoryEntry(tab, { mode: 'home' });
    saveState();
    syncActiveView();
  }

  function closeBrowser() {
    hideSuggestions();
    closeTabsModal();
    if (!overlay) return;
    overlay.classList.remove('open');
    onOverlayVisibilityChanged?.();
  }

  function openTabsModal() {
    renderTabsModal();
    if (tabsModal) {
      tabsModal.classList.add('open');
      tabsModal.setAttribute('aria-hidden', 'false');
    }
  }

  function closeTabsModal() {
    if (!tabsModal) return;
    tabsModal.classList.remove('open');
    tabsModal.setAttribute('aria-hidden', 'true');
  }

  function stepHistory(delta) {
    const tab = getActiveTab();
    if (!tab || !Array.isArray(tab.history)) return;
    const nextIdx = tab.historyIndex + delta;
    if (nextIdx < 0 || nextIdx >= tab.history.length) return;
    tab.historyIndex = nextIdx;
    const entry = tab.history[nextIdx];
    if (entry.mode === 'search') {
      runSearchOnTab(tab, entry.query, false);
    } else if (entry.mode === 'web') {
      loadUrlOnTab(tab, entry.url, { pushHist: false });
    } else {
      cancelInPageTranslation(tab, { reset: true });
      tab.pageLang = '';
      tab.mode = 'home';
      tab.title = 'แท็บใหม่';
      tab.url = '';
      tab.query = '';
      tab.detectedImages = [];
      tab.isChapterPage = false;
      tab.isSingleImagePage = false;
      tab.hasJsNextControl = false;
      tab.hasJsPrevControl = false;
      tab.pickMode = false;
      saveState();
      syncActiveView();
    }
  }

  async function translateCurrentTab(opts = {}) {
    const tab = getActiveTab();
    if (!tab || tab.mode !== 'web' || !tab.url) {
      showToast('กรุณาเปิดหน้าเว็บหรือรูปที่ต้องการแปลก่อน');
      return;
    }
    const imgs = Array.isArray(opts.images) && opts.images.length
      ? opts.images
      : (Array.isArray(tab.detectedImages) ? tab.detectedImages : []);
    const nextUrl = opts.nextPageUrl ?? tab.detectedNextUrl ?? '';
    const prevUrl = opts.prevPageUrl ?? tab.detectedPrevUrl ?? '';
    const hasJsNext = Boolean(opts.hasJsNextControl ?? tab.hasJsNextControl);
    const streamMode = Boolean(
      opts.streamMode ?? (imgs.length === 1 || tab.isSingleImagePage || hasJsNext || Boolean(nextUrl && !tab.isChapterPage))
    );
    const keepTabId = (streamMode && hasJsNext) ? tab.id : null;
    try {
      const detected = imgs.length ? {
        title: tab.title || getHostname(tab.url),
        coverUrl: imgs[0],
        chapterLinks: tab.chapterLinks || [],
        nextChapterUrl: nextUrl,
        prevChapterUrl: prevUrl,
        nextPageUrl: nextUrl,
        prevPageUrl: prevUrl,
        sourceUrl: tab.url,
        images: imgs,
        referer: tab.url,
        streamMode,
        startPageIndex: Number.isInteger(opts.startPageIndex) ? opts.startPageIndex : 0,
        singleImagePick: Number.isInteger(opts.startPageIndex),
        sourceTabId: tab.id,
        hasJsNextControl: hasJsNext
      } : null;
      const opening = onOpenChapterUrl(tab.url, detected);
      closeBrowser();
      suspendIframesForReader(keepTabId);
      const ok = await opening;
      if (ok === false) {
        openOverlayOnly();
        if (!imgs.length && tab === getActiveTab()) showWebFallback(tab);
      }
    } catch (err) {
      showToast(err?.message || 'เปิดหน้าแปลไม่สำเร็จ', 3500);
      openOverlayOnly();
    }
  }

  function requestFrameTranslatePayload(tab, frame) {
    if (!tab || !frame?.contentWindow) return Promise.resolve(null);
    const reqId = makeId('txp');
    return new Promise((resolve) => {
      const cleanup = () => {
        clearTimeout(timer);
        pendingTranslatePayloads.delete(reqId);
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve(null);
      }, 3500);
      pendingTranslatePayloads.set(reqId, (payload) => {
        cleanup();
        resolve(payload);
      });
      try {
        frame.contentWindow.postMessage({ type: 'mangax:collectForTranslate', reqId }, '*');
      } catch {
        cleanup();
        resolve(null);
      }
    });
  }

  function toggleInPageTranslateView(tab, showTranslated) {
    if (!tab) return;
    tab.inPageShowingTranslated = Boolean(showTranslated);
    const frame = webView?.querySelector(`iframe.browser-frame[data-tab-id="${CSS.escape(tab.id)}"]`);
    try {
      frame?.contentWindow?.postMessage({ type: 'mangax:setTranslateView', showTranslated: tab.inPageShowingTranslated }, '*');
    } catch {}
    if (tab.id === state.activeTabId) {
      syncNavButtons(tab);
      syncChapterBanner(tab);
    }
  }

  function normalizeImgLangCode(lang) {
    const l = String(lang || '').toLowerCase().split(/[-_]/)[0];
    if (!l || l === 'auto') return '';
    if (l === 'ja' || l === 'jp') return 'jp';
    if (l === 'ko' || l === 'kr') return 'kr';
    if (l === 'zh' || l === 'cn') return 'cn';
    if (['es','ru','en','pt','vi','id','fr','de'].includes(l)) return l;
    return '';
  }

  function normalizeWebGtxLangCode(lang) {
    const l = String(lang || '').toLowerCase().split(/[-_]/)[0];
    if (!l || l === 'auto') return 'auto';
    if (l === 'jp') return 'ja';
    if (l === 'kr') return 'ko';
    if (l === 'cn' || l === 'zh') return 'zh-CN';
    return l;
  }

  function resolveMyMemoryLang(text, sl = 'auto') {
    const l = normalizeWebGtxLangCode(sl);
    if (l && l !== 'auto') return l;
    const s = String(text || '');
    if (/[\uAC00-\uD7AF]/.test(s)) return 'ko';
    if (/[\u3040-\u30FF]/.test(s)) return 'ja';
    if (/[\u4E00-\u9FFF]/.test(s)) return 'zh-CN';
    if (/[\u0400-\u04FF]/.test(s)) return 'ru';
    return 'en';
  }

  async function translateWebTextMyMemory(raw, sl, signal) {
    const mmSl = resolveMyMemoryLang(raw, sl);
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(raw.slice(0, 500))}&langpair=${encodeURIComponent(mmSl)}|th`;
    const d = await fetchJsonWithTimeout(url, { signal }, 6000);
    const status = Number(d?.responseStatus || 0);
    const th = String(d?.responseData?.translatedText || '').trim();
    if ((status && status !== 200) || !th || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(th)) return '';
    return th;
  }

  async function translateWebTextsDirectGtx(textList, sl = 'auto', signal = null) {
    const out = new Array(textList.length).fill('');
    const nonEmpty = [];
    for (let i = 0; i < textList.length; i++) {
      const raw = String(textList[i] || '');
      if (raw.trim()) nonEmpty.push({ origIdx: i, text: raw });
    }
    if (!nonEmpty.length) return out;

    const perItemFallback = [];
    const batches = splitTranslationBatches(nonEmpty.map((item) => item.text), 12, 1800, 2400);
    await mapLimited(batches, 3, async (group) => {
      if (signal?.aborted) return;
      const items = group.map((g) => nonEmpty[g.index]);
      if (items.length === 1) {
        perItemFallback.push({ ...items[0], batch429: false });
        return;
      }
      const groupTexts = items.map((item) => item.text);
      const marker = stableBatchMarker(groupTexts);
      const joined = groupTexts.join('\n' + marker + '\n');
      try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=th&dt=t&q=${encodeURIComponent(joined)}`;
        const d = await fetchJsonWithTimeout(url, { signal }, 6000);
        const text = Array.isArray(d?.[0]) ? d[0].map((seg) => seg?.[0] || '').join('') : '';
        const parts = text ? text.split(marker).map((s) => s.trim()) : [];
        if (parts.length === items.length && parts.every((p) => p && !/\[\[\[\s*[^\]]*\s*\]\]\]/.test(p))) {
          for (let k = 0; k < items.length; k++) out[items[k].origIdx] = parts[k];
          return;
        }
        for (const item of items) perItemFallback.push({ ...item, batch429: false });
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') return;
        const batch429 = err?.status === 429;
        for (const item of items) perItemFallback.push({ ...item, batch429 });
      }
    });

    await mapLimited(perItemFallback, 3, async ({ origIdx, text, batch429 }) => {
      if (signal?.aborted) return;
      if (!batch429) {
        try {
          const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=th&dt=t&q=${encodeURIComponent(text)}`;
          const d = await fetchJsonWithTimeout(url, { signal }, 6000);
          const th = Array.isArray(d?.[0]) ? d[0].map((seg) => seg?.[0] || '').join('').trim() : '';
          if (th) {
            out[origIdx] = th;
            return;
          }
        } catch (err) {
          if (signal?.aborted || err?.name === 'AbortError') return;
        }
      }
      try {
        const th = await translateWebTextMyMemory(text, sl, signal);
        if (th) out[origIdx] = th;
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') return;
      }
    });
    return out;
  }

  async function translateWebTextsChunk(batch, sl, workerBase, signal) {
    const rawTexts = batch.map((x) => x.text);
    if (workerBase) {
      try {
        const resp = await fetch(`${workerBase}/translate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({ items: rawTexts, sl, tl: 'th', webPageText: true })
        });
        if (resp.ok) {
          const data = await resp.json();
          if (Array.isArray(data?.translations) && data.translations.length === rawTexts.length) {
            return data.translations;
          }
        }
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
      }
    }
    return translateWebTextsDirectGtx(rawTexts, sl, signal);
  }

  async function translateTabInPlace(tab = getActiveTab(), retryPending = false) {
    if (!tab || tab.mode !== 'web' || !tab.url || tab.blocked) {
      showToast('กรุณาเปิดหน้าเว็บหรือรูปที่ต้องการแปลก่อน');
      return;
    }
    if (tab.inPageState === 'running') {
      cancelInPageTranslation(tab, { reset: false });
      tab.inPagePhase = '';
      if (tab.id === state.activeTabId) {
        syncNavButtons(tab);
        syncChapterBanner(tab);
      }
      showToast('หยุดการแปลในหน้านี้แล้ว');
      return;
    }
    // Keep the toolbar toggle separate from the retry action on the chapter banner.
    const retry = tab.inPageUrl === tab.url && tab.inPagePending?.size &&
      (retryPending || !isTabTranslatedForCurrentUrl(tab)) ? tab.inPageRetry : null;
    if (!retry && isTabTranslatedForCurrentUrl(tab)) {
      toggleInPageTranslateView(tab, !tab.inPageShowingTranslated);
      return;
    }

    const frame = ensureTabIframe(tab);
    if (!frame?.contentWindow) {
      showToast('หน้าเว็บยังไม่พร้อม กรุณารอสักครู่');
      return;
    }

    cancelInPageTranslation(tab, { reset: true });
    const jobId = (tab.inPageJobId || 0) + 1;
    const abortCtrl = new AbortController();
    tab.inPageJobId = jobId;
    tab.inPageAbort = abortCtrl;
    tab.inPageState = 'running';
    tab.inPageShowingTranslated = true;
    tab.inPageUrl = tab.url;
    tab.inPageTotalImages = tab.detectedImages?.length || 0;
    tab.inPageDoneImages = 0;
    tab.inPageTranslatedBubbles = 0;
    tab.inPageTranslatedTexts = 0;
    tab.inPagePhase = 'กำลังรวบรวมข้อความและรูปภาพในหน้านี้...';
    tab.bannerDismissedUrl = '';
    if (tab.id === state.activeTabId) {
      syncNavButtons(tab);
      syncChapterBanner(tab);
    }

    const isStale = () => (
      abortCtrl.signal.aborted ||
      tab.inPageJobId !== jobId ||
      tab.mode !== 'web' ||
      tab.url !== tab.inPageUrl ||
      !frame.isConnected
    );

    try {
      frame.contentWindow.postMessage({ type: 'mangax:setTranslateView', showTranslated: true }, '*');
    } catch {}

    // Reuse the original URLs. Translated DOM images may already have blob URLs.
    const payload = retry ? {images:retry.images, lang:retry.lang} : await requestFrameTranslatePayload(tab, frame);
    if (isStale()) return;

    if ((!payload || (!payload.images?.length && !payload.texts?.length)) &&
        !tab.detectedImages?.length && classifyOmniboxInput(tab.url).kind === 'chapter' && tab === getActiveTab()) {
      cancelInPageTranslation(tab, { reset: true });
      return translateCurrentTab();
    }
    if (!payload) {
      if (tab.detectedImages?.length && tab === getActiveTab()) {
        cancelInPageTranslation(tab);
        return translateCurrentTab();
      }
      showWebFallback(tab);
      return;
    }

    const images = Array.isArray(payload.images) && payload.images.length
      ? payload.images
      : (Array.isArray(tab.detectedImages) ? tab.detectedImages : []);
    const texts = Array.isArray(payload.texts) ? payload.texts : [];
    const rawPageLang = String(payload.lang || tab.pageLang || '').trim();
    if (rawPageLang) tab.pageLang = rawPageLang.slice(0, 24);
    tab.inPageTotalImages = images.length;
    const progress = retry || {images:[...images], lang:rawPageLang, drafts:new Map(), done:new Map(), texts:0};
    tab.inPageRetry = progress;
    tab.inPageTranslatedTexts = progress.texts;
    tab.inPageTranslatedBubbles = [...progress.done.values()].reduce((a,b)=>a+b.length,0);
    tab.inPageDoneImages = progress.done.size;
    tab.inPagePending = new Set(images.map((_,i)=>i+1).filter(n=>!progress.done.has(n)));

    if (!images.length && !texts.length) {
      cancelInPageTranslation(tab, { reset: true });
      if (tab.id === state.activeTabId) {
        syncNavButtons(tab);
        syncChapterBanner(tab);
      }
      showToast('ไม่พบข้อความหรือรูปภาพที่ต้องแปลในหน้านี้');
      return;
    }

    tab.inPagePhase = images.length
      ? `กำลังแปลข้อความและรูปที่ 1/${images.length}...`
      : 'กำลังแปลข้อความในหน้านี้...';
    if (tab.id === state.activeTabId) {
      syncNavButtons(tab);
      syncChapterBanner(tab);
    }

    try {
      const settings = getSettings();
      const workerBase = getWorkerBase();
      const [fetcherMod, offlineMod, canvasMod, dbMod, queueMod] = await Promise.all([
        import('./url-fetcher.js'),
        import('./translator-offline.js'),
        import('./canvas-renderer.js'),
        import('./db.js'),
        import('./chapter-queue.js')
      ]);
      if (isStale()) return;

      const saved = await dbMod.findSavedChapter(tab.url).catch(() => null);
      const profile = inShelf(saved?.series) ? scopedSeries(saved.series,saved.chapter) : null;
      const previous = new Map();
      if (profile) {
        for (const page of await dbMod.getPagesByChapter(saved.chapter.id)) {
          if (page.translationDraft) previous.set(page.imageUrl, {id:page.id, updatedAt:page.updatedAt, draft:page.translationDraft});
        }
      }
      const glossary = await dbMod.getGlossary(profile?.id || globalScope).catch(() => []);
      let voices = [], memory = '';
      if (profile) {
        const tools = await import('./reader-tools.js');
        voices = await dbMod.getVoicePairs(profile.id, saved.chapter);
        memory = tools.storyMemory(profile, settings.learnEdits);
      }
      if (isStale()) return;

      const userLang = settings.sourceLang || 'auto';
      const detectedImgLang = normalizeImgLangCode(rawPageLang);
      const imgSourceLang = (userLang && userLang !== 'auto')
        ? userLang
        : (detectedImgLang || offlineMod.inferLangFromUrl(tab.url, 'auto', tab.title) || 'auto');
      const webSourceLang = (userLang && userLang !== 'auto')
        ? normalizeWebGtxLangCode(userLang)
        : normalizeWebGtxLangCode(rawPageLang || imgSourceLang || 'auto');

      const mode = profile?.readerPrefs?.translationMode || settings.translationMode || 'balanced';
      const economy = settings.economy || navigator.connection?.saveData;
      const first = images.findIndex((_, i) => !progress.done.has(i + 1));
      if (first >= 0 && !retry && !economy && !previous.has(images[first]) &&
          navigator.onLine && (settings.ocrEngine || 'paddle') === 'paddle') {
        offlineMod.warmReaderOcr?.({sourceLang:imgSourceLang, sourceUrl:tab.url,
          titleHint:tab.title, workerUrl:workerBase, signal:abortCtrl.signal});
      }

      const sleepAbortable = (ms) => new Promise((resolve) => {
        if (abortCtrl.signal.aborted) { resolve(); return; }
        const onAbort = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => {
          abortCtrl.signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        abortCtrl.signal.addEventListener('abort', onAbort, { once: true });
      });

      const translateDomTexts = async () => {
        if (!texts.length) return;
        let idx = 0;
        while (idx < texts.length) {
          if (isStale()) return;
          const batch = [];
          let charCount = 0;
          while (idx < texts.length && batch.length < 30 && (charCount === 0 || charCount + texts[idx].text.length <= 3200)) {
            batch.push(texts[idx]);
            charCount += texts[idx].text.length;
            idx++;
          }
          let translatedArr = [];
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              translatedArr = await translateWebTextsChunk(batch, webSourceLang, workerBase, abortCtrl.signal);
              break;
            } catch (err) {
              if (isStale() || err?.name === 'AbortError') return;
              if (attempt === 0) {
                await sleepAbortable(800);
                if (isStale()) return;
              }
            }
          }
          if (isStale()) return;
          const applyItems = [];
          for (let j = 0; j < batch.length; j++) {
            const th = typeof translatedArr?.[j] === 'string' ? translatedArr[j].trim() : '';
            if (th) applyItems.push({ ids: batch[j].ids, translated: th });
          }
          if (applyItems.length) {
            try {
              frame.contentWindow?.postMessage({ type: 'mangax:applyTexts', items: applyItems }, '*');
            } catch {}
            tab.inPageTranslatedTexts += applyItems.length;
            progress.texts = tab.inPageTranslatedTexts;
            if (tab.id === state.activeTabId) syncChapterBanner(tab);
          }
        }
      };

      // Persist each successful image immediately, even if the user leaves halfway.
      const sourceUrl = tab.url;
      const rawTitle = tab.title;
      let archive, pageIds, archiveError;
      const saveResult = async (imgUrl, blob, result) => {
        if (archiveError) return;
        try {
          if (!archive) {
            if (!privateSpace && adultLabel(rawTitle)) throw Error('เปิดจากชั้นส่วนตัวเพื่อบันทึก');
            const titles = fetcherMod.parseChapterTitles(rawTitle, sourceUrl);
            const coverDataUrl = await canvasMod.createThumbnailDataUrl(blob, 380).catch(() => '');
            if (isStale()) return;
            archive = await dbMod.importChapter({
              ...titles, sourceUrl, referer: sourceUrl, images, coverUrl: images[0],
              nextChapterUrl: tab.detectedNextUrl, prevChapterUrl: tab.detectedPrevUrl,
              streamMode: images.length === 1, nextPageUrl: images.length === 1 ? tab.detectedNextUrl : ''
            }, { title: titles.seriesTitle, coverDataUrl, privateShelf: privateSpace,
              sourceLang: imgSourceLang, tone: settings.tone, speakerGender: settings.speakerGender });
            const pages = await dbMod.getPagesByChapter(archive.chapter.id);
            pageIds = new Map(pages.map(p => [p.imageUrl, p.id]));
            onBrowserPageSaved(!archive.reused);
          }
          if (!pageIds.has(imgUrl)) throw Error('รูปไม่ตรงกับตอนที่บันทึกไว้');
          await dbMod.saveBrowserPage(pageIds.get(imgUrl), imgUrl, result,
            'smart_auto', previous.get(imgUrl));
          onBrowserPageSaved(false);
        } catch (err) {
          archiveError = err.message || 'บันทึกลงคลังไม่สำเร็จ';
        }
      };

      const {applySpeakerVoice} = await import('./scene-language.js');
      const {contextSize} = await import('./genre-guides.js');
      const translateAllImages = async () => {
        if (!images.length) return;
        const rollingContext = [];
        let previousTurn=null;
        const eraseWatermarks = settings.eraseWatermarks !== false;
        const defaultFont = settings.fontFamily || 'mali';
        const fontScale = (Number(settings.fontSize) || 16) / 16;
        const load = async url => {
          const image = await fetcherMod.fetchReaderImage(url, sourceUrl, workerBase, canvasMod.loadImageElement);
          return isStale() ? null : image;
        };
        let ahead = null;
        const rateRetried = new Map();
        const transientFailed = new Set();

        const processImageAt = async (i, { isCatchUp = false } = {}) => {
          if (isStale()) return 'stale';
          const imgUrl = images[i];
          if (progress.done.has(i + 1)) {
            rollingContext.push(...progress.done.get(i + 1));
            if (rollingContext.length > 24) rollingContext.splice(0, rollingContext.length - 24);
            transientFailed.delete(i);
            return 'done';
          }
          const draft = previous.get(imgUrl)?.draft || progress.drafts.get(i + 1);
          const next = !isCatchUp && images[i + 1] && !progress.done.has(i + 2) ? images[i + 1] : null;
          tab.inPagePhase = isCatchUp
            ? `กำลังตามเก็บตกหน้า ${i + 1}/${images.length}...`
            : `กำลังแปลรูปที่ ${i + 1}/${images.length}...`;
          if (tab.id === state.activeTabId) {
            syncNavButtons(tab);
            syncChapterBanner(tab);
          }

          try {
            const onProgress = (msg) => {
              if (!isStale() && msg) {
                tab.inPagePhase = `รูป ${i + 1}/${images.length}: ${msg}`;
                if (tab.id === state.activeTabId) syncChapterBanner(tab);
              }
            };

            const activeTone = profile?.tone || settings.tone || 'natural';
            const common = {
              readingMode: profile?.readerPrefs?.readingMode || settings.readingMode,
              sourceLang: imgSourceLang, sourceUrl, titleHint: rawTitle || '',
              seriesTitle: profile?.title || rawTitle || '', style: profile?.style, tone: activeTone,
              speakerGender: profile?.speakerGender || settings.speakerGender || 'auto', glossary, voices, memory,
              portraits:profile?.portraits, speakerVoices:profile?.speakerVoices,
              previousTurn: previousTurn?.index===i-1 ? previousTurn.bubble : null,
              prevContext: rollingContext.slice(-contextSize(activeTone, profile?.style?.blend)), workerUrl: workerBase,
              resume: draft, force: Boolean(retry || isCatchUp), allowFallbackOcr: Boolean((retry && !draft) || isCatchUp),
              ocrEngine: settings.ocrEngine || 'paddle',
              economy, liveRead: mode !== 'quality' && !retry && !isCatchUp,
              nextImage: async () => {
                if (isStale() || economy || !next) return null;
                ahead ??= load(next).catch(() => null);
                const prepared = await ahead;
                return isStale() ? null : prepared?.decodedImage;
              },
              signal: abortCtrl.signal, onProgress
            };
            let current = isCatchUp ? null : await ahead;
            if (!isCatchUp) ahead = null;
            if (isStale()) return 'stale';
            let res;
            for (let attempt = 0; attempt < 2; attempt++) {
              try {
                current ??= await load(imgUrl);
                if (isStale()) return 'stale';
                common.decodedImage = current.decodedImage;
                if (!isCatchUp && !economy && !ahead && next) ahead = load(next).catch(() => null);
                res = await queueMod.translateWithReview({
                  src: current.blob, common, settings:{...settings, translationMode:mode}, isCurrent: () => !isStale()
                });
                if (isStale()) return 'stale';
                if (attempt || !res.draft?.missing?.length) break;
                common.resume = res.draft;
                common.force = true;
                common.allowFallbackOcr = Boolean(draft);
                onProgress('ลองแปลกล่องที่เหลืออีกครั้ง');
              } catch (err) {
                if (isStale()) return 'stale';
                if (err?.code === 'IMAGE_UNAVAILABLE') fetcherMod.resetImageHostRoutes?.();
                if (attempt && res?.draft) break; // Keep the first pass if the retry failed.
                if (attempt || err.status === 429 || !retryableTranslationError(err)) throw err;
                common.allowFallbackOcr = ['OCR_RETRYABLE', 'TIMEOUT'].includes(err.code);
                onProgress('ลองแปลรูปนี้อีกครั้ง');
              }
            }

            const {blob, decodedImage} = current;
            const bubbles = Array.isArray(res?.bubbles) ? res.bubbles : [];
            const watermarks = Array.isArray(res?.watermarks) ? res.watermarks : [];
            for (const b of bubbles) if (!b.manual) b.thai = applySpeakerVoice(profile, b, voices);
            if (res.draft) progress.drafts.set(i+1,res.draft);
            await saveResult(imgUrl, blob, res);
            if (isStale()) return 'stale';
            const needsRender = bubbles.length > 0 || (eraseWatermarks && watermarks.length > 0);
            if (needsRender) {
              const supportsSegments = Boolean(payload?.supportsSegments || modeFor(tab) !== 'off');
              if (supportsSegments && typeof canvasMod.renderPageSegmentsToBlobs === 'function') {
                const rendered = await canvasMod.renderPageSegmentsToBlobs(blob, bubbles, {
                  decodedImage, defaultFont,
                  fontScale,
                  watermarks,
                  eraseWatermarks,
                  mimeType: 'image/jpeg',
                  quality: 0.95
                });
                if (isStale()) return 'stale';
                const segs = Array.isArray(rendered?.segments) ? rendered.segments : [];
                if (segs.length === 1) {
                  const buffer = await segs[0].blob.arrayBuffer();
                  if (isStale()) return 'stale';
                  frame.contentWindow?.postMessage({
                    type: 'mangax:applyImage',
                    url: imgUrl,
                    buffer,
                    mimeType: segs[0].blob.type || 'image/jpeg',
                    naturalWidth: rendered.width,
                    naturalHeight: rendered.height
                  }, '*', [buffer]);
                } else if (segs.length > 1) {
                  const segPayloads = [];
                  const transfer = [];
                  for (const seg of segs) {
                    const buf = await seg.blob.arrayBuffer();
                    if (isStale()) return 'stale';
                    segPayloads.push({
                      buffer: buf,
                      mimeType: seg.blob.type || 'image/jpeg',
                      width: seg.width,
                      height: seg.height
                    });
                    transfer.push(buf);
                  }
                  frame.contentWindow?.postMessage({
                    type: 'mangax:applyImage',
                    url: imgUrl,
                    segments: segPayloads,
                    naturalWidth: rendered.width,
                    naturalHeight: rendered.height
                  }, '*', transfer);
                }
              } else {
                const outBlob = await canvasMod.renderPageToBlob(blob, bubbles, {
                  decodedImage, defaultFont,
                  fontScale,
                  watermarks,
                  eraseWatermarks,
                  mimeType: 'image/jpeg',
                  quality: 0.95
                });
                if (isStale()) return 'stale';
                const buffer = await outBlob.arrayBuffer();
                if (isStale()) return 'stale';
                frame.contentWindow?.postMessage({
                  type: 'mangax:applyImage',
                  url: imgUrl,
                  buffer,
                  mimeType: outBlob.type || 'image/jpeg'
                }, '*', [buffer]);
              }
            }

            for (const b of bubbles) {
              if (b?.original && b?.thai) rollingContext.push(`${b.original} → ${b.thai}`);
            }
            if (rollingContext.length > 24) rollingContext.splice(0, rollingContext.length - 24);

            if (isCompleteImageTranslation(res)) {
              const lastSpeech=[...bubbles].reverse().find(b=>!b.hidden && !b.peekOnly && b.role!=='sfx' && b.kind!=='sfx');
              if (lastSpeech) previousTurn={index:i,bubble:lastSpeech};
              if (bubbles.length) recordTranslatedPages();
              progress.drafts.delete(i+1);
              progress.done.set(i+1,bubbles.map(b=>b.original + ' → ' + b.thai));
              tab.inPagePending.delete(i + 1);
              tab.inPageDoneImages += 1;
              transientFailed.delete(i);
            }
            tab.inPageTranslatedBubbles += bubbles.length;
            if (tab.id === state.activeTabId) {
              syncNavButtons(tab);
              syncChapterBanner(tab);
            }
            return 'ok';
          } catch (err) {
            if (isStale()) return 'stale';
            console.warn('[BrowserInPage] Incomplete image', i + 1, err);
            const rateCount = rateRetried.get(i) || 0;
            if (err.status === 429 && navigator.onLine && rateCount < 2) {
              rateRetried.set(i, rateCount + 1);
              const delay = Math.min(12000, Math.max(1000, (Number(err.retryAfter) || 4) * 1000));
              tab.inPagePhase = `รูป ${i + 1}/${images.length}: พักรอจังหวะสักครู่แล้วลองใหม่...`;
              if (tab.id === state.activeTabId) syncChapterBanner(tab);
              await sleepAbortable(delay);
              if (isStale()) return 'stale';
              return 'retry_now';
            }
            if (err.status === 429 || err.code === 'NETWORK_UNAVAILABLE' || retryableTranslationError(err)) {
              transientFailed.add(i);
            }
            if (!navigator.onLine || err?.name === 'AbortError') return 'break';
            return 'failed';
          }
        };

        for (let i = 0; i < images.length; i++) {
          if (isStale()) return;
          const status = await processImageAt(i);
          if (status === 'stale' || status === 'break') break;
          if (status === 'retry_now') {
            i--;
            continue;
          }
        }

        // Catch-up sweeps recover transiently failed images so no page is silently skipped.
        for (let sweep = 0; sweep < 2 && transientFailed.size > 0 && navigator.onLine && !isStale(); sweep++) {
          fetcherMod.resetImageHostRoutes?.();
          offlineMod.retryReaderRoute?.(workerBase);
          await sleepAbortable(1200);
          if (isStale()) return;
          for (const idx of [...transientFailed]) {
            if (isStale() || !navigator.onLine) break;
            const status = await processImageAt(idx, { isCatchUp: true });
            if (status === 'stale' || status === 'break') break;
            if (status === 'retry_now') {
              await processImageAt(idx, { isCatchUp: true });
            }
          }
        }
      };

      await Promise.all([translateDomTexts(), translateAllImages()]);
      if (isStale()) return;

      if (tab.inPagePending.size || tab.inPageDoneImages > 0 || tab.inPageTranslatedBubbles > 0 || tab.inPageTranslatedTexts > 0) {
        tab.inPageState = tab.inPagePending.size ? 'stopped' : 'done';
        if (!tab.inPagePending.size) tab.inPageRetry = null;
        tab.inPageAbort = null;
        tab.inPagePhase = '';
        tab.bannerDismissedUrl = '';
        const parts = [];
        if (tab.inPageDoneImages > 0) parts.push(`${tab.inPageDoneImages} รูป`);
        if (tab.inPageTranslatedTexts > 0) parts.push(`${tab.inPageTranslatedTexts} ข้อความ`);
        if (archiveError) parts.push('บันทึกไม่ครบ • ' + archiveError);
        else if (archive) parts.push('บันทึกเข้าคลังแล้ว');
        if (tab.inPagePending.size) {
          parts.unshift(formatMissingPagesTh([...tab.inPagePending], 5));
          showToast(`แปลยังไม่ครบ • ${parts.join(' • ')} • กดแปลส่วนที่เหลือเพื่อลองอีกครั้ง`);
        } else {
          showToast(`แปลทั้งหน้าเรียบร้อย (${parts.join(' • ')})`);
        }
      } else {
        cancelInPageTranslation(tab, { reset: true });
        showToast('ไม่พบข้อความหรือคำพูดที่แปลได้ในหน้านี้');
      }
      if (tab.id === state.activeTabId) {
        syncNavButtons(tab);
        syncChapterBanner(tab);
      }
    } catch (err) {
      if (isStale() || err?.name === 'AbortError') return;
      console.error('[BrowserInPage]', err);
      cancelInPageTranslation(tab, { reset: false });
      tab.inPagePhase = '';
      if (tab.id === state.activeTabId) {
        syncNavButtons(tab);
        syncChapterBanner(tab);
      }
      showToast(err?.message || 'แปลทั้งหน้าไม่สำเร็จ');
    }
  }

  async function stepTabNextImage(tabId, dir = 1, seen = new Set()) {
    const tab = state.tabs.find((t) => t.id === tabId) || getActiveTab();
    if (!tab || !webView) return null;
    const frame = ensureTabIframe(tab);
    if (!frame?.contentWindow) return null;
    const reqId = makeId('step');
    return new Promise((resolve) => {
      const cleanup = () => {
        clearTimeout(timer);
        pendingSteps.delete(reqId);
        pendingNavSteps.delete(tab.id);
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve(null);
      }, 4200);
      pendingSteps.set(reqId, (result) => {
        cleanup();
        resolve(result);
      });
      pendingNavSteps.set(tab.id, (result) => {
        // A delayed pageinfo for the previous slide must not end the chapter.
        if (!result.images.some(url => url && !seen.has(url))) return;
        cleanup();
        resolve(result);
      });
      try {
        frame.contentWindow.postMessage({ type: 'mangax:stepImage', dir, reqId }, '*');
      } catch {
        cleanup();
        resolve(null);
      }
    });
  }

  function openUrl(url, { newTab = false } = {}) {
    openOverlayOnly();
    if (newTab) {
      const cur = getActiveTab();
      const targetTab = cur?.mode === 'home' ? cur : addTab({ makeActive: true, mode: 'web' });
      state.activeTabId = targetTab.id;
      loadUrlOnTab(targetTab, url, { pushHist: true });
    } else {
      navigateActiveToUrl(url);
    }
  }

  function openSearch(query, { newTab = false } = {}) {
    openOverlayOnly();
    if (newTab) {
      const cur = getActiveTab();
      const targetTab = cur?.mode === 'home' ? cur : addTab({ makeActive: true, mode: 'search' });
      state.activeTabId = targetTab.id;
      runSearchOnTab(targetTab, query, true);
    } else {
      navigateActiveToSearch(query);
    }
  }

  function openOmnibox(raw, { newTab = false, forceBrowse = false } = {}) {
    const norm = normalizeBrowserOmnibox(raw);
    if (norm.kind === 'empty') {
      openOverlayOnly();
      (getActiveTab()?.mode === 'home' ? document.getElementById('browserStartSearchInput') : addressInput)?.focus();
      return;
    }
    if (norm.kind === 'url') {
      if (!forceBrowse) {
        const cls = classifyOmniboxInput(norm.url);
        if (cls.kind === 'chapter') {
          onOpenChapterUrl?.(cls.url);
          return;
        }
      }
      openUrl(norm.url, { newTab });
    } else {
      openSearch(norm.query, { newTab });
    }
  }

  // ─── Event Wiring ────────────────────────────────────────────────────────

  addressForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    hideSuggestions();
    const raw = addressInput?.value || '';
    const norm = normalizeBrowserOmnibox(raw);
    if (norm.kind === 'url') navigateActiveToUrl(norm.url);
    else if (norm.kind === 'search') navigateActiveToSearch(norm.query);
    addressInput?.blur();
  });

  addressInput?.addEventListener('input', () => {
    clearTimeout(suggestTimer);
    const val = addressInput.value || '';
    suggestTimer = setTimeout(() => fetchAndRenderSuggestions(val), 240);
  });
  addressInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideSuggestions();
  });
  addressInput?.addEventListener('blur', () => {
    setTimeout(hideSuggestions, 160);
  });

  btnBottomBack?.addEventListener('click', () => stepHistory(-1));
  btnBottomForward?.addEventListener('click', () => stepHistory(1));

  btnReload?.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab) return;
    if (tab.mode === 'search') {
      cancelInPageTranslation(tab, { reset: true });
      runSearchOnTab(tab, tab.query, false);
    } else if (tab.mode === 'web' && tab.url) {
      cancelInPageTranslation(tab, { reset: true });
      loadUrlOnTab(tab, tab.url, { pushHist: false, forceReload: true });
    }
  });

  btnOpenExternal?.addEventListener('click', () => {
    const tab = getActiveTab();
    if (tab?.url && /^https?:\/\//i.test(tab.url)) {
      window.open(tab.url, '_blank', 'noopener,noreferrer');
    }
  });

  btnHome?.addEventListener('click', goHomeOnActiveTab);

  btnClose?.addEventListener('click', closeBrowser);
  btnTranslatePage?.addEventListener('click', () => {
    const tab = getActiveTab();
    if (tab?.blocked) return document.getElementById('browserImageFile').click();
    translateTabInPlace(tab);
  });
  btnOpenReaderBanner?.addEventListener('click', () => translateCurrentTab());
  btnTranslateBanner?.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab) return;
    const count = tab.detectedImages?.length || 0;
    const running = tab.inPageState === 'running';
    const hasTx = isTabTranslatedForCurrentUrl(tab);
    if (!running && !hasTx && !tab.inPagePending?.size && count === 1 && (tab.detectedNextUrl || tab.hasJsNextControl)) {
      translateCurrentTab();
      return;
    }
    translateTabInPlace(tab, true);
  });
  btnBannerDismiss?.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab) return;
    tab.bannerDismissedUrl = tab.url;
    syncChapterBanner(tab);
  });
  btnPickImage?.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab || tab.mode !== 'web' || !tab.url || tab.blocked) return;
    tab.pickMode = !tab.pickMode;
    syncNavButtons(tab);
    const frame = ensureTabIframe(tab);
    try {
      frame?.contentWindow?.postMessage({ type: 'mangax:pickMode', enabled: tab.pickMode }, '*');
    } catch {}
    showToast(tab.pickMode ? 'แตะที่รูปใดก็ได้บนเว็บเพื่อแปลและดูรูปต่อไปได้ทันที' : 'ปิดโหมดจิ้มเลือกรูปแล้ว');
  });

  btnNewTab?.addEventListener('click', () => {
    addTab({ makeActive: true, mode: 'home' });
    document.getElementById('browserStartSearchInput')?.focus();
  });
  btnTabsToggle?.addEventListener('click', openTabsModal);
  btnCloseTabsModal?.addEventListener('click', closeTabsModal);
  tabsModal?.addEventListener('click', (e) => {
    if (e.target === tabsModal) closeTabsModal();
  });
  btnModalNewTab?.addEventListener('click', () => {
    addTab({ makeActive: true, mode: 'home' });
    closeTabsModal();
    openOverlayOnly();
    document.getElementById('browserStartSearchInput')?.focus();
  });
  btnCloseAllTabs?.addEventListener('click', () => {
    closeAllTabs();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && tabsModal?.classList.contains('open')) {
      closeTabsModal();
    }
  });

  // Listen to bridge postMessage events from proxied iframes
  window.addEventListener('message', (event) => {
    const data = event?.data;
    if (!data || typeof data !== 'object' || typeof data.type !== 'string' || !data.type.startsWith('mangax:')) return;
    const workerBase = getWorkerBase();
    let workerOrigin = '';
    try {
      if (workerBase) workerOrigin = new URL(workerBase).origin;
    } catch {}

    const senderFrame = [...webView.querySelectorAll('iframe.browser-frame')]
      .find(frame => frame.contentWindow === event.source);
    if (!senderFrame) return;
    const filtered = senderFrame.hasAttribute('srcdoc') && !senderFrame.sandbox.contains('allow-same-origin');
    if (filtered ? event.origin !== 'null' : event.origin !== workerOrigin && event.origin !== window.location.origin) return;
    const targetTab = state.tabs.find(t => t.id === senderFrame.dataset.tabId);
    if (!targetTab || targetTab.mode !== 'web') return;

    if (data.url && (typeof data.url !== 'string' || !/^https?:\/\//i.test(data.url))) return;
    // A site can reveal its rating only after loading an unlabelled URL.
    // Remove this visit before saving the title or allowing in-page translation.
    if (!privateSpace && data.type === 'mangax:pageinfo' && [data.title,data.url,data.contentRating].some(adultLabel)) {
      const url = data.url || targetTab.url;
      const match = value => value === url || value === targetTab.url;
      recentHistory = recentHistory.filter(row => !match(row.value));
      try { localStorage.setItem(STORAGE_HISTORY_KEY,JSON.stringify(recentHistory)); } catch {}
      targetTab.history = targetTab.history.filter(row => !match(row.url));
      targetTab.historyIndex = targetTab.history.length-1;
      if (targetTab === getActiveTab()) {
        goHomeOnActiveTab();
        offerPrivateShelf(url);
      } else closeTabById(targetTab.id);
      return;
    }
    if (Array.isArray(data.images)) {
      const picked = data.images[data.imageIndex];
      data.images = cleanImages(data.images, targetTab);
      if (picked) data.imageIndex = data.images.indexOf(picked);
    }
    if (data.type === 'mangax:content' && filtered && typeof data.empty === 'boolean') {
      clearTimeout(senderFrame.contentTimer);
      targetTab.empty = data.empty;
      if (targetTab === getActiveTab()) {
        setLoadingProgress(false);
        syncBlockedOverlay(targetTab);
      }
      return;
    }
    if (data.type === 'mangax:chapters') {
      const links = validChapters(data.items,targetTab.url).filter(item =>
        !isBlockedAdNavUrl(item.url) && !blockedResource(item.url,targetTab.url,modeFor(targetTab)));
      // Keep the series index when its chapter pages only expose adjacent links.
      if (links.length || targetTab.chapterLinks?.length) {
        const merged = [...links,...(targetTab.chapterLinks || [])];
        targetTab.chapterLinks = validChapters(merged,targetTab.url);
        if (targetTab.id === state.activeTabId) syncPicker(targetTab);
      }
    } else if (data.type === 'mangax:navigate' && data.url) {
      if (isBlockedAdNavUrl(data.url) || blockedResource(data.url, targetTab.url, modeFor(targetTab))) return;
      if (data.newTab) {
        openUrl(data.url, { newTab: true });
      } else {
        loadUrlOnTab(targetTab, data.url, { pushHist: true });
      }
    } else if (data.type === 'mangax:pageinfo') {
      clearTimeout(senderFrame.contentTimer);
      if (!filtered) targetTab.empty = false;
      if (targetTab.inPageUrl && data.url && targetTab.inPageUrl !== data.url) {
        cancelInPageTranslation(targetTab, { reset: true });
      }
      if (data.url && targetTab.url !== data.url) {
        targetTab.url = data.url;
        targetTab.chapterLinks = [];
        if (targetTab.id === state.activeTabId) syncPicker(targetTab);
        pushTabHistoryEntry(targetTab, { mode: 'web', url: data.url });
      }
      if (data.title) targetTab.title = String(data.title).trim().slice(0, 120);
      if (typeof data.pageLang === 'string') targetTab.pageLang = data.pageLang.trim().slice(0, 24);
      targetTab.detectedImages = Array.isArray(data.images) ? data.images : [];
      targetTab.isChapterPage = typeof data.isChapterPage === 'boolean'
        ? data.isChapterPage
        : (classifyOmniboxInput(targetTab.url).kind === 'chapter' && targetTab.detectedImages.length >= 2);
      targetTab.isSingleImagePage = Boolean(data.isSingleImagePage ?? (targetTab.detectedImages.length === 1));
      targetTab.detectedNextUrl = data.nextPageUrl || data.nextChapterUrl || '';
      targetTab.detectedPrevUrl = data.prevPageUrl || data.prevChapterUrl || '';
      targetTab.hasJsNextControl = Boolean(data.hasJsNextControl);
      targetTab.hasJsPrevControl = Boolean(data.hasJsPrevControl);
      targetTab.blocked = false;
      if (targetTab === getActiveTab()) syncBlockedOverlay(targetTab);
      saveState();
      if (targetTab.id === state.activeTabId) {
        if (addressInput && targetTab.url && document.activeElement !== addressInput) {
          addressInput.value = targetTab.url;
        }
        syncChapterBanner(targetTab);
        syncNavButtons(targetTab);
      }
      renderTabsModal();
      const navWaiter = pendingNavSteps.get(targetTab.id);
      if (navWaiter && targetTab.detectedImages.length) {
        navWaiter({
          ok: true,
          newImages: targetTab.detectedImages,
          images: targetTab.detectedImages,
          url: targetTab.url,
          title: targetTab.title,
          nextPageUrl: targetTab.detectedNextUrl,
          prevPageUrl: targetTab.detectedPrevUrl,
          hasJsNextControl: targetTab.hasJsNextControl,
          hasJsPrevControl: targetTab.hasJsPrevControl
        });
      }
    } else if (data.type === 'mangax:imagePicked') {
      targetTab.pickMode = false;
      if (data.imageIndex === -1 || blockedResource(data.imageUrl, targetTab.url, modeFor(targetTab))) return;
      if (data.url) targetTab.url = data.url;
      if (data.title) targetTab.title = String(data.title).trim().slice(0, 120);
      const imgs = Array.isArray(data.images) && data.images.length
        ? data.images
        : (data.imageUrl ? [data.imageUrl] : []);
      if (imgs.length) targetTab.detectedImages = imgs;
      targetTab.detectedNextUrl = data.nextPageUrl || targetTab.detectedNextUrl || '';
      targetTab.detectedPrevUrl = data.prevPageUrl || targetTab.detectedPrevUrl || '';
      targetTab.hasJsNextControl = Boolean(data.hasJsNextControl);
      targetTab.hasJsPrevControl = Boolean(data.hasJsPrevControl);
      saveState();
      if (targetTab.id === state.activeTabId) {
        syncNavButtons(targetTab);
        syncChapterBanner(targetTab);
      }
      state.activeTabId = targetTab.id;
      translateCurrentTab({
        images: imgs,
        startPageIndex: Number.isInteger(data.imageIndex) ? data.imageIndex : 0,
        streamMode: true,
        nextPageUrl: targetTab.detectedNextUrl,
        prevPageUrl: targetTab.detectedPrevUrl,
        hasJsNextControl: targetTab.hasJsNextControl
      }).catch(() => {});
    } else if (data.type === 'mangax:stepResult') {
      const cb = pendingSteps.get(data.reqId);
      if (!cb) return;
      if (data.url) targetTab.url = data.url;
      if (data.title) targetTab.title = String(data.title).trim().slice(0, 120);
      if (Array.isArray(data.images)) targetTab.detectedImages = data.images;
      targetTab.detectedNextUrl = data.nextPageUrl || '';
      targetTab.detectedPrevUrl = data.prevPageUrl || '';
      targetTab.hasJsNextControl = Boolean(data.hasJsNextControl);
      targetTab.hasJsPrevControl = Boolean(data.hasJsPrevControl);
      saveState();
      cb(data);
    } else if (data.type === 'mangax:translatePayload') {
      const cb = data.reqId ? pendingTranslatePayloads.get(data.reqId) : null;
      if (cb) cb(data);
    } else if (data.type === 'mangax:search') {
      const q = String(data.query || '').trim();
      if (q) {
        state.activeTabId = targetTab.id;
        runSearchOnTab(targetTab, q, true);
      }
    } else if (data.type === 'mangax:blocked') {
      clearTimeout(senderFrame.contentTimer);
      if (data.url && /\/edge\/challenge/i.test(targetTab.url || '')) {
        targetTab.url = data.url;
        if (targetTab === getActiveTab() && addressInput && document.activeElement !== addressInput) {
          addressInput.value = targetTab.url;
        }
      }
      showWebFallback(targetTab);
    } else if (data.type === 'mangax:openExternal') {
      const extUrl = typeof data.url === 'string' ? data.url.trim() : '';
      if (/^https?:\/\//i.test(extUrl)) {
        window.open(extUrl, '_blank', 'noopener,noreferrer');
      }
    } else if (data.type === 'mangax:copyUrl') {
      const cpUrl = typeof data.url === 'string' ? data.url.trim() : '';
      if (/^https?:\/\//i.test(cpUrl)) {
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(cpUrl).then(() => showToast('คัดลอกลิงก์แล้ว')).catch(() => showToast('คัดลอกไม่สำเร็จ กรุณาคัดลอกจากแถบที่อยู่'));
        } else {
          showToast('คัดลอกไม่สำเร็จ กรุณาคัดลอกจากแถบที่อยู่');
        }
      }
    }
  });

  updateTabCountBadges();

  return {
    openBrowser,
    closeBrowser,
    openUrl,
    openSearch,
    openOmnibox,
    openTabsSwitcher: openTabsModal,
    clearBrowsingHistory: clearRecentHistory,
    stepTabNextImage,
    addTab,
    getTabCount: () => state.tabs.length,
    isOpen: () => Boolean(overlay?.classList.contains('open'))
  };
}
