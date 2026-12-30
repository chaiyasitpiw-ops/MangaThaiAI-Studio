// Exercise the real Worker renderer with local API responses and a simulated CDN.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://worker.example';
const catalog = 'https://mangadex.org/search';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const titles = ['ดวงดาว', 'สายฝน', 'ทางกลับบ้าน', 'แสงจันทร์', 'ริมคลอง', 'Otome Game Sekai wa Mob ni Kibishii Sekai desu'].map((title,i) => ({
  id: id(i), attributes: {title: {th:title},links:{al:String(100+i)},year:2024,status:'ongoing'},
  relationships: [{type:'cover_art',attributes:{fileName:'cover'+i+'.jpg'}}]
}));
const art = fs.readFileSync(path.join(__dirname,'../web_app/assets/demo_page_1.jpg'));
const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const image = () => new Response(art,{headers:{'Content-Type':'image/jpeg'}});
const requests = [];
let recovered = false;
let linksDown = false;

async function upstream(input) {
  const u = new URL(input);
  if (u.hostname === 'api.mangadex.org') {
    if (linksDown && u.searchParams.has('ids[]')) return new Response('',{status:400});
    if (u.pathname === '/manga') return Response.json({data:titles,total:titles.length});
    if (u.pathname.endsWith('/feed')) return Response.json({data:[],total:0});
    if (u.pathname.startsWith('/manga/')) return Response.json({data:titles[0]});
    if (u.pathname.startsWith('/chapter/')) return Response.json({data:{attributes:{chapter:'1'}}});
    if (u.pathname.startsWith('/at-home/')) return Response.json({
      baseUrl:'https://images.example',chapter:{hash:'abc',dataSaver:['one.jpg','two.jpg']}
    });
  }
  if (u.hostname === 'uploads.mangadex.org') {
    if (/cover0|cover1\.jpg\.512|cover4\.jpg$/.test(u.pathname)) return image();
    return new Response('',{status:404});
  }
  if (u.hostname === 'images.example') return image();
  if (u.hostname === 'comic.example') {
    const html = u.pathname === '/empty' && !recovered ? '<main id="root"></main>' :
      u.pathname === '/late' ? '<main id="late" hidden>โหลดสำเร็จ</main>' :
      u.pathname === '/image' ? '<img width="160" height="220" src="data:image/jpeg;base64,'+art.toString('base64')+'">' :
      '<main>อ่านได้แล้ว</main>';
    return new Response('<html><body>'+html+'</body></html>',{headers:{'Content-Type':'text/html'}});
  }
  throw Error('unexpected fixture URL '+u);
}

