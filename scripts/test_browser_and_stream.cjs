#!/usr/bin/env node
/**
 * E2E verification for:
 *  1. General all-website Browser (start page, /suggest autocomplete, DDG pagination, non-manga search)
 *  2. Continuous unlimited stream reader across single-image paginated sites (loop guard, auto-stream, DB single-chapter append)
 *  3. Tap-to-Pick (pick image #2 on multi-image page) & JS-only Next viewer stepping
 */
'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const WEB_APP_DIR = path.join(ROOT, 'web_app');
const ASURA = 'https://asurascans.com/comics/talent-swallowing-magician-6e0e08db/chapter/';
const WORKER_FILE = path.join(ROOT, 'cloudflare_worker', 'worker.js');


const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp'
};

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makeSolidPng(r, g, b, width = 220, height = 260) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const p = rowStart + 1 + x * 3;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(WEB_APP_DIR, rel);
      if (!fullPath.startsWith(WEB_APP_DIR)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      fs.readFile(fullPath, (err, data) => {
        if (err) {
          res.writeHead(404);
          return res.end('Not found');
        }
        const ext = path.extname(fullPath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function createMockFetch() {
  const pngs = {
    1: makeSolidPng(220, 40, 40),
    2: makeSolidPng(40, 180, 40),
    3: makeSolidPng(40, 80, 220),
    4: makeSolidPng(220, 180, 40),
    5: makeSolidPng(180, 40, 220),
    6: makeSolidPng(40, 200, 200),
    m1: makeSolidPng(120, 50, 90),
    m2: makeSolidPng(50, 140, 90),
    m3: makeSolidPng(50, 90, 160),
    js1: makeSolidPng(100, 100, 30),
    js2: makeSolidPng(30, 150, 120),
    js3: makeSolidPng(150, 50, 120)
  };

  return async function mockFetch(input, init) {
    const s = String(typeof input === 'string' ? input : input?.url || '');
    if (s.startsWith('https://www.bing.com/search?') && new URL(s).searchParams.get('q')?.startsWith('code geass')) {
      return new Response('<rss><channel><item><title>Microsoft Home</title><link>https://www.microsoft.com/</link></item></channel></rss>');
    }
    if (s.includes('lite.duckduckgo.com/lite/')) {
      const form = new URLSearchParams(init.body);
      if (form.get('q') === 'talent swallowing magician') {
        return new Response('<table><tr><td><a href="' + ASURA + '146" class="result-link">Talent Swallowing Magician Chapter 146</a></td></tr></table>');
      }
      if (form.get('q')?.startsWith('code geass')) {
        if (form.get('q').includes('โดจิน')) return new Response('');
        const label = form.get('kp') === '-2' ? 'extended' : 'standard';
        return new Response('<table><tr><td><a href="https://catalog.example/entry" class="result-link">Code Geass 18+ ' + label + '</a></td></tr></table>');
      }
      const bodyText = String(init?.body || '');
      if (bodyText.includes('s=10')) {
        return new Response(
          '<html><body><table>' +
            '<tr><td><a rel="nofollow" href="https://docs.python.org/3/" class="result-link">Python Docs Page 2</a></td></tr>' +
            '<tr><td class="result-snippet">Documentation on the web page 2</td></tr>' +
          '</table></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
      return new Response(
        '<html><body><table>' +
          '<tr><td><a rel="nofollow" href="https://duckduckgo.com/y.js?ad_domain=bad.test" class="result-link">Ad Result</a></td></tr>' +
          '<tr><td><a rel="nofollow" href="https://th.wikipedia.org/wiki/News" class="result-link">วิกิพีเดีย ภาษาไทย</a></td></tr>' +
          '<tr><td class="result-snippet">สารานุกรมเสรีทั่วไป</td></tr>' +
          '<tr><td><a rel="nofollow" href="https://pantip.com/forum/siliconvalley" class="result-link">Pantip Silicon Valley</a></td></tr>' +
          '<tr><td class="result-snippet">เว็บบอร์ดพูดคุยเรื่องทั่วไป</td></tr>' +
        '</table>' +
        '<form class="next_form" action="/lite/" method="post">' +
          '<input type="hidden" name="q" value="ข่าว">' +
          '<input type="hidden" name="s" value="10">' +
          '<input type="hidden" name="dc" value="11">' +
          '<input type="hidden" name="vqd" value="tok1">' +
        '</form></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }

    if (s.includes('suggestqueries.google.com/complete/search') || s.includes('duckduckgo.com/ac/')) {
      return new Response(
        JSON.stringify(['ข่าว', ['ข่าววันนี้', 'ข่าวเทคโนโลยี']]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const galImgMatch = s.match(/^https:\/\/gallery\.example\/img\/(\d+)\.png$/);
    if (galImgMatch) {
      return new Response(pngs[galImgMatch[1]], {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }
      });
    }

    const galPageMatch = s.match(/^https:\/\/(gallery|autostream)\.example\/page\/(\d+)$/);
    if (galPageMatch) {
      const host = galPageMatch[1];
      const n = Number(galPageMatch[2]);
      const nextN = host === 'gallery' ? (n < 6 ? n + 1 : 1) : (n < 2 ? n + 1 : 0);
      const prevHtml = n > 1 ? `<a rel="prev" href="/page/${n - 1}">Prev</a>` : '';
      const nextLinkHead = nextN ? `<link rel="next" href="/page/${nextN}">` : '';
      const nextAnchorOpen = nextN ? `<a href="/page/${nextN}">` : '';
      const nextAnchorClose = nextN ? `</a>` : '';
      const nextBtn = nextN ? `<a rel="next" href="/page/${nextN}">Next Image</a>` : '';
      const html = `<!doctype html><html><head><title>${host === 'autostream' ? 'AutoStream' : 'Gallery'} Image ${n}</title>${nextLinkHead}</head><body><main>${nextAnchorOpen}<img src="https://${host}.example/img/${n}.png" width="220" height="260" alt="Photo ${n}">${nextAnchorClose}${prevHtml}${nextBtn}</main></body></html>`;
      return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    const autoImgMatch = s.match(/^https:\/\/autostream\.example\/img\/([12])\.png$/);
    if (autoImgMatch) {
      return new Response(pngs[autoImgMatch[1]], {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }
      });
    }

    if (s.startsWith(ASURA)) {
      const n = s.slice(ASURA.length);
      const controls = n !== '146' ? '' :
        '<select id="chapter" onchange="location.href=this.value"><option selected value="146">Chapter 146</option>' +
        '<option value="123">Chapter 123</option><option value="123.5" data-url="' + ASURA + '123.5">Chapter 123.5</option>' +
        '<option value="https://elsewhere.example/chapter/99">Chapter 99</option></select>' +
        '<select id="page"><option>1</option><option>2</option></select>' +
        '<a href="../chapter/147">Next chapter</a>';
      return new Response('<html><head><title>Talent Swallowing Magician - Chapter ' + n + '</title></head><body>' +
        controls + '<div class="reading-content"><img src="https://multi.example/img/m1.png"><img src="https://multi.example/img/m2.png"></div></body></html>',
        {headers:{'Content-Type':'text/html; charset=utf-8'}});
    }
    const multiImgMatch = s.match(/^https:\/\/multi\.example\/img\/(m\d)\.png$/);
    if (multiImgMatch) {
      return new Response(pngs[multiImgMatch[1]], {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }
      });
    }
    const chapter = s.match(/^https:\/\/multi\.example\/chapter\/([123])$/);
    if (chapter) {
      return new Response(
        `<html><head><title>Moonrise - Chapter ${chapter[1]} | Reader</title></head><body>` +
        '<div class="reading-content"><img src="/img/m1.png"><img src="/img/m2.png"></div></body></html>',
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
    if (s === 'https://multi.example/gallery') {
      return new Response(
        `<!doctype html><html><head><title>Multi Gallery</title></head><body><article>` +
          `<img src="/img/m1.png" width="220" height="260" alt="First">` +
          `<img src="/img/m2.png" width="220" height="260" alt="Second">` +
          `<img src="/img/m3.png" width="220" height="260" alt="Third">` +
        `</article></body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }

    const jsImgMatch = s.match(/^https:\/\/jsviewer\.example\/img\/(js\d)\.png$/);
    if (jsImgMatch) {
      return new Response(pngs[jsImgMatch[1]], {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }
      });
    }
    if (s === 'https://jsviewer.example/viewer') {
      return new Response(
        `<!doctype html><html><head><title>JS Single Viewer</title></head><body>` +
          `<div id="viewer"><img id="mainImg" src="/img/js1.png" width="220" height="260"></div>` +
          `<button id="jsNextBtn" type="button" onclick="window.parent.postMessage({type:'mangax:pageinfo',images:['https://jsviewer.example/img/js1.png'],hasJsNextControl:true},'*');window.__jsIdx=(window.__jsIdx||1)+1;var im=document.getElementById('mainImg');im.src='/img/js'+window.__jsIdx+'.png';">Next Slide</button>` +
        `</body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }

    if (s === 'https://popunder.example/img/p1.png') {
      return new Response(pngs.m1, {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }
      });
    }
    if (s === 'https://popunder.example/ch/1') {
      return new Response(
        `<!doctype html><html><head><title>Popunder Site Ch 1</title></head><body>` +
          `<div class="reading-content"><img src="/img/p1.png" width="220" height="260"></div>` +
          `<a id="adLink" href="https://juicyads.com/click" target="_blank">Ad Banner</a>` +
          `<script src="https://js.juicyads.com/jp.php?c=1"></script>` +
          `<script>document.body.addEventListener('click',function(){window.open('https://massive-hall.com/ad','_blank');});</script>` +
        `</body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }

    if (s.includes('translate.googleapis.com/translate_a/single')) {
      const u = new URL(s);
      const q = u.searchParams.get('q') || '';
      const mapText = (txt) => String(txt || '')
        .replace(/Capítulo 49/g, 'ตอนที่ 49')
        .replace(/Siguiente ›/g, 'ถัดไป ›')
        .replace(/Siguiente/g, 'ถัดไป');
      return new Response(
        JSON.stringify([[[mapText(q), q, null, null, 1]]]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const subMediaMatch = s.match(/^https:\/\/media-mock\.submanhwa\.example\/p([12])\.png$/);
    if (subMediaMatch) {
      const k = 'm' + subMediaMatch[1];
      return new Response(pngs[k] || pngs.m1, {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }
      });
    }
    if (s === 'https://submanhwa-mock.example/serie/demo/49') {
      return new Response(
        `<!doctype html><html lang="es"><head><title>Uso mi Cuerpo Capítulo 49</title></head><body>` +
          `<header><h1 id="chapTitle">Capítulo 49</h1><a id="nextChapLink" href="/serie/demo/50">Siguiente ›</a></header>` +
          `<div class="reading-content">` +
            `<img id="smImg1" class="img-responsive lazy-smart" src="https://media-mock.submanhwa.example/p1.png" data-src="https://media-mock.submanhwa.example/p1.png" width="220" height="260">` +
            `<img id="smImg2" class="img-responsive lazy-smart" src="https://media-mock.submanhwa.example/p2.png" data-src="https://media-mock.submanhwa.example/p2.png" width="220" height="260">` +
          `</div>` +
        `</body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }

    if (s.includes('th.wikipedia.org') || s.includes('pantip.com')) {
      return new Response('<html><head><title>General Page</title></head><body><h1>General Content</h1></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    return new Response('Not mocked: ' + s, { status: 404 });
  };
}

const OFFLINE_TRANSLATOR_MOCK = `
export function loadedTesseractLanguage() { return null; }
export function inferLangFromUrl() { return 'en'; }
export function isEmptyOcrText(v) { return !String(v || '').trim(); }
export function cleanAndValidateOcrText(v) { return String(v || '').trim(); }
export function detectSpeechBubbles() { return []; }
export async function translateSingleClient(t) { return 'แปล:' + String(t || ''); }
export async function translatePageOffline(srcOrBlob, options = {}) {
  const action = window.ocrActions?.shift();
  if (action === 'transient') throw Object.assign(new Error('unavailable'), {status:503});
  if (action === 'blank') return {bubbles: []};
  if (action === 'draft') return {bubbles: [], draft: {ready: [], missing: [{id:'unfinished'}]}};
  if (action === 'resume') window.didResume = options.resume?.missing[0].id === 'unfinished';
  const id = 'b-' + Math.random().toString(36).slice(2, 7);
  return {
    bubbles: [{
      id,
      xmin: 15,
      ymin: 15,
      xmax: 85,
      ymax: 45,
      original: 'Sample dialogue',
      thai: 'ทดสอบแปลต่อเนื่อง',
      fontPx: 18,
      bgHex: '#ffffff',
      textHex: '#111111'
    }],
    watermarks: [],
    width: 220,
    height: 260,
    draft: null
  };
}
export async function retranslateRegionOffline() {
  return { text: 'ทดสอบแปลต่อเนื่อง', source: 'Sample' };
}
`;

async function run() {
  const workerMod = await import(pathToFileURL(WORKER_FILE).href);
  const worker = workerMod.default;
  const mockFetch = createMockFetch();
  const prevGlobalFetch = globalThis.fetch;

  const { server, url: localUrl } = await startStaticServer();
  const appUrl = process.env.APP_URL || localUrl;
  // A separate origin also covers speculative image loads from opaque frames,
  // which can bypass Playwright's network routing on some browser versions.
  const proxyServer = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, WORKER_ORIGIN);
      if (url.pathname === '/browse' && url.searchParams.get('url') === 'https://multi.example/chapter/3') {
        res.writeHead(200, {'Content-Type':'text/html','Access-Control-Allow-Origin':'*'});
        return res.end('<html><body>Waiting for images</body></html>');
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await worker.fetch(new Request(url, {
        method:req.method, headers:req.headers, body:chunks.length ? Buffer.concat(chunks) : undefined
      }), {});
      res.writeHead(response.status,Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) { res.writeHead(500); res.end(String(error)); }
  });
  await new Promise(resolve => proxyServer.listen(0, '127.0.0.1', resolve));
  const WORKER_ORIGIN = 'http://127.0.0.1:' + proxyServer.address().port;
  let browser, page;
  const errors = [];

  try {
    globalThis.fetch = mockFetch;

    const launchOpts = {
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    };
    if (process.env.CHROMIUM_PATH) launchOpts.executablePath = process.env.CHROMIUM_PATH;
    else if (fs.existsSync('/usr/bin/google-chrome')) launchOpts.executablePath = '/usr/bin/google-chrome';

    browser = await chromium.launch(launchOpts);
    const context = await browser.newContext({
      viewport: { width: 412, height: 915 },
      serviceWorkers: 'allow'
    });
    page = await context.newPage();

    page.on('response', response => {
      if(response.status() >= 400) console.warn('Fixture request failed', response.status(), response.url());
    });
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        const url = msg.location().url;
        if (!text.includes('favicon.ico') && !url.endsWith('/favicon.ico')) errors.push('console.error ' + url + ': ' + text);
      }
    });

    // Keep the mock translator and fixture resources under Playwright's control.
    await context.route('**/sw.js', route=>route.fulfill({contentType:'application/javascript',body:'// test worker'}));
    await context.route('**/js/translator-offline.js', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript; charset=utf-8',
        body: OFFLINE_TRANSLATOR_MOCK
      });
    });

    await context.addInitScript(origin => {
      if (window === window.top) {
        const key = 'mangathai_x_settings_v2';
        localStorage.setItem(key, JSON.stringify({...JSON.parse(localStorage.getItem(key)||'{}'),workerUrl:origin}));
      }
    }, WORKER_ORIGIN);

    for (const prefix of ['https://asurascans.com/**', 'https://gallery.example/**', 'https://autostream.example/**', 'https://multi.example/**', 'https://jsviewer.example/**', 'https://popunder.example/**', 'https://submanhwa-mock.example/**', 'https://media-mock.submanhwa.example/**']) {
      await context.route(prefix, async (route) => {
        const res = await mockFetch(route.request().url());
        const buf = Buffer.from(await res.arrayBuffer());
        const headers = {};
        res.headers.forEach((v, k) => { headers[k] = v; });
        await route.fulfill({ status: res.status, headers, body: buf });
      });
    }

    await context.route('https://fonts.googleapis.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/css', body: '' })
    );
    await context.route('https://fonts.gstatic.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'font/woff2', body: '' })
    );

    await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-tab="browser"]', { timeout: 15000 });

    // =========================================================================
    // TEST A: General all-website Browser (start page, /suggest, pagination)
    // =========================================================================
    await page.click('[data-tab="browser"]');
    await page.waitForSelector('#browserOverlay.open', { timeout: 10000 });
    await page.waitForSelector('#browserStartSearchForm', { timeout: 10000 });

    const startText = await page.locator('#browserStartView').innerText();
    assert.ok(startText.includes('วันนี้อ่านอะไรดี'), 'Hanru start page');
    assert.equal(await page.locator('#browserOverlay input:visible').count(), 1);
    assert.equal(await page.locator('#btnBrowserTranslatePage').isVisible(), false);
    await page.click('#btnAddShortcut');
    await page.fill('#browserShortcutForm [name=site]', 'My comics');
    await page.fill('#browserShortcutForm [name=link]', 'shelf.example/path');
    await page.click('#browserShortcutForm button[type=submit]');
    assert.equal(await page.locator('[data-browse-url="https://shelf.example/path"]').innerText(), 'My comics');
    assert.ok(startText.includes('Wikipedia ไทย') && startText.includes('Pantip'), 'Start page should show general quick sites');
    assert.equal(startText.includes('Newxtoon5'), false, 'Start page must not show Newxtoon5 when private shelf is locked');

    await page.click('#browserStartSearchInput');
    // A pending blur from the previous interaction must not cancel new input.
    await page.locator('#browserStartSearchInput').evaluate(el => { el.blur(); el.focus(); });
    await page.fill('#browserStartSearchInput', 'ข่าว');
    await page.waitForSelector('#browserStartSuggestList .browser-google-suggest-item', { timeout: 10000 });
    const inlineSuggestText = await page.locator('#browserStartSuggestList').innerText();
    assert.ok(inlineSuggestText.includes('ข่าววันนี้'), 'Inline Google autocomplete suggestions should appear below start search box');
    await page.press('#browserStartSearchInput', 'ArrowDown');
    assert.equal(await page.locator('#browserStartSuggestList [aria-selected=true]').count(), 1);
    await page.press('#browserStartSearchInput', 'Escape');
    assert.equal(await page.locator('#browserStartSuggestList').isVisible(), false);

    await page.click('#browserStartSearchForm button[type="submit"]');
    await page.waitForFunction(() => {
      const sv = document.getElementById('browserSearchView');
      const res = document.getElementById('browserSearchResults');
      return sv && !sv.hidden && res && res.innerText.includes('วิกิพีเดีย');
    }, { timeout: 10000 });
    assert.equal(await page.locator('#browserResultsSearchInput').inputValue(), 'ข่าว', 'Results header search input should show current query');
    const page1Text = await page.locator('#browserSearchResults').innerText();
    assert.ok(page1Text.includes('วิกิพีเดีย') && page1Text.includes('Pantip Silicon Valley'), 'Search page 1 should display general websites');

    await page.waitForSelector('#btnBrowserSearchMore', { timeout: 10000 });
    await page.click('#btnBrowserSearchMore');
    await page.waitForFunction(() => {
      const el = document.getElementById('browserSearchResults');
      return el && el.innerText.includes('Python Docs Page 2');
    }, { timeout: 10000 });

    await page.fill('#browserAddressInput', 'ข่าว');
    await page.waitForSelector('#browserSuggestList .browser-suggest-item', { timeout: 10000 });
    const suggestText = await page.locator('#browserSuggestList').innerText();
    assert.ok(suggestText.includes('ข่าววันนี้') && suggestText.includes('ข่าวเทคโนโลยี'), 'Autocomplete suggestions should appear');
    await page.press('#browserAddressInput', 'Escape');

    await page.fill('#browserAddressInput', 'https://www.google.com/');
    await page.press('#browserAddressInput', 'Enter');
    await page.waitForSelector('#browserStartView:not([hidden]) #browserStartSearchForm', { timeout: 10000 });

    await page.fill('#browserStartSearchInput', 'https://www.google.com/search?q=ข่าว');
    await page.press('#browserStartSearchInput', 'Enter');
    await page.waitForFunction(() => {
      const sv = document.getElementById('browserSearchView');
      const res = document.getElementById('browserSearchResults');
      return sv && !sv.hidden && res && res.innerText.includes('วิกิพีเดีย');
    }, { timeout: 10000 });

    // Fallback results should not bury the query under unrelated homepages.
    await page.fill('#browserAddressInput', 'code geass โดจิน');
    await page.press('#browserAddressInput', 'Enter');
    await page.waitForSelector('#browserSearchResults .empty-hint', { timeout: 8000 });
    assert.equal(await page.locator('#browserIncludeAdult').count(), 0);
    assert.doesNotMatch(await page.innerText('#browserSearchResults'), /Microsoft|18\+/);
    assert.equal(await page.locator('#browserSearchMeta a[href*="safe=off"]').count(),0);
    await page.fill('#browserAddressInput', 'code geass 18+');
    await page.press('#browserAddressInput', 'Enter');
    await page.waitForSelector('#shelfSwitch[open]');
    assert.ok(!await page.evaluate(()=>localStorage.getItem('mangathai_x_browser_history_v1')?.includes('code geass 18+')));
    await page.click('#cancelSwitch');
    // Verify the same search with an independent private tab.
    const personal = await context.newPage();
    await personal.goto(appUrl);
    await personal.click('#chooseShelf');
    await personal.click('#shelfSwitchForm [type=submit]');
    await personal.waitForSelector('#leavePrivate');
    await personal.fill('#homeUrlInput', 'code geass โดจิน');
    await personal.click('#btnFetchUrl');
    await personal.locator('.browser-result-title', { hasText: 'Code Geass 18+ extended' }).waitFor({timeout:8000});
    assert.equal(await personal.inputValue('#browserResultsSearchInput'), 'code geass โดจิน');
    assert.equal(await personal.isChecked('#browserIncludeAdult'),true);
    const direct = await personal.locator('#browserSearchMeta a').evaluateAll(links => links.map(a => a.href));
    assert.equal(new URL(direct[0]).searchParams.get('safe'), 'off');
    assert.equal(new URL(direct[1]).searchParams.get('kp'), '-2');
    assert.equal(new URL(direct[1]).searchParams.get('q'), 'code geass โดจิน');
    await personal.click('#browserIncludeAdult');
    await personal.waitForSelector('#browserSearchResults .empty-hint', {timeout:8000});
    await personal.close();

    // Asura-style chapter numbers, a scripted dropdown, and a non-chapter page selector.
    await page.fill('#browserAddressInput','talent swallowing magician');
    await page.press('#browserAddressInput','Enter');
    await page.locator('.browser-result-title',{hasText:'Talent Swallowing Magician'}).first().click({timeout:8000});
    const chapterPicker = page.locator('#browserChapterPicker');
    const atChapter = async number => {
      await page.waitForFunction(url => document.getElementById('browserAddressInput').value === url, ASURA + number, {timeout:6000});
      await page.locator('#browserWebView iframe[data-target-url="' + ASURA + number + '"]').contentFrame().locator('.reading-content').waitFor({timeout:8000});
    };
    await atChapter('146');
    const frame146 = page.frameLocator('#browserWebView iframe[data-target-url$="/chapter/146"]');
    await chapterPicker.locator('option',{hasText:'Chapter 123.5'}).waitFor({state:'attached',timeout:5000});
    assert.equal(await chapterPicker.locator('option[value*="elsewhere"]').count(),0);
    await frame146.locator('#page').selectOption('2');
    assert.equal(await page.inputValue('#browserAddressInput'), ASURA + '146');
    await frame146.locator('#chapter').selectOption('123');
    await atChapter('123');
    await page.click('#btnBrowserBottomBack');
    await atChapter('146');
    await chapterPicker.locator('select').selectOption(ASURA+'123.5');
    await atChapter('123.5');
    await chapterPicker.locator('input').fill('87');
    await chapterPicker.locator('input').press('Enter');
    await atChapter('87');
    await chapterPicker.locator('select').selectOption(ASURA+'24');
    await atChapter('24');
    await chapterPicker.locator('select').selectOption(ASURA+'125');
    await atChapter('125');
    await chapterPicker.locator('input').fill('-1');
    await chapterPicker.locator('button').click();
    assert.equal(await page.inputValue('#browserAddressInput'), ASURA+'125');

    // TEST A2: Popunder/ad-hijack protection on proxied websites
    await page.fill('#browserAddressInput', 'https://popunder.example/ch/1');
    await page.press('#browserAddressInput', 'Enter');
    assert.equal(await chapterPicker.locator('option[value*="asurascans"]').count(),0);
    const popFrame = page.frameLocator('#browserWebView iframe');
    await popFrame.locator('img[src*="p1.png"]').waitFor({ state: 'visible', timeout: 15000 });
    const sandboxAttr = await page.locator('#browserWebView iframe.browser-frame').first().getAttribute('sandbox');
    assert.equal(String(sandboxAttr || '').includes('allow-popups'), false, 'iframe sandbox must not include allow-popups');
    const tabsBeforePop = Number(await page.locator('#browserTabCount').innerText());
    await popFrame.locator('body').click();
    assert.equal(await popFrame.locator('#adLink').count(),0,'Ad link removed before display');
    await popFrame.locator('body').evaluate(body => {
      const link = document.createElement('a');
      link.href = 'https://juicyads.com/click';
      link.target = '_blank';
      link.textContent = 'Late ad';
      body.append(link);
      link.click();
      const wrapper = document.createElement('div');
      wrapper.innerHTML = '<div class="ad-overlay"></div><img id="late-image"><img id="chapter-art" data-src="/ch/2.jpg">';
      body.append(wrapper);
    });
    await popFrame.locator('#late-image').evaluate(node=>node.dataset.src='/ads/late.jpg');
    await popFrame.getByText('Late ad').waitFor({state:'detached',timeout:3000});
    await popFrame.locator('.ad-overlay,#late-image').waitFor({state:'detached',timeout:3000});
    assert.equal(await popFrame.locator('#chapter-art').count(),1);
    await page.waitForTimeout(350);
    assert.equal(context.pages().length, 1, 'No popup windows may open from proxied iframe');
    assert.equal(Number(await page.locator('#browserTabCount').innerText()), tabsBeforePop, 'Ad popunder must not open extra browser tab');
    assert.equal(await page.locator('#browserAddressInput').inputValue(), 'https://popunder.example/ch/1', 'Address bar must stay on target chapter');

    // Reopening browser after visiting a webpage must open directly onto the start page while preserving the previous tab
    await page.click('#btnBrowserClose');
    await page.waitForFunction(() => !document.getElementById('browserOverlay')?.classList.contains('open'), { timeout: 10000 });
    await page.click('[data-tab="browser"]');
    await page.waitForSelector('#browserOverlay.open', { timeout: 10000 });
    await page.waitForSelector('#browserStartView:not([hidden]) #browserStartSearchForm', { timeout: 10000 });
    assert.equal(await page.locator('#browserTabCount').innerText(), '2', 'Reopening browser onto the start page should preserve prior webpage tab');

    assert.ok(await page.locator('.browser-history-item .history-resume').count());
    assert.equal(await page.locator('[data-browse-url="https://shelf.example/path"]').count(), 1);
    const countBefore = await page.locator('.browser-history-item').count();
    await page.locator('.history-remove').last().click();
    assert.equal(await page.locator('.browser-history-item').count(), countBefore - 1);
    console.log('TEST A PASSED: All-web start page, /suggest, search, pagination, Google interception & popunder block verified.');

    // =========================================================================
    // TEST B: 6-page single-image website -> continuous unlimited reader + loop guard + auto-stream + DB single chapter
    // =========================================================================
    await page.fill('#browserStartSearchInput', 'https://gallery.example/page/1');
    await page.press('#browserStartSearchInput', 'Enter');
    await page.waitForSelector('#browserChapterBanner.show, #browserChapterBanner:not([hidden])', { timeout: 15000 });
    await page.waitForFunction(() => {
      const b = document.getElementById('browserChapterBanner');
      return b && getComputedStyle(b).display !== 'none' && !b.hidden;
    }, { timeout: 15000 });

    await page.click('#btnBrowserTranslateBanner');
    await page.waitForSelector('#readerOverlay.open', { timeout: 15000 });
    await page.waitForSelector('#readerStreamBar:not([hidden])', { timeout: 15000 });

    // Wait for page 1 translation to finish
    await page.waitForFunction(() => {
      const s = document.getElementById('readerSubtitle')?.textContent || '';
      return s.includes('แปลแล้ว 1/1') || s.includes('1/1 หน้า');
    }, { timeout: 15000 });

    // Step through pages 2..6 via #btnStreamNext
    for (let targetCount = 2; targetCount <= 6; targetCount++) {
      await page.waitForFunction(() => {
        const btn = document.getElementById('btnStreamNext');
        return btn && !btn.disabled;
      }, { timeout: 15000 });
      await page.click('#btnStreamNext');
      await page.waitForFunction((n) => {
        const cards = document.querySelectorAll('#readerPages .reader-page-card');
        const sub = document.getElementById('readerSubtitle')?.textContent || '';
        return cards.length === n && (sub.includes(`แปลแล้ว ${n}/${n}`) || sub.includes(`${n}/${n} หน้า`));
      }, targetCount, { timeout: 15000 });
    }

    // Verify loop guard after page 6 (whose <link rel="next"> points back to /page/1)
    await page.waitForFunction(() => {
      const btn = document.getElementById('btnStreamNext');
      const ctr = document.getElementById('streamCounterText')?.textContent || '';
      return btn && btn.disabled && ctr.includes('6 / 6');
    }, { timeout: 15000 });

    // Also switch to Paged mode (manga_ltr) and test stepPage navigation backward/forward without crash
    await page.click('#btnReaderDrawerToggle');
    await page.waitForSelector('#readerModeSelect', { state: 'visible', timeout: 5000 });
    await page.selectOption('#readerModeSelect', 'manga_ltr');
    await page.click('#btnReaderDrawerToggle');
    await page.click('#btnReaderPrevPage');
    await page.click('#btnReaderNextPage');
    await page.click('#btnReaderDrawerToggle');
    await page.selectOption('#readerModeSelect', 'webtoon');
    await page.click('#btnReaderDrawerToggle');

    // Verify DB persisted all 6 pages inside a SINGLE chapter
    const dbCheck = await page.evaluate(async () => {
      const mod = await import('/js/db.js');
      const series = await mod.getAllSeries();
      const targetSeries = series.find((s) => String(s.sourceUrl || s.title || '').includes('gallery.example') || String(s.title || '').includes('Gallery Image'));
      if (!targetSeries) return { found: false, titles: series.map((s) => s.title) };
      const chapters = await mod.getChaptersBySeries(targetSeries.id);
      const pages = chapters[0] ? await mod.getPagesByChapter(chapters[0].id) : [];
      const translatedCount = pages.filter((p) => Array.isArray(p.bubbles) && p.bubbles.length > 0).length;
      return { found: true, chapterCount: chapters.length, pageCount: pages.length, translatedCount };
    });
    assert.equal(dbCheck.found, true, `Expected Gallery Image series in DB, got: ${JSON.stringify(dbCheck)}`);
    assert.equal(dbCheck.chapterCount, 1, 'Expected all streamed images in 1 chapter');
    assert.equal(dbCheck.pageCount, 6, 'Expected 6 pages in streamed chapter');
    assert.equal(dbCheck.translatedCount, 6, 'Expected all 6 streamed pages translated');

    await page.click('#btnReaderClose');
    await page.waitForFunction(() => !document.getElementById('readerOverlay')?.classList.contains('open'), { timeout: 10000 });

    // Also verify Auto-Stream scroll trigger on a distinct URL pair (/page/1 -> /page/2)
    await page.click('[data-tab="browser"]');
    await page.waitForSelector('#browserOverlay.open', { timeout: 10000 });
    await page.fill('#browserStartSearchInput', 'https://autostream.example/page/1');
    await page.press('#browserStartSearchInput', 'Enter');
    await page.waitForFunction(() => {
      const b = document.getElementById('browserChapterBanner');
      return b && getComputedStyle(b).display !== 'none' && !b.hidden;
    }, { timeout: 15000 });
    await page.click('#btnBrowserTranslateBanner');
    await page.waitForSelector('#readerOverlay.open', { timeout: 15000 });
    await page.waitForFunction(() => {
      const sub = document.getElementById('readerSubtitle')?.textContent || '';
      return sub.includes('1/1');
    }, { timeout: 15000 });

    await page.click('#btnStreamAutoNext');
    // Small images may already have reached the end before the first poll.
    await page.waitForFunction(() => document.querySelector('#btnStreamAutoNext.accent') ||
      document.querySelectorAll('#readerPages .reader-page-card').length===2, null, {timeout:5000});
    await page.evaluate(() => {
      const st = document.getElementById('readerStage');
      if (st) {
        st.scrollTop = st.scrollHeight;
        st.dispatchEvent(new Event('scroll'));
      }
    });
    await page.waitForFunction(() => {
      const cards = document.querySelectorAll('#readerPages .reader-page-card');
      const sub = document.getElementById('readerSubtitle')?.textContent || '';
      return cards.length >= 2 && sub.includes('2/2');
    }, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('#btnStreamAutoNext').disabled &&
      !document.querySelector('#btnStreamAutoNext').classList.contains('accent'), null, {timeout:5000});

    await page.click('#btnReaderClose');
    await page.waitForFunction(() => !document.getElementById('readerOverlay')?.classList.contains('open'), { timeout: 10000 });
    console.log('TEST B PASSED: 6-page stream, loop guard, auto-stream & single-chapter DB verified.');

    // =========================================================================
    // TEST C1: Tap-to-Pick (#btnBrowserPickImage -> click image #2 on multi-image page)
    // =========================================================================
    await page.click('[data-tab="browser"]');
    await page.waitForSelector('#browserOverlay.open', { timeout: 10000 });
    await page.fill('#browserStartSearchInput', 'https://multi.example/gallery');
    await page.press('#browserStartSearchInput', 'Enter');

    const multiFrame = page.frameLocator('#browserWebView iframe');
    await multiFrame.locator('img[src*="m2.png"]').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => {
      const b = document.getElementById('browserChapterBanner');
      const btn = document.getElementById('btnBrowserPickImage');
      return b && !b.hidden && btn && !btn.disabled;
    }, { timeout: 15000 });
    await page.click('#btnBrowserPickImage');
    await page.waitForSelector('#btnBrowserPickImage.active', { timeout: 5000 });

    await multiFrame.locator('img[src*="m2.png"]').click();

    await page.waitForSelector('#readerOverlay.open', { timeout: 15000 });
    await page.waitForFunction(() => {
      const cards = document.querySelectorAll('#readerPages .reader-page-card');
      return cards.length === 3;
    }, { timeout: 15000 });
    const counterPick = await page.locator('#streamCounterText').innerText();
    assert.ok(counterPick.includes('2 / 3') || counterPick.includes('รูปที่ 2'), `Expected picked page 2 / 3, got: ${counterPick}`);
    await page.click('#btnReaderClose');
    await page.waitForFunction(() => !document.getElementById('readerOverlay')?.classList.contains('open'), { timeout: 10000 });
    console.log('TEST C1 PASSED: Tap-to-Pick opened Reader directly at picked image #2.');

    // =========================================================================
    // TEST C2: JS-only Next button viewer (iframe button click -> stream append)
    // =========================================================================
    await page.click('[data-tab="browser"]');
    await page.waitForSelector('#browserOverlay.open', { timeout: 10000 });
    await page.fill('#browserStartSearchInput', 'https://jsviewer.example/viewer');
    await page.press('#browserStartSearchInput', 'Enter');
    await page.waitForFunction(() => {
      const b = document.getElementById('browserChapterBanner');
      return b && getComputedStyle(b).display !== 'none' && !b.hidden;
    }, { timeout: 15000 });

    await page.click('#btnBrowserTranslateBanner');
    await page.waitForSelector('#readerOverlay.open', { timeout: 15000 });
    await page.waitForFunction(() => {
      const sub = document.getElementById('readerSubtitle')?.textContent || '';
      return sub.includes('1/1');
    }, { timeout: 15000 });

    await page.waitForFunction(() => {
      const btn = document.getElementById('btnStreamNext');
      return btn && !btn.disabled;
    }, { timeout: 15000 });

    await page.click('#btnStreamNext');
    await page.waitForFunction(() => {
      const cards = document.querySelectorAll('#readerPages .reader-page-card');
      const sub = document.getElementById('readerSubtitle')?.textContent || '';
      return cards.length === 2 && sub.includes('2/2');
    }, { timeout: 15000 });

    await page.click('#btnStreamNext');
    await page.waitForFunction(() => {
      const cards = document.querySelectorAll('#readerPages .reader-page-card');
      const sub = document.getElementById('readerSubtitle')?.textContent || '';
      return cards.length === 3 && sub.includes('3/3');
    }, { timeout: 15000 });

    console.log('TEST C2 PASSED: JS-only Next button stepped through js1 -> js2 -> js3 in reader.');

    // =========================================================================
    // TEST D: Full-page in-place translation (DOM text + images, Original <-> Thai)
    // =========================================================================
    await page.click('#btnReaderClose');
    await page.waitForFunction(() => !document.getElementById('readerOverlay')?.classList.contains('open'), { timeout: 10000 });
    await page.click('[data-tab="browser"]');
    await page.waitForSelector('#browserOverlay.open', { timeout: 10000 });

    await page.fill('#browserStartSearchInput', 'https://submanhwa-mock.example/serie/demo/49');
    await page.press('#browserStartSearchInput', 'Enter');
    await page.waitForFunction(() => {
      const btn = document.getElementById('btnBrowserTranslatePage');
      const b = document.getElementById('browserChapterBanner');
      return btn && !btn.disabled && btn.textContent.includes('2 รูป') && b && getComputedStyle(b).display !== 'none';
    }, { timeout: 15000 });

    await page.evaluate(() => { window.ocrActions = ['transient', 'ok', 'draft', 'resume']; });
    await page.click('#btnBrowserTranslatePage');

    // Must stay inside #browserOverlay and never open #readerOverlay
    await page.waitForFunction(() => {
      const btn = document.getElementById('btnBrowserTranslatePage');
      return btn && btn.classList.contains('is-translated');
    }, { timeout: 25000 });

    assert.equal(await page.evaluate(() => window.didResume), true);
    const subFrame = await (await page.locator('#browserWebView iframe[data-target-url*="submanhwa-mock.example"]').elementHandle()).contentFrame();
    assert.ok(subFrame, 'Expected submanhwa-mock iframe');

    const overlayState1 = await page.evaluate(() => ({
      browserOpen: Boolean(document.getElementById('browserOverlay')?.classList.contains('open')),
      readerOpen: Boolean(document.getElementById('readerOverlay')?.classList.contains('open'))
    }));
    const inPlaceState = await subFrame.evaluate(() => {
      const im1 = document.getElementById('smImg1');
      const im2 = document.getElementById('smImg2');
      return {
        chapText: document.getElementById('chapTitle')?.textContent || '',
        nextText: document.getElementById('nextChapLink')?.textContent || '',
        im1Src: im1?.getAttribute('src') || '',
        im2Src: im2?.getAttribute('src') || '',
        im1Tx: im1?.dataset?.mxTranslated || '',
        im2Tx: im2?.dataset?.mxTranslated || '',
        im1Lazy: Boolean(im1?.classList?.contains('lazy-smart'))
      };
    });
    assert.equal(overlayState1.browserOpen, true, 'Browser overlay must stay open');
    assert.equal(overlayState1.readerOpen, false, 'Reader overlay must NOT open during in-place translation');
    assert.ok(inPlaceState.chapText.includes('ตอนที่ 49'), `Expected translated heading, got: ${inPlaceState.chapText}`);
    assert.ok(inPlaceState.nextText.includes('ถัดไป'), `Expected translated next link, got: ${inPlaceState.nextText}`);
    assert.ok(inPlaceState.im1Src.startsWith('blob:') && inPlaceState.im2Src.startsWith('blob:'), 'Images must be replaced inline with translated blob URLs');
    assert.equal(inPlaceState.im1Tx, '1');
    assert.equal(inPlaceState.im2Tx, '1');
    assert.equal(inPlaceState.im1Lazy, false, 'lazy-smart class must be removed while translated');

    // Toggle to Original view
    await page.click('#btnBrowserTranslatePage');
    await page.waitForFunction(() => {
      const btn = document.getElementById('btnBrowserTranslatePage');
      return btn && btn.classList.contains('is-original');
    }, { timeout: 5000 });
    await subFrame.waitForFunction(() => {
      const im1 = document.getElementById('smImg1');
      return im1?.dataset?.mxTranslated === '0';
    }, { timeout: 5000 });
    const origViewState = await subFrame.evaluate(() => {
      const im1 = document.getElementById('smImg1');
      return {
        chapText: document.getElementById('chapTitle')?.textContent?.trim() || '',
        im1Src: im1?.getAttribute('src') || '',
        im1Tx: im1?.dataset?.mxTranslated || ''
      };
    });
    assert.equal(origViewState.chapText, 'Capítulo 49');
    assert.equal(origViewState.im1Tx, '0');
    assert.equal(origViewState.im1Src.startsWith('blob:'), false);

    // Toggle back to Thai view
    await page.click('#btnBrowserTranslatePage');
    await page.waitForFunction(() => {
      const btn = document.getElementById('btnBrowserTranslatePage');
      return btn && btn.classList.contains('is-translated');
    }, { timeout: 5000 });
    await subFrame.waitForFunction(() => {
      const im1 = document.getElementById('smImg1');
      return im1?.dataset?.mxTranslated === '1';
    }, { timeout: 5000 });
    const overlayState2 = await page.evaluate(() => ({
      browserOpen: Boolean(document.getElementById('browserOverlay')?.classList.contains('open')),
      readerOpen: Boolean(document.getElementById('readerOverlay')?.classList.contains('open'))
    }));
    const backToThaiState = await subFrame.evaluate(() => {
      const im1 = document.getElementById('smImg1');
      return {
        chapText: document.getElementById('chapTitle')?.textContent || '',
        im1Src: im1?.getAttribute('src') || '',
        im1Tx: im1?.dataset?.mxTranslated || ''
      };
    });
    assert.ok(backToThaiState.chapText.includes('ตอนที่ 49'));
    assert.equal(backToThaiState.im1Tx, '1');
    assert.equal(backToThaiState.im1Src.startsWith('blob:'), true);
    assert.equal(overlayState2.browserOpen, true);
    assert.equal(overlayState2.readerOpen, false);

    console.log('TEST D PASSED: Full-page in-place DOM text & image translation + Original <-> Thai toggle verified.');
    await page.click('#btnBrowserClose');
    await page.locator('#heroMeta', { hasText: 'Capítulo 49' }).waitFor({ timeout: 5000 });
    const archived = await page.evaluate(async () => {
      const db = await import('/js/db.js');
      const { chapter } = await db.findSavedChapter('https://submanhwa-mock.example/serie/demo/49');
      const pages = await db.getPagesByChapter(chapter.id);
      return [chapter.translatedCount, ...pages.map(p => p.bubbles[0].thai)];
    });
    assert.deepEqual(archived, [2, 'ทดสอบแปลต่อเนื่อง', 'ทดสอบแปลต่อเนื่อง']);

    // E: Home, browser image detection and URL fallback must share the archive.
    const root = 'https://multi.example/chapter/';
    const waitTranslated = async () => {
      await page.waitForSelector('#readerOverlay.open');
      await page.waitForFunction(() => document.querySelector('#readerProgressSummary').textContent.includes('2/2 หน้า (100%)'), null, { timeout: 8000 });
    };
    await page.fill('#homeUrlInput', root + '1');
    await page.click('#btnFetchUrl');
    await waitTranslated();
    await page.click('#btnReaderClose');
    await page.click('[data-tab="library"]');
    await page.fill('#librarySearchInput', 'Gallery Image');
    await page.click('[data-lib-filter="untranslated"]');
    await page.click('[data-tab="home"]');
    for (const n of [2, 3]) {
      await page.click('[data-tab="browser"]');
      if (n === 3) await page.evaluate(() => {
        window.previousChapterFrame = document.querySelector('#browserWebView iframe[data-target-url$="chapter/2"]').contentWindow;
      });
      await page.fill('#browserStartSearchInput', root + n);
      await page.press('#browserStartSearchInput', 'Enter');
      if (n === 2) {
        await page.waitForSelector('#browserChapterBanner');
        await page.evaluate(() => { window.ocrActions = ['ok', 'blank', 'blank']; });
      }
      else {
        await page.frameLocator('#browserWebView iframe:visible').getByText('Waiting for images').waitFor({ timeout: 5000 });
        // Simulate late chapter 2 metadata arriving after navigation to chapter 3.
        await page.evaluate(({ origin, url }) => {
          window.dispatchEvent(new MessageEvent('message', {
            origin, source: window.previousChapterFrame,
            data: { type: 'mangax:pageinfo', url, images: ['https://multi.example/img/m1.png'] }
          }));
          delete window.previousChapterFrame;
        }, { origin: WORKER_ORIGIN, url: root + '2' });
        assert.equal(await page.inputValue('#browserAddressInput'), root + '3');
        assert.equal(await page.isVisible('#browserChapterBanner'), false);
      }
      await page.click('#btnBrowserTranslatePage');
      if (n === 2) {
        await page.waitForSelector('#btnBrowserTranslatePage.is-translated');
        await page.locator('#browserChapterBannerText', {hasText:'เหลือหน้า 2'}).waitFor({timeout:5000});
        assert.equal(await page.isVisible('#btnBrowserOpenReaderBanner'), true);
        const partial = await page.evaluate(async url => {
          const db = await import('/js/db.js');
          const {chapter} = await db.findSavedChapter(url);
          const pages = await db.getPagesByChapter(chapter.id);
          return [chapter.translatedCount, pages[0].translated, pages[1].translated, pages[1].reviewEmpty, window.ocrActions.length];
        }, root + n);
        assert.deepEqual(partial, [1, true, false, true, 0]);
        await page.click('#btnBrowserClose');
      } else {
        await waitTranslated();
        assert.equal(await page.innerText('#readerTitle'), 'Moonrise');
        await page.click('#btnReaderClose');
      }
      await page.locator('#heroMeta').filter({ hasText: 'Chapter ' + n }).waitFor({ timeout: 5000 });
      assert.equal(await page.locator('#recentCoverRail .cover-title', { hasText: 'Moonrise' }).count(), 1);
      await page.click('[data-tab="library"]');
      await page.locator('.archive-chapter-card', { hasText: 'Moonrise - Chapter ' + n }).waitFor({ timeout: 5000 });
      await page.click('[data-tab="home"]');
    }
    await page.fill('#homeUrlInput', root + '2');
    await page.click('#btnFetchUrl');
    await waitTranslated();
    await page.click('#readerProgressStrip');
    await page.click('#btnStatusOpenLibrary');
    const cards = page.locator('.archive-chapter-card', { hasText: 'Moonrise' });
    await cards.first().waitFor();
    assert.equal(await cards.count(), 3);
    await page.reload();
    await page.waitForSelector('#heroContinueSection');
    await page.click('#offlineLibraryCard');
    await cards.first().waitFor();
    assert.deepEqual((await cards.locator('.archive-title').allTextContents()).sort(),
      [1, 2, 3].map(n => 'Moonrise - Chapter ' + n));
    assert.equal(await cards.locator('.archive-meta', { hasText: 'แปลแล้ว 2/2' }).count(), 3);
    console.log('TEST E PASSED: Browser and home translations share one series and persist in the library.');

    // Jump from the browser into reader mode, then choose a non-adjacent episode.
    await page.click('[data-tab="browser"]');
    await page.fill('#browserStartSearchInput',ASURA+'146');
    await page.press('#browserStartSearchInput','Enter');
    await atChapter('146');
    await page.click('#btnBrowserOpenReaderBanner',{timeout:6000});
    await waitTranslated();
    await page.click('#readerMore summary');
    await page.selectOption('#readerChapterPicker select',ASURA+'123');
    await page.waitForFunction(()=>document.getElementById('readerMoreTitle').textContent.includes('Chapter 123'),null,{timeout:10000});
    const footer = page.locator('.next-chapter-card .chapter-picker');
    await footer.locator('span',{hasText:'ตอน 123'}).waitFor({timeout:8000});
    await footer.locator('input').fill('24');
    await footer.locator('button').click();
    await footer.locator('span',{hasText:'ตอน 24'}).waitFor({timeout:10000});
    assert.equal(await page.locator('#readerChapterPicker span').textContent(),'ตอน 24');
    console.log('PASS search to chapter, native picker, history, chapter shortcuts and reader jump');
    assert.equal(errors.length, 0, `Unexpected runtime console/page errors:\n${errors.join('\n')}`);
    console.log('ALL E2E BROWSER & STREAM TESTS PASSED WITH ZERO ERRORS!');
  } catch (err) {
    try {
      if (page) {
        const diag = await page.evaluate(() => ({
          browserOpen: document.getElementById('browserOverlay')?.classList.contains('open'),
          startHidden: document.getElementById('browserStartView')?.hidden,
          searchHidden: document.getElementById('browserSearchView')?.hidden,
          bannerText: document.getElementById('browserChapterBannerText')?.textContent,
          bannerHidden: document.getElementById('browserChapterBanner')?.hidden,
          pickDisabled: document.getElementById('btnBrowserPickImage')?.disabled,
          readerOpen: document.getElementById('readerOverlay')?.classList.contains('open'),
          readerSubtitle: document.getElementById('readerSubtitle')?.textContent,
          streamCounter: document.getElementById('streamCounterText')?.textContent,
          streamNextDisabled: document.getElementById('btnStreamNext')?.disabled,
          cardCount: document.querySelectorAll('#readerPages > *').length,
          cardClasses: Array.from(document.querySelectorAll('#readerPages > *')).slice(0, 5).map((e) => e.className),
          toastText: document.getElementById('toastContainer')?.innerText || document.querySelector('.toast')?.innerText
        }));
        console.error('LIVE DOM SNAPSHOT:', JSON.stringify(diag, null, 2));
      }
      console.error('COLLECTED ERRORS:', errors);
    } catch (e2) {
      console.error('DIAG FAIL:', e2);
    }
    throw err;
  } finally {
    globalThis.fetch = prevGlobalFetch;
    if (browser) await browser.close();
    proxyServer.close();
    server.close();
  }
}

run().catch((err) => {
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
