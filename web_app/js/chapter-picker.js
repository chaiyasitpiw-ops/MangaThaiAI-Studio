// Only substitute the chapter component. A page number, slug or series ID is not a chapter.
export function chapterRoute(raw, number) {
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
    const match = url.pathname.match(/^(.*\/(?:chapters?|chap|ch|episode|ep)[-_/])(\d+(?:\.\d+)?)(\/?|\.html?)$/i);
    if (!match) return null;
    const current = match[2];
    if (number !== undefined) {
      if (!/^\d{1,7}(?:\.\d{1,4})?$/.test(number)) return null;
      const padded = /^0\d+$/.test(current) && !number.includes('.') ? number.padStart(current.length,'0') : number;
      url.pathname = match[1] + padded + match[3];
      url.hash = '';
      for (const key of ['page','p','pg']) url.searchParams.delete(key);
    }
    return {current, prefix:match[1], url:url.href};
  } catch { return null; }
}

// Self-contained for both the Worker bridge and pages filtered by an older Worker.
function watchChapters(route) {
  if (window.__hanruChapters) return;
  window.__hanruChapters = true;
  const base = document.querySelector('base[href]')?.href || document.baseURI;
  const current = route(base);
  const chapter = /chapter|(?:^|\W)(?:ch|ep|episode|cap[ií]tulo)\.?\s*\d|ตอน(?:ที่)?\s*\d|第\s*\d+\s*[話话]|\d+\s*화/i;
  function optionUrl(el) {
    const select = el.closest('select');
    if (el.matches(':disabled') || select?.disabled || select?.multiple) return;
    const label = (el.label || el.textContent || el.title || '').trim().replace(/\s+/g,' ').slice(0,100);
    const hint = select ? [select.name,select.id,select.className,select.getAttribute('aria-label')].join(' ') : '';
    const marked = chapter.test(label) || /chap|episode|เลือกตอน|ตอนที่/i.test(hint);
    const raw = (el.dataset.url || el.dataset.href || el.getAttribute(select ? 'value' : 'href') || '').trim();
    if (!raw || raw.startsWith('#') || /^(?:javascript|data|mailto|tel):/i.test(raw)) return;
    let url;
    try {
      if (/^\d+(?:\.\d+)?$/.test(raw) && select) {
        if (!marked || !current) return;
        // An opaque option ID must never replace a chapter number.
        const shown = label.match(/\d+(?:\.\d+)?/)?.[0];
        if (shown && Number(shown) !== Number(raw)) return;
        url = new URL(route(base,raw).url);
      } else {
        if (select && !/[/?#.]/.test(raw)) return;
        url = new URL(raw,base);
      }
      if (url.origin !== new URL(base).origin || !/^https?:$/.test(url.protocol) || url.username || url.password) return;
      const target = route(url.href);
      if (!marked && !target) return;
      if (current && target && target.prefix !== current.prefix) return;
      if (!target && !select && !/\d/.test(label)) return;
      if (target && current && target.current === current.current && !marked) return;
      const title = target && !/\d/.test(label) ? 'ตอนที่ ' + target.current : label;
      return {url:url.href, title:title || url.pathname};
    } catch { return; }
  }
  window.addEventListener('change', event => {
    const select = event.target;
    if (select.tagName !== 'SELECT') return;
    const option = select.selectedOptions[0];
    const item = option && optionUrl(option);
    if (!item) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    if (item.url !== base) parent.postMessage({type:'mangax:navigate',url:item.url,newTab:false},'*');
  },true);
  let timer, previous = '';
  function publish() {
    const entries = new Map();
    for (const el of document.querySelectorAll('select option,a[href]')) {
      const item = optionUrl(el);
      if (item && !entries.has(item.url)) entries.set(item.url,item);
      if (entries.size >= 2000) break;
    }
    const items = [...entries.values()];
    const key = JSON.stringify(items);
    if (key === previous) return;
    previous = key;
    parent.postMessage({type:'mangax:chapters',items},'*');
  }
  function start() {
    publish();
    const relevant = 'select,option,a[href]';
    new MutationObserver(records => {
      if (!records.some(r => r.target.closest?.(relevant) ||
        [...r.addedNodes,...r.removedNodes].some(n=>n.matches?.(relevant) || n.querySelector?.(relevant)))) return;
      clearTimeout(timer);
      timer = setTimeout(publish,180);
    }).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['href','value','data-url','data-href']});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',start);
  else start();
}

export const chapterBridge = '(' + watchChapters.toString() + ')(' + chapterRoute.toString() + ');';

export function validChapters(items, base) {
  const list = new Map();
  if (!Array.isArray(items)) return [];
  for (const item of items.slice(0,2000)) {
    if (typeof item?.url !== 'string' || item.url.length > 2048 || typeof item.title !== 'string') continue;
    try {
      const url = new URL(item.url);
      if (url.origin !== new URL(base).origin || !/^https?:$/.test(url.protocol) || url.username || url.password) continue;
      list.set(url.href,{url:url.href,title:item.title.trim().slice(0,100) || url.pathname});
    } catch {}
  }
  return [...list.values()];
}

// Keep links scoped to the same title when jumping by number outside the known index.
export function carryChapterLinks(previous, next, items) {
  const from = chapterRoute(previous);
  const to = chapterRoute(next);
  if (from && to && from.prefix === to.prefix && new URL(from.url).origin === new URL(to.url).origin) {
    const links = validChapters(items, next);
    if (!links.some(item => item.url === previous)) links.push({url:previous, title:'ตอนที่ ' + from.current});
    return links;
  }
  return items?.some(item => item.url === next) ? items : [];
}

export function renderChapterPicker(host, base, items, navigate) {
  host.replaceChildren();
  const route = chapterRoute(base);
  const links = validChapters(items,base);
  const choices = links.filter(item=>item.url !== base);
  host.hidden = !route && !choices.length;
  if (host.hidden) return;
  const label = document.createElement('span');
  label.textContent = route ? 'ตอน ' + route.current : 'เลือกตอน';
  host.append(label);
  // Asura's menu can depend on site scripts that never run in a filtered frame.
  // Offer a numeric shortcut separately from links confirmed by the site.
  const isAsura = route && /(^|\.)asurascans\.com$/i.test(new URL(base).hostname) &&
    /^\/comics\/[^/]+\/chapter\/$/i.test(route.prefix);
  const highest = isAsura ? Math.max(Number(route.current), ...links.map(item => {
    const other = chapterRoute(item.url);
    return other?.prefix === route.prefix ? Number(other.current) : 0;
  })) : 0;
  const shortcuts = Math.min(2000, Math.ceil(highest)-1);
  if (choices.length || shortcuts > 0) {
    const menu = document.createElement('select');
    menu.setAttribute('aria-label','เลือกตอน');
    menu.add(new Option('เลือกตอน',''));
    const listed = new Set([Number(route?.current)]);
    for (const item of choices) {
      menu.add(new Option(item.title,item.url));
      listed.add(Number(chapterRoute(item.url)?.current));
    }
    if (shortcuts > 0) {
      const group = document.createElement('optgroup');
      group.label = 'ข้ามตามเลขตอน · ยังไม่ได้ตรวจลิงก์';
      for (let n=shortcuts; n>=1; n--) {
        if (!listed.has(n)) group.append(new Option('ตอนที่ ' + n,chapterRoute(base,String(n)).url));
      }
      if (group.childElementCount) menu.append(group);
    }
    menu.onchange = () => {
      const url = menu.value;
      menu.value = '';
      if (url) navigate(url);
    };
    host.append(menu);
  }
  if (!route) return;
  const number = document.createElement('input');
  number.type = 'text';
  number.inputMode = 'decimal';
  number.placeholder = 'เลขตอน';
  number.maxLength = 12;
  number.setAttribute('aria-label','ระบุเลขตอน');
  const go = document.createElement('button');
  go.type = 'button';
  go.textContent = 'ไป';
  go.setAttribute('aria-label','ไปยังตอนที่ระบุ');
  function jump() {
    const value = number.value.trim().replace(',','.');
    const target = chapterRoute(base,value);
    if (!target) {
      number.setCustomValidity('กรอกเลขตอน เช่น 12 หรือ 12.5');
      number.reportValidity();
      return;
    }
    if (Number(value) === Number(route.current)) return;
    const exact = links.find(item => {
      const other = chapterRoute(item.url);
      return other?.prefix === route.prefix && Number(other.current) === Number(value);
    });
    navigate(exact?.url || target.url);
  }
  number.oninput = () => number.setCustomValidity('');
  number.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); jump(); }
  };
  go.onclick = jump;
  host.append(number,go);
}