(async () => {
  const worker = (await import('../cloudflare_worker/worker.js')).default;
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
  const originalFetch = global.fetch;
  global.fetch = upstream;
  try {
    const p = await browser.newPage({viewport:{width:1280,height:820}});
    p.setDefaultTimeout(10000);
    const errors = [];
    p.on('pageerror',err=>errors.push(err.message));
    await p.context().route(/^https:/, async route => {
      const u = new URL(route.request().url());
      if (u.origin === origin) {
        if (u.searchParams.get('url') === 'https://comic.example/down') {
          return route.fulfill({status:502,contentType:'text/html',body:'error',headers:{'Access-Control-Allow-Origin':'*'}});
        }
        if (u.pathname === '/image') requests.push(u.searchParams.get('url'));
        const res = await worker.fetch(new Request(u),{});
        // Embed one available image so a speculative preload cannot race interception.
        const body = u.searchParams.get('url') === catalog
          ? (await res.text()).replace('https://uploads.mangadex.org/covers/'+id(3)+'/cover3.jpg.256.jpg',
            pixel)
          : Buffer.from(await res.arrayBuffer());
        return route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body});
      }
      if (u.hostname === 'graphql.anilist.co') {
        const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type'};
        if (route.request().method() === 'OPTIONS') return route.fulfill({status:204,headers});
        const {variables} = route.request().postDataJSON();
        if (linksDown) {
          const book = (key,year) => ({title:{romaji:variables[key]},startDate:{year},
            coverImage:{large:'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/105.jpg'}});
          const data = {q2:{media:[book('q2',2024),book('q2',2024)]},
            q4:{media:[book('q4',2023)]},q5:{media:[book('q5',2024)]}};
          assert.equal(variables.q5,'Sekai wa Mob ni Kibishii Sekai desu');
          data.q5.media[0].title.romaji = 'Otomege '+variables.q5;
          return route.fulfill({headers,json:{data}});
        }
        assert.deepEqual(variables.ids,[100,101,102,104,105]);
        const media = [999,105].map(id=>({id,coverImage:{large:'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/'+id+'.jpg'}}));
        return route.fulfill({headers,json:{data:{Page:{media}}}});
      }
      if (u.hostname === 'api.jikan.moe') {
        const title = u.searchParams.get('q');
        assert.notEqual(title,titles[2].attributes.title.th,'ambiguous matches must not be retried');
        const data = [{type:'Manga',published:{prop:{from:{year:2024}}},titles:[{title}],
          images:{jpg:{image_url:'https://cdn.myanimelist.net/images/manga/1/7.jpg'}}}];
        return route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{data}});
      }
      if (u.hostname === 'cdn.myanimelist.net') return route.fulfill({contentType:'image/jpeg',body:art});
      if (u.hostname === 's4.anilist.co' && u.pathname.endsWith('/105.jpg')) {
        return route.fulfill({contentType:'image/jpeg',body:art});
      }
      return route.abort();
    });
    await p.addInitScript(base => {
      if (window !== top) return;
      navigator.serviceWorker.register = async () => ({});
      localStorage.setItem('mangathai_x_settings_v2',JSON.stringify({workerUrl:base}));
    },origin);
    await p.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    await p.click('[data-tab=browser]');
    const frame = p.frameLocator('#browserWebView iframe:visible');
    const bar = p.locator('.browser-blocked-bar');
    const go = async (url, input = '#browserAddressInput') => {
      await p.fill(input,url);
      await p.press(input,'Enter');
    };
    await go(catalog,'#browserStartSearchInput');
    await frame.locator('.md-card').nth(3).waitFor();
    const loaded = async selector => {
      const img = frame.locator(selector).first();
      await img.waitFor();
      await img.evaluate(async el => {
        for (let i=0; i<100 && !el.naturalWidth; i++) {
          await new Promise(resolve=>setTimeout(resolve,50));
        }
      });
      assert.ok(await img.evaluate(el=>el.naturalWidth>0),selector);
    };
    await frame.locator('.md-card .hanru-cover-missing').waitFor();
    await loaded('.md-card:nth-child(1) img');
    await loaded('.md-card:nth-child(2) img');
    await loaded('.md-card:nth-child(4) img');
    await loaded('.md-card:nth-child(5) img');
    await loaded('.md-card:nth-child(6) img');
    assert.equal(requests.filter(url=>url.includes('api.mangadex.org/manga?')).length,1);
    assert.ok(requests.some(url=>url.endsWith('/cover4.jpg')));
    assert.equal(requests.filter(url=>url.includes('cover2')).length,3);
    assert.equal(await frame.locator('.md-card:nth-child(6) img').evaluate(el=>new URL(el.src).hostname),'s4.anilist.co');
    assert.ok(!requests.some(url=>url.includes('cover3')));
    assert.equal(await frame.locator('.md-card').count(),6);
    assert.equal(await bar.isVisible(),false);
    linksDown = true;
    for (const mode of ['reader','off','strict']) {
      await p.selectOption('#browserShield',mode);
      await frame.locator('.md-card .hanru-cover-missing').waitFor();
      await loaded('.md-card:nth-child(1) img');
      await loaded('.md-card:nth-child(6) img[src*="anilist.co"]');
      await loaded('.md-card:nth-child(5) img[src*="myanimelist.net"]');
      const sandbox = await p.locator('#browserWebView iframe:visible').getAttribute('sandbox');
      assert.ok(!sandbox.includes('allow-same-origin'));
    }
    linksDown = false;
    await frame.locator('.md-card').first().click();
    await frame.locator('.md-detail img[src*="/image?"]').waitFor();
    await loaded('.md-detail img');
    console.log('PASS direct, proxy, original, linked AniList cover, alternate size, missing cover, title link');
    await go('https://mangadex.org/chapter/'+id(42));
    await frame.locator('.reading-content img[src*="/image?"]').nth(1).waitFor();
    await loaded('.reading-content img');
    await p.waitForFunction(()=>document.querySelector('#browserChapterBannerText').textContent.includes('2'));
    assert.ok(requests.every(url=>!url.includes('/image?')));
    console.log('PASS chapter images and original page count');
    await p.setViewportSize({width:360,height:740});
    await go('https://comic.example/empty');
    await bar.waitFor();
    assert.equal(await bar.locator('a').getAttribute('href'),'https://comic.example/empty');
    recovered = true;
    await bar.locator('[data-act=retry-blocked]').click();
    await frame.getByText('อ่านได้แล้ว').waitFor();
    assert.equal(await bar.isVisible(),false);
    await go('https://comic.example/late');
    await frame.locator('#late').waitFor({state:'attached'});
    await bar.waitFor();
    await frame.locator('#late').evaluate(el=>el.hidden=false);
    await bar.waitFor({state:'hidden'});
    await go('https://comic.example/image');
    await loaded('img');
    await p.waitForTimeout(4200);
    assert.equal(await bar.isVisible(),false);
    await go('https://comic.example/down');
    await bar.waitFor();
    assert.equal(await bar.locator('a').getAttribute('href'),'https://comic.example/down');
    assert.deepEqual(errors,[]);
    console.log('PASS empty HTML, retry, late rendering, image-only page and HTTP 502');
  } finally {
    global.fetch = originalFetch;
    await browser.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
