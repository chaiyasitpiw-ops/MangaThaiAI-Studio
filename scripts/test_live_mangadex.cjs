// Release smoke test. Only open the public catalogue in a fresh, signed-out browser.
// Log counts and status codes, never titles, request URLs or response bodies.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

function routeName(url) {
  const u = new URL(url);
  if (u.pathname === '/browse') return 'catalog';
  if (u.hostname === 'api.jikan.moe') return 'other-edition';
  if (u.hostname === 'cdn.myanimelist.net') return 'mal';
  if (u.hostname === 'graphql.anilist.co') return 'linked-covers';
  if (/^s\d+\.anilist\.co$/.test(u.hostname)) return 'anilist';
  if (u.searchParams.get('url')?.startsWith('https://api.mangadex.org/manga?')) return 'links';
  if (u.hostname === 'uploads.mangadex.org' || u.pathname === '/image') {
    const file = u.searchParams.get('url') || u.pathname;
    const size = file.match(/\.(256|512)\.jpg$/i)?.[1] || 'original';
    return (u.pathname === '/image' ? 'worker-' : 'direct-') + size;
  }
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  const counts = {};
  function record(url,status) {
    const name = routeName(url);
    if (!name) return;
    const key = name + ' ' + status;
    counts[key] = (counts[key] || 0) + 1;
  }
  try {
    const p = await browser.newPage({ viewport:{width:1280,height:800} });
    p.setDefaultTimeout(20000);
    const reported = new Set();
    p.on('response',async res=>{
      record(res.url(),res.status());
      const name = routeName(res.url());
      if (res.status() !== 502 || !name || reported.has(name)) return;
      reported.add(name);
      const message = await res.text().catch(()=>'');
      const code = message.match(/^Upstream HTTP (\d{3})$/)?.[1];
      if (code) console.log(name,'upstream status',code);
    });
    p.on('requestfailed',req=>record(req.url(),req.failure()?.errorText || 'failed'));
    await p.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/',{waitUntil:'domcontentloaded'});
    await p.click('[data-tab=browser]');
    await p.fill('#browserStartSearchInput','https://mangadex.org/search');
    await p.press('#browserStartSearchInput','Enter');
    const cards = p.frameLocator('#browserWebView iframe:visible').locator('.md-card');
    await cards.nth(5).waitFor();
    const covers = await cards.evaluateAll(async cards => {
      const sample = cards.slice(0,12);
      const read = () => sample.map(card => {
        const img = card.querySelector('img');
        if (!img) return 'missing';
        return img.complete && img.naturalWidth >= 100 && img.naturalHeight >= 120
          && img.getBoundingClientRect().width > 0 ? img.currentSrc : '';
      });
      for (let i=0; i<140 && read().includes(''); i++) {
        await new Promise(resolve=>setTimeout(resolve,250));
      }
      return read();
    });
    console.log('First twelve by position:', covers.map(url=>url && url !== 'missing' ? routeName(url) : 'missing'));
    const loaded = covers.slice(0,6).filter(url=>url && url !== 'missing');
    console.log('MangaDex covers decoded: '+loaded.length+'/6',loaded.map(routeName));
    assert.equal(new Set(loaded).size,6,'Expected six distinct, visible cover images');
  } finally {
    console.log('MangaDex response counts',counts);
    await browser.close();
  }
})().catch(err=>{ console.error(err.message); process.exitCode=1; });
