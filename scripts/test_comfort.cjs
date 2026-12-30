// Reader 10. Test browser APIs, network services and artwork with local fixtures only.
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const apple = process.env.TEST_BROWSER === 'webkit';
(async () => {
  const browser = await (apple
    ? webkit.launch()
    : chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] }));
  const p = await browser.newPage({
    serviceWorkers: 'block',
    isMobile: true,
    hasTouch: true,
    viewport: { width: 375, height: 812 }
  });
  try {
    const errors = [];
    p.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    p.on('dialog', (d) => d.accept('อากิ'));
    p.setDefaultTimeout(30000);
    await p.route('https://**', (r) => r.abort());
    await p.addInitScript(() => {
      window.testAudio = [];
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          cancel() {},
          getVoices() {
            return [
              { voiceURI: 'voice1', name: 'A', lang: 'th-TH' },
              { voiceURI: 'voice2', name: 'B', lang: 'th-TH' }
            ];
          },
          speak(u) {
            testAudio.push([u.text, u.voice?.voiceURI]);
            setTimeout(() => u.onend?.(), 20);
          }
        }
      });
      Object.defineProperty(window, 'SpeechSynthesisUtterance', {
        configurable: true,
        value: class {
          constructor(text) {
            this.text = text;
          }
        }
      });
      const real = window.fetch.bind(window);
      window.fetch = (url, init) => {
        if (String(url).startsWith('https://translate.googleapis.com/'))
          return Promise.resolve(
            Response.json([
              [
                ['สวัสดี', 'こんにちは'],
                [null, null, null, 'Konnichiwa']
              ]
            ])
          );
        if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
          const request = JSON.parse(init.body);
          (window.calls ??= []).push(request.contents[0].parts.find((x) => x.text).text);
          const text = JSON.stringify(
            calls.length === 1
              ? { lines: [{ source: 'Hello', speaker: 'Ryo', mood: 'ดีใจ' }] }
              : {
                  bubbles: [{ xmin: 100, xmax: 300, ymin: 100, ymax: 280, original: 'Hello', thai: 'สวัสดี' }]
                }
          );
          return Promise.resolve(Response.json({ candidates: [{ content: { parts: [{ text }] } }] }));
        }
        return real(url, init);
      };
    });
    await p.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');
    const checks = await p.evaluate(async () => {
      const db = await import('./js/db.js');
      const { fetchJsonWithTimeout } = await import('./js/translation-reliability.js');
      const controller = new AbortController(),
        normalFetch = window.fetch;
      window.fetch = (_, init) =>
        new Promise((_, reject) =>
          init.signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')))
        );
      const pending = fetchJsonWithTimeout('/test', { signal: controller.signal }, 500);
      controller.abort();
      await pending.then(
        () => {
          throw Error('request not cancelled');
        },
        (err) => {
          if (err.name !== 'AbortError') throw err;
        }
      );
      window.fetch = normalFetch;
      const { readingPace, aheadLimit, suggestGenre } = await import('./js/reading-flow.js');
      const { restoreInk, trimCanvas } = await import('./js/reading-art.js');

      const c = document.createElement('canvas');
      c.width = 360;
      c.height = 910;
      const x = c.getContext('2d');
      x.fillStyle = 'white';
      x.fillRect(0, 0, 360, 910);
      x.fillStyle = 'black';
      x.fillRect(32, 46, 296, 810);
      x.fillStyle = 'white';
      x.fillRect(36, 50, 288, 802);
      x.fillStyle = 'black';
      x.fillRect(70, 100, 10, 30);
      if (
        !restoreInk(x, 28, 80, 90, 90) ||
        x.getImageData(75, 110, 1, 1).data[0] !== 255 ||
        x.getImageData(32, 110, 1, 1).data[0] !== 0
      )
        throw Error('ink mask');
      const card = document.createElement('div');
      card.className = 'reader-page-card';
      card.append(c);
      trimCanvas(c, true);
      if (parseFloat(c.style.width) <= 100) throw Error('trim');
      trimCanvas(c, false);
      if (c.style.width) throw Error('reset trim');
      const image = await new Promise((resolve) => c.toBlob(resolve));
      if (window.calls?.length) throw Error('unexpected paid service');
      await db.saveSeries({
        id: 'series',
        title: 'ทดลอง',
        lastReadAt: Date.now(),
        lastChapterId: 'c1',
        sourceLang: 'jp'
      });
      for (let n = 1; n <= 2; n++) {
        await db.saveChapter({
          id: 'c' + n,
          seriesId: 'series',
          title: 'ตอน ' + n,
          createdAt: n,
          pageCount: 2,
          translatedCount: 2
        });
        for (let i = 0; i < 2; i++) {
          const b = {
            id: 'b',
            speaker: i ? 'ยู' : 'เรน',
            xmin: 100,
            xmax: 560,
            ymin: 80,
            ymax: 260,
            original: 'こんにちは',
            thai: i ? 'ไปกันเถอะ' : 'สวัสดี'
          };
          await db.savePage({
            id: n + 'p' + i,
            chapterId: 'c' + n,
            index: i,
            width: 360,
            height: 910,
            translated: true,
            bubbles: [b],
            imageBlob: image,
            ocrVersion: 3
          });
        }
      }
      const speeds = [
        { override: 'wifi' },
        { override: 'wifi', fast: true },
        { connection: { type: 'cellular' } },
        { fast: true },
        { fast: true, low: true },
        { economy: true }
      ].map(aheadLimit);
      return [
        speeds,
        suggestGenre('Magic knight', 'natural'),
        readingPace({ translated: true }) > readingPace({ bubbles: [{ thai: 'ทดสอบ'.repeat(100) }] })
      ];
    });
    assert.deepEqual(checks, [[10, 20, 3, 5, 2, 1], 'fantasy', true]);
    await p.reload();
    await p.click('#btnHeroResume');
    await p.waitForSelector('#readerCanvas_0[data-painted="1"]');
    const menu = async () => {
      await p.click('#readerMore summary');
      await p.click('#openEase');
      await p.waitForSelector('#ease[open]');
    };
    await menu();
    if (process.env.EASE_SCREEN) await p.screenshot({ path: process.env.EASE_SCREEN });
    await p.selectOption('[data-pref=side]', 'left');
    await p.check('[data-pref=continuous]');
    await p.click('details:has([data-pref=bubbleTap]) summary');
    await p.check('[data-pref=bubbleTap]');
    await p.check('[data-pref=doubleTap]');
    await p.click('#easeClose');
    const canvas = p.locator('#readerCanvas_0');
    await canvas.dblclick({ position: { x: 190, y: 275 } });
    await p.waitForSelector('#pageZoom[open]');
    await p.click('#zoomClose');
    await canvas.tap({ position: { x: 106, y: 148 } });
    await p.waitForSelector('#studyThai');
    await p.click('#studyCompare');
    await p.waitForFunction(() => document.getElementById('studyCompared').textContent.includes('ตรงกับ'));
    assert.equal(await p.innerText('#studyThai'), 'สวัสดี');
    await p.click('#lookupWord');
    await p.waitForFunction(() => document.querySelector('#studyPronunciation').textContent === 'Konnichiwa');
    await p.click('#saveWord');
    await p.waitForFunction(() => document.getElementById('studyWords').textContent.includes('Konnichiwa'));
    await p.click('#confirmSpeaker');
    await p.waitForFunction(() => document.getElementById('studyMeta').textContent.includes('อากิ'));
    await p.click('[data-ease-tab=marks]');
    await p.fill('#easeNote', 'ฉากที่ชอบ');
    await p.click('#saveScene');
    await p.waitForFunction(() => document.getElementById('easeBookmarks').textContent.includes('ฉากที่ชอบ'));
    await p.click('[data-ease-tab=audio]');
    await p.click('#startDub');
    await p.waitForFunction(() => testAudio.length === 2);
    assert.deepEqual(await p.evaluate(() => testAudio), [
      ['สวัสดี', 'voice1'],
      ['ไปกันเถอะ', 'voice2']
    ]);
    await p.waitForFunction(() => document.getElementById('stopDub').hidden);
    await p.click('#easeMenu');
    await p.click('#easeNextChapter');
    await p.waitForFunction(() => document.querySelector('#readerMoreTitle').textContent.includes('ตอน 2'));
    await p.click('#easeMenu');
    await p.click('[data-ease-tab=marks]');
    await p.evaluate(() => {
      const title = document.getElementById('readerMoreTitle');
      const oldCard = document.getElementById('readerCanvas_1');
      const observer = new MutationObserver(() => {
        if (!title.textContent.includes('ตอน 1')) return;
        window.oldPageStillAttached = oldCard.isConnected;
        observer.disconnect();
      });
      observer.observe(title, { childList: true });
    });
    await p.click('#easeBookmarks article button');
    await p.waitForFunction(() => document.querySelector('#readerMoreTitle').textContent.includes('ตอน 1'));
    assert.equal(await p.evaluate(() => window.oldPageStillAttached), false, 'previous chapter still visible after bookmark jump');
    await p.waitForSelector('#readerCanvas_1[data-painted="1"]', { state: 'attached' });
    await p.evaluate(() => {
      const stage = document.getElementById('readerStage');
      stage.scrollTop = stage.scrollHeight;
      stage.dispatchEvent(new Event('scroll'));
    });
    await p.waitForFunction(() => document.querySelector('#readerMoreTitle').textContent.includes('ตอน 2'));
    const persisted = await p.evaluate(async () => {
      const db = await import('./js/db.js'),
        s = await db.getSeries('series');
      return [
        s.bookmarks[0].index,
        s.wordbook[0].reading,
        (await db.getPage('1p0')).bubbles[0].speakerConfirmed
      ];
    });
    assert.deepEqual(persisted, [0, 'Konnichiwa', true]);
    await p.click('#easeMenu');
    await p.evaluate(() => {
      const timer = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) => {
        if (ms === 300000) window.finishTimer = fn;
        return timer(fn, ms, ...args);
      };
    });
    await p.selectOption('#easeTimer', '5');
    await p.click('#easeStart');
    await p.waitForFunction(() => document.getElementById('readerStage').scrollTop > 4);
    await p.evaluate(() => window.finishTimer());
    await p.waitForFunction(
      () =>
        document.getElementById('easeTimer').value === '0' &&
        document.getElementById('readerAutoScrollPill').style.display === 'none'
    );
    assert.deepEqual(errors, []);
    console.log(
      'PASS request cancellation, zoom, bubble tap, comparison, timer, adaptive distances, dialogue pace, scene guide, ink and trim, wordbook, speaker, voices, bookmarks and continuous reading'
    );
  } catch (e) {
    console.error(
      await p
        .evaluate(() => ({
          chapter: document.querySelector('#readerMoreTitle')?.textContent,
          dialog: document.querySelector('#ease')?.open,
          msg: document.querySelector('#easeMessage')?.textContent,
          visible: document.querySelector('#readerSubtitle')?.textContent
        }))
        .catch(() => null)
    );
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
