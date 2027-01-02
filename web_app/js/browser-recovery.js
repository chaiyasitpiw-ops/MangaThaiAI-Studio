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
    // Prefer a single batch of MangaDex cross-references.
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
    function anilist(query,variables) {
      return json('https://graphql.anilist.co',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({query,variables})
      });
    }
    const coverSrc = media => {
      const src = media.coverImage?.large;
      return /^https:\/\/s\d+\.anilist\.co\/file\/anilistcdn\/media\/manga\/cover\//i.test(src) ? src : '';
    };
    // Match only a full title/alias and the same publication year.
    // 乙女ゲー is published as both “Otomege” and “Otome Game”.
    const normalize = title => (title || '').normalize('NFKC').toLowerCase()
      .replace(/\botome[\s-]*(?:game|ge(?:e|i)?|gē)(?=\s|$)/g,'otomegame')
      .replace(/\bwo\b/g,'o').replace(/ō/g,'ou').replace(/ū/g,'uu').replace(/[^\p{L}\p{N}\p{M}]+/gu,'');
    const searchBatches = new Map();
    let catalogImages;
    async function byTitle(img) {
      catalogImages ||= [...document.querySelectorAll('img.md-cover,.md-detail img')];
      const offset = Math.floor(catalogImages.indexOf(img)/6)*6;
      if (offset < 0) return;
      if (!searchBatches.has(offset)) {
        searchBatches.set(offset,matchTitles(catalogImages.slice(offset,offset+6)).catch(()=>new Map()));
      }
      const candidates = await searchBatches.get(offset);
      return candidates.get(img)?.();
    }
    // Bound secondary requests per page, staying under Jikan's three requests/second.
    let nextLookup = 0, lookups = 0;
    async function otherEdition(name,year) {
      if (++lookups > 6) return '';
      const wait = Math.max(0,nextLookup-Date.now());
      nextLookup = Date.now()+wait+500;
      if (wait) await new Promise(resolve=>setTimeout(resolve,wait));
      const url = new URL('https://api.jikan.moe/v4/manga');
      url.searchParams.set('q',name);
      url.searchParams.set('sfw','true');
      url.searchParams.set('limit','10');
      const {data} = await json(url);
      const matches = (data || []).filter(book=>
        ['Manga','Manhwa','Manhua','One-shot'].includes(book.type) &&
        book.published?.prop?.from?.year === year &&
        book.titles?.some(entry=>normalize(entry.title) === normalize(name)));
      const src = matches.length === 1 && matches[0].images?.jpg?.image_url;
      return /^https:\/\/cdn\.myanimelist\.net\/images\/manga\//.test(src) ? src : '';
    }
    async function matchTitles(images) {
      const entries = [];
      const variables = {};
      for (const img of images) {
        const card = img.closest('.md-card,.md-detail');
        const title = card?.querySelector('.md-card-title,h1')?.textContent.trim();
        const meta = card?.querySelector('.md-card-meta,.md-sub')?.textContent;
        const year = Number(meta?.match(/(?:^|·\s*)((?:19|20)\d{2})(?:\s*·|$)/)?.[1]);
        if (!year || !title || title.length > 180 || !normalize(title)) continue;
        const key = 'q'+entries.length;
        // Search the common portion, then require the complete normalized name below.
        const query = title.replace(/[-:!]+/g,' ').trim();
        variables[key] = query.replace(/^otome\s*(?:game|ge(?:e|i)?|gē)\s+(?=.{15})/i,'') || title;
        entries.push({img,year,name:title,title:normalize(title),key});
      }
      const covers = new Map();
      if (!entries.length) return covers;
      const params = entries.map(({key})=>'$'+key+':String').join(',');
      const fields = entries.map(({key})=>key+':Page(perPage:5){media(type:MANGA,search:$'+key+
        ',format_in:[MANGA,ONE_SHOT],isAdult:false){title{romaji english native} synonyms startDate{year} coverImage{large}}}').join(' ');
      const {data} = await anilist('query('+params+'){'+fields+'}',variables);
      for (const {img,year,name,title,key} of entries) {
        const matches = (data?.[key]?.media || []).filter(media=>media.startDate?.year === year &&
          [...Object.values(media.title || {}),...(media.synonyms || [])].some(name=>normalize(name) === title));
        if (matches.length === 1) covers.set(img,()=>coverSrc(matches[0]));
        if (!matches.length) covers.set(img,()=>otherEdition(name,year).catch(()=>''));
      }
      return covers;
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
      if (!links.size) return null;
      const query = 'query($ids:[Int]) { Page(perPage:24) { media(type:MANGA,id_in:$ids) { id coverImage { large } } } }';
      const result = await anilist(query,{ids:[...new Set(links.values())]});
      for (const media of result.data?.Page?.media || []) {
        const src = coverSrc(media);
        if (!src) continue;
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
        linkedCovers ||= getLinkedCovers().catch(()=>null);
        const linked = await linkedCovers;
        const alternate = linked ? linked.get(pending.id) : await byTitle(img);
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

  // Fallback for pages served by an older Worker bridge without multi-segment support.
  if (!window.__MANGAX_SEG_BRIDGE__) {
    let segShow = true;
    const segStacks = new Map();
    const origNorm = (im) => {
      if (im.dataset?.mxOrigUrl) return im.dataset.mxOrigUrl;
      const raw = im.getAttribute('data-src') || im.getAttribute('data-original') || im.getAttribute('src') || '';
      try {
        if (raw.includes('/image?')) {
          const orig = new URL(raw, location.href).searchParams.get('url');
          if (orig) return new URL(orig, document.baseURI).href;
        }
        return raw && !raw.startsWith('data:') && !raw.startsWith('blob:') ? new URL(raw, document.baseURI).href : '';
      } catch { return ''; }
    };
    const clearStack = (url) => {
      const old = segStacks.get(url);
      if (!old) return;
      old.urls.forEach(u => { try { URL.revokeObjectURL(u); } catch {} });
      old.nodes.forEach(n => n.remove());
      segStacks.delete(url);
    };
    const ensureStyle = () => {
      if (document.getElementById('__mx_seg_fb_css__')) return;
      const st = document.createElement('style');
      st.id = '__mx_seg_fb_css__';
      st.textContent = '.mx-tx-stack{line-height:0;font-size:0;box-sizing:border-box;overflow:hidden}.mx-tx-seg{display:block!important;width:100%!important;height:auto!important;max-width:none!important;margin:0!important;padding:0!important;border:0!important;vertical-align:top!important}';
      (document.head || document.documentElement).appendChild(st);
    };
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'mangax:setTranslateView') {
        segShow = Boolean(d.showTranslated);
        document.querySelectorAll('img[data-mx-orig-url]').forEach((im) => {
          const st = im._mxStack;
          if (!st) return;
          if (segShow) {
            im.style.setProperty('display', 'none', 'important');
            st.style.display = st.dataset.mxDisplay || 'block';
          } else {
            st.style.display = 'none';
            if (im.dataset.mxOrigDisplay) im.style.display = im.dataset.mxOrigDisplay;
            else im.style.removeProperty('display');
          }
        });
      } else if (d.type === 'mangax:applyImage' && d.url && Array.isArray(d.segments) && d.segments.length > 1) {
        ensureStyle();
        clearStack(d.url);
        const urls = d.segments.map((seg) => URL.createObjectURL(new Blob([seg.buffer], { type: seg.mimeType || 'image/jpeg' })));
        const nodes = [];
        document.querySelectorAll('img').forEach((im) => {
          if (im.dataset?.mxGenerated === '1' || origNorm(im) !== d.url) return;
          if (!im.dataset.mxOrigUrl) {
            im.dataset.mxOrigUrl = d.url;
            im.dataset.mxOrigDisplay = im.style.display || '';
          }
          if (im._mxStack) im._mxStack.remove();
          const cs = getComputedStyle(im);
          const disp = (cs.display === 'inline' || cs.display === 'inline-block') ? 'inline-block' : 'block';
          const stack = document.createElement('span');
          stack.className = 'mx-tx-stack';
          stack.dataset.mxOrigUrl = d.url;
          stack.dataset.mxDisplay = disp;
          stack.style.width = '100%';
          stack.style.marginLeft = cs.marginLeft;
          stack.style.marginRight = cs.marginRight;
          if (cs.maxWidth && cs.maxWidth !== 'none') stack.style.maxWidth = cs.maxWidth;
          else if (d.naturalWidth) stack.style.maxWidth = d.naturalWidth + 'px';
          if (d.naturalWidth && d.naturalHeight) stack.style.aspectRatio = d.naturalWidth + ' / ' + d.naturalHeight;
          d.segments.forEach((seg, idx) => {
            const simg = document.createElement('img');
            simg.className = 'mx-tx-seg';
            simg.dataset.mxGenerated = '1';
            simg.src = urls[idx];
            if (seg.width) simg.width = seg.width;
            if (seg.height) simg.height = seg.height;
            simg.alt = im.alt || '';
            stack.appendChild(simg);
          });
          im.after(stack);
          im._mxStack = stack;
          nodes.push(stack);
          if (segShow) {
            im.style.setProperty('display', 'none', 'important');
            stack.style.display = disp;
          } else {
            stack.style.display = 'none';
          }
        });
        segStacks.set(d.url, { urls, nodes });
      }
    });
    window.addEventListener('pagehide', () => {
      for (const u of [...segStacks.keys()]) clearStack(u);
    });
  }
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
