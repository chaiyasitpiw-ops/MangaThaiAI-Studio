import { privateSpace } from './private-space.js';

// This function is serialized into an opaque sandbox. Keep page data out of script source.
function monitorContent() {
  const imageEndpoint = document.currentScript.dataset.imageEndpoint;
  if (imageEndpoint) {
    const publicCovers = document.currentScript.dataset.publicCovers === '1';
    const retries = new WeakMap();
    function workerImage(url) {
      const proxy = new URL(imageEndpoint);
      proxy.searchParams.set('url',url);
      proxy.searchParams.set('referer','https://mangadex.org/');
      return proxy.href;
    }
    // One lookup per catalog. Use MangaDex's exact cross-references, never a title search.
    let linkedCovers;
    const mangaId = src => /^https:\/\/uploads\.mangadex\.org\/covers\/([a-f0-9-]{36})\//i.exec(src)?.[1];
    async function json(url, options = {}) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(),6000);
      try {
        const res = await fetch(url,{...options,credentials:'omit',referrerPolicy:'no-referrer',signal:ctrl.signal});
        if (!res.ok) throw Error('Unavailable cover metadata');
        return await res.json();
      } finally { clearTimeout(timer); }
    }
    async function getLinkedCovers() {
      if (document.readyState === 'loading') {
        await new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true}));
      }
      const ids = new Set();
      for (const img of document.querySelectorAll('img.md-cover,.md-detail img')) {
        const id = mangaId(img.dataset.mxOrigUrl || img.src);
        if (id) ids.add(id);
        if (ids.size >= 24) break;
      }
      if (!ids.size) return new Map();
      const meta = new URL('https://api.mangadex.org/manga');
      meta.searchParams.set('limit',String(ids.size));
      for (const id of ids) meta.searchParams.append('ids[]',id);
      // The same Worker route preserves the upstream MIME type and allows CORS.
      const catalog = await json(workerImage(meta.href));
      const links = new Map();
      for (const item of catalog.data || []) {
        const al = item.attributes?.links?.al;
        if (ids.has(item.id) && /^[1-9]\d{0,8}$/.test(al)) links.set(item.id,Number(al));
      }
      const covers = new Map();
      if (!links.size) return covers;
      const query = 'query($ids:[Int]) { Page(perPage:24) { media(type:MANGA,id_in:$ids) { id coverImage { large } } } }';
      const result = await json('https://graphql.anilist.co',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({query,variables:{ids:[...new Set(links.values())]}})
      });
      for (const media of result.data?.Page?.media || []) {
        const src = media.coverImage?.large;
        if (!/^https:\/\/s\d+\.anilist\.co\/file\/anilistcdn\/media\/manga\/cover\//i.test(src)) continue;
        for (const [id,al] of links) if (media.id === al) covers.set(id,src);
      }
      return covers;
    }
    document.addEventListener('error', async event => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement) || !img.isConnected || img.dataset.mxTranslated === '1') return;
      let pending = retries.get(img);
      if (!pending) {
        const source = img.src;
        const cover = img.matches('.md-cover,.md-detail img') &&
          /^https:\/\/uploads\.mangadex\.org\/covers\//i.test(source);
        const page = img.matches('.reading-content img') &&
          /^https:\/\/[^/]+\/data(?:-saver)?\//i.test(source);
        if (!cover && !page) return;
        pending = { cover, urls:[workerImage(source)] };
        if (cover) {
          img.dataset.mxOrigUrl = source;
          pending.id = publicCovers && mangaId(source);
          const original = source.replace(/\.(256|512)\.jpg$/i,'');
          if (original !== source) {
            pending.urls.push(workerImage(original + '.512.jpg'),workerImage(original));
          }
        }
        retries.set(img,pending);
      }
      if (pending.id && pending.urls.length === 2) {
        linkedCovers ||= getLinkedCovers().catch(()=>new Map());
        const alternate = (await linkedCovers).get(pending.id);
        pending.id = null;
        if (!img.isConnected || img.dataset.mxTranslated === '1') return;
        if (alternate) {
          img.referrerPolicy = 'no-referrer';
          img.src = alternate;
          return;
        }
      }
      const next = pending.urls.shift();
      if (next) {
        img.src = next;
      } else if (pending.cover) {
        const missing = document.createElement('span');
        missing.className = 'hanru-cover-missing';
        missing.textContent = 'โหลดปกไม่ได้';
        img.replaceWith(missing);
      } else {
        img.alt = (img.alt || 'ภาพ') + ' · โหลดไม่สำเร็จ';
      }
    },true);
  }

  // A successful /browse response and even a pageinfo message can describe an
  // empty site shell. Wait for client rendering and withdraw the hint on recovery.
  function visible(el) {
    return el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
      && (!el.checkVisibility || el.checkVisibility({ opacityProperty:true }));
  }
  function hasContent() {
    const body = document.body;
    if (!body || !visible(body)) return false;
    if (body.innerText.trim()) return true;
    for (const el of body.querySelectorAll('img,video,canvas,iframe,svg,button,input,textarea,select')) {
      if (el instanceof HTMLImageElement && !el.naturalWidth) continue;
      if (visible(el) && el.getBoundingClientRect().width > 8) return true;
    }
    return getComputedStyle(body).backgroundImage !== 'none';
  }
  document.addEventListener('DOMContentLoaded', () => {
    let empty = false;
    function check() {
      if (hasContent()) {
        parent.postMessage({type:'mangax:content',empty:false},'*');
        return;
      }
      if (!empty) parent.postMessage({type:'mangax:content',empty:true},'*');
      empty = true;
      setTimeout(check,1500);
    }
    setTimeout(check,3500);
  }, {once:true});
}

export function addContentMonitor(doc, imageEndpoint) {
  const script = doc.createElement('script');
  script.textContent = '(' + monitorContent.toString() + ')();';
  if (imageEndpoint) {
    script.dataset.imageEndpoint = imageEndpoint;
    if (!privateSpace) script.dataset.publicCovers = '1';
    const style = doc.createElement('style');
    style.textContent = `
      .hanru-cover-missing,div.md-cover {
        display:grid;place-items:center;aspect-ratio:3/4;color:#c7cddb;
        font-size:13px;background:linear-gradient(145deg,#252b39,#151922)
      }
      .md-detail .hanru-cover-missing { width:120px;flex-shrink:0;border-radius:12px }
      div.md-cover:empty::after { content:"ไม่มีภาพปก" }`;
    doc.head.append(style);
  }
  doc.head.prepend(script);
}
