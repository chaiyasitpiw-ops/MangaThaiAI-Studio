import { privateSpace } from './private-space.js';

// This function is serialized into an opaque sandbox. Keep page data out of script source.
function monitorContent() {
  const imageEndpoint = document.currentScript.dataset.imageEndpoint;
  if (imageEndpoint) {
    const resizePublicCovers = document.currentScript.dataset.resizeCovers === '1';
    const retries = new WeakMap();
    function workerImage(url) {
      const proxy = new URL(imageEndpoint);
      proxy.searchParams.set('url',url);
      proxy.searchParams.set('referer','https://mangadex.org/');
      return proxy.href;
    }
    function coverUrls(source) {
      const urls = [workerImage(source)];
      const original = source.replace(/\.(256|512)\.jpg$/i,'');
      if (original === source) return urls;
      // Both thumbnails can be missing while the API's original file is intact.
      urls.push(workerImage(original + (source.endsWith('.256.jpg') ? '.512.jpg' : '.256.jpg')));
      if (resizePublicCovers && /^https:\/\/uploads\.mangadex\.org\/covers\/[a-f0-9-]{36}\/[\w.-]+$/i.test(original)) {
        urls.push('https://wsrv.nl/?url=' + encodeURIComponent(original) + '&w=320&we&output=jpg&q=82');
      }
      urls.push(workerImage(original), original);
      return urls;
    }
    document.addEventListener('error', event => {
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
        pending = { cover, urls:cover ? coverUrls(source) : [workerImage(source)] };
        if (cover) img.dataset.mxOrigUrl = source;
        retries.set(img,pending);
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
    if (!privateSpace) script.dataset.resizeCovers = '1';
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
