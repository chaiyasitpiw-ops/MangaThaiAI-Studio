// Hanru v10.2.0: Guided Spotlight, Live Dubbing, Scene Wall & Quote Card,
// Previously On... Recap Card, Reading Insights/Heatmap, Anti-Dong Roulette & Private Shelf Isolation.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox']
  });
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
      console.error('PAGEERROR:', e.message);
    });
    p.setDefaultTimeout(30000);
    await p.route('https://**', (r) => r.abort());
    await p.addInitScript(() => {
      window.dubLog = [];
      window.dubSeenDuringSpeak = [];
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          cancel() {},
          getVoices() {
            return [
              { voiceURI: 'v1', name: 'Thai A', lang: 'th-TH' },
              { voiceURI: 'v2', name: 'Thai B', lang: 'th-TH' }
            ];
          },
          speak(u) {
            const banner = document.getElementById('dubBanner');
            const ring = document.querySelector('.dub-bubble-ring');
            window.dubSeenDuringSpeak.push({
              bannerVisible: Boolean(banner && !banner.hidden),
              speaker: document.getElementById('dubSpeaker')?.textContent || '',
              hasRing: Boolean(ring)
            });
            window.dubLog.push({
              text: u.text,
              rate: Number(u.rate.toFixed(2)),
              pitch: Number(u.pitch.toFixed(2)),
              volume: Number((u.volume ?? 1).toFixed(2)),
              voice: u.voice?.voiceURI
            });
            setTimeout(() => u.onend?.(), 30);
          }
        }
      });
      Object.defineProperty(window, 'SpeechSynthesisUtterance', {
        configurable: true,
        value: class {
          constructor(text) {
            this.text = text;
            this.rate = 1;
            this.pitch = 1;
            this.volume = 1;
          }
        }
      });
    });

    await p.goto(process.env.MANGA_TEST_URL || 'http://127.0.0.1:4189/');

    // 1. Unit checks inside browser ESM context
    const units = await p.evaluate(async () => {
      const fun = await import('./js/reading-fun.js');

      const thought = fun.dubProsody({ role: 'thought', thai: 'หรือว่า...' }, 1, 0, { dubMood: true });
      const shout = fun.dubProsody({ mood: 'ตะโกน', thai: 'หยุดนะ!!' }, 1, 0, { dubMood: true });
      const sfxSkip = fun.dubProsody({ role: 'sfx', thai: 'ตูม' }, 1, 0, { dubSkipSfx: true });
      const normal = fun.dubProsody({ thai: 'สวัสดี' }, 1, 0, { dubMood: true });

      const now = Date.now();
      const seriesWithRecap = {
        recaps: [{ id: 'ch0', title: 'ตอน 0', summary: 'พระเอกตื่นขึ้นในหอคอย', createdAt: 1 }],
        portraits: [{ name: 'เรน', jpeg: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }],
        speakerVoices: [{ name: 'เรน', personality: 'สุขุม พูดสั้น' }],
        autoNotes: 'คู่สนทนา: เรน→มิน'
      };
      const autoYes = fun.buildRecapData(seriesWithRecap, { id: 'ch1' }, now - 5 * 86400000, now);
      const autoNo = fun.buildRecapData(seriesWithRecap, { id: 'ch1' }, now - 1 * 86400000, now);

      const fmt = (d) =>
        [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
      const today = new Date(now);
      const daily = {};
      for (let i = 0; i < 4; i++) {
        const d = new Date(today);
        d.setDate(today.getDate() - i);
        daily[fmt(d)] = { c1: 11 };
      }
      const rows = [
        {
          series: { id: 's1', title: 'แอ็กชันเดือด', tone: 'shonen', readingStatus: 'later', rating: 5, bookmarks: [{}, {}, {}], wordbook: [{}, {}, {}, {}, {}] },
          chapters: [{ id: 'c1', title: 'ตอน 1', pageCount: 20, readAt: 0, createdAt: 1 }]
        },
        {
          series: { id: 's2', title: 'โรแมนซ์ซึ้ง', tone: 'shojo', readingStatus: 'reading', rating: 0, bookmarks: [], wordbook: [] },
          chapters: [{ id: 'c2', title: 'ตอน 1', pageCount: 40, readAt: now, lastPageIndex: 5, createdAt: 1 }]
        }
      ];
      const insights = fun.computeReadingInsights(daily, rows, today);
      const hypePicks = fun.pickRouletteCandidates(rows, 'hype');
      const allPicks = fun.pickRouletteCandidates(rows, 'all');
      const shortPicks = fun.pickRouletteCandidates(rows, 'short');
      const emptyMood = fun.pickRouletteCandidates([{ series: { id: 'only', title: 'A', tone: 'cooking' }, chapters: [{ id: 'x', title: '1', pageCount: 30 }] }], 'feels');

      return {
        thoughtRate: thought.rate,
        thoughtPause: thought.pauseMs,
        shoutPitch: shout.pitch,
        sfxSkip: sfxSkip.skip,
        normalPause: normal.pauseMs,
        autoYes: autoYes.shouldAutoShow,
        autoNo: autoNo.shouldAutoShow,
        charsLen: autoYes.characters.length,
        daysLen: insights.days.length,
        currentStreak: insights.currentStreak,
        bestStreak: insights.bestStreak,
        has3DayBadge: insights.badges.some((b) => b.includes('3 วัน')),
        hasBookmarkBadge: insights.badges.some((b) => b.includes('ฉากโปรด')),
        hasWordBadge: insights.badges.some((b) => b.includes('คำศัพท์')),
        hasReviewBadge: insights.badges.some((b) => b.includes('รีวิว')),
        hypeIds: hypePicks.map((x) => x.series.id),
        firstAllIsLater: allPicks[0]?.series.id === 's1',
        shortIds: shortPicks.map((x) => x.series.id),
        emptyMoodLen: emptyMood.length
      };
    });

    assert.ok(units.thoughtRate < 1, 'thought rate should slow down');
    assert.ok(units.thoughtPause >= 210, 'ellipsis should extend pause');
    assert.ok(units.shoutPitch > 1, 'shout pitch should increase');
    assert.equal(units.sfxSkip, true);
    assert.equal(units.normalPause, 80);
    assert.equal(units.autoYes, true);
    assert.equal(units.autoNo, false);
    assert.equal(units.charsLen, 1);
    assert.equal(units.daysLen, 84);
    assert.equal(units.currentStreak, 4);
    assert.equal(units.bestStreak, 4);
    assert.equal(units.has3DayBadge, true);
    assert.equal(units.hasBookmarkBadge, true);
    assert.equal(units.hasWordBadge, true);
    assert.equal(units.hasReviewBadge, true);
    assert.deepEqual(units.hypeIds, ['s1']);
    assert.equal(units.firstAllIsLater, true);
    assert.equal(units.shortIds[0], 's1');
    assert.equal(units.emptyMoodLen, 0);

    // Seed DB with a general-shelf series (away 5 days, recaps, portraits, 2 pages),
    // a second general "later" series for roulette, and a private-shelf series to verify isolation.
    const seedInfo = await p.evaluate(async () => {
      const db = await import('./js/db.js');
      const canvas = document.createElement('canvas');
      canvas.width = 400;
      canvas.height = 700;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#2b194a';
      ctx.fillRect(0, 0, 400, 700);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(40, 80, 320, 140);
      ctx.fillRect(60, 340, 280, 160);
      const imageBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      const portrait = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const now = Date.now();
      const fmt = (d) =>
        [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
      const daily = {};
      for (let i = 0; i < 4; i++) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        daily[fmt(d)] = { ch1: 1 };
      }
      localStorage.setItem('hanru.daily.main', JSON.stringify(daily));

      await db.saveSeries({
        id: 'hero',
        title: 'ตำนานนักดาบราตรี',
        tone: 'shonen',
        readingStatus: 'later',
        sourceLang: 'jp',
        lastReadAt: now - 5 * 86400000,
        lastChapterId: 'ch1',
        recaps: [{ id: 'ch0', title: 'ตอนที่ 0', summary: 'เรนได้รับดาบโบราณจากหอคอย', createdAt: 1 }],
        portraits: [{ name: 'เรน', jpeg: portrait }],
        speakerVoices: [{ name: 'เรน', voice: 'male', personality: 'พูดสั้น หนักแน่น' }],
        autoNotes: 'คู่สนทนา: เรน→มิน'
      });
      await db.saveChapter({
        id: 'ch1',
        seriesId: 'hero',
        title: 'ตอนที่ 1',
        createdAt: 2,
        pageCount: 2,
        translatedCount: 2
      });
      await db.savePage({
        id: 'hp0',
        chapterId: 'ch1',
        index: 0,
        width: 400,
        height: 700,
        translated: true,
        imageBlob,
        ocrVersion: 3,
        bubbles: [
          {
            id: 'b1',
            speaker: 'เรน',
            role: 'thought',
            xmin: 100,
            ymin: 110,
            xmax: 900,
            ymax: 310,
            original: 'まさか…',
            thai: 'หรือว่านี่คือกับดัก...'
          }
        ]
      });
      await db.savePage({
        id: 'hp1',
        chapterId: 'ch1',
        index: 1,
        width: 400,
        height: 700,
        translated: true,
        imageBlob,
        ocrVersion: 3,
        bubbles: [
          {
            id: 'b2',
            speaker: 'มิน',
            mood: 'ตะโกน',
            xmin: 150,
            ymin: 480,
            xmax: 850,
            ymax: 710,
            original: '逃げろ！',
            thai: 'หนีเร็ว!!'
          }
        ]
      });

      await db.saveSeries({
        id: 'secret',
        title: 'ชื่อเรื่องลับห้ามหลุด',
        tone: 'adult_18',
        readingStatus: 'later',
        privateShelf: true
      });
      await db.saveChapter({ id: 'sec1', seriesId: 'secret', title: 'ตอนลับ', createdAt: 1, pageCount: 1 });
      await db.savePage({ id: 'secp0', chapterId: 'sec1', index: 0, imageBlob, bubbles: [] });

      const d2 = new Date(now);
      d2.setDate(d2.getDate() - 2);
      return { twoDaysAgo: fmt(d2) };
    });

    await p.reload();

    // 2. Heatmap / Streak & Anti-Dong Roulette + Private Shelf Isolation
    await p.waitForSelector('#homeStreakPill:not([hidden])');
    assert.match(await p.innerText('#homeStreakPill'), /4 วันติด/);
    await p.waitForSelector('#rouletteSection:not([hidden])');
    await p.click('[data-roulette-mood="hype"]');
    await p.click('#btnSpinRoulette');
    await p.waitForSelector('#rouletteResult:not([hidden])');
    const rouletteTitle = await p.innerText('#rouletteTitle');
    assert.equal(rouletteTitle, 'ตำนานนักดาบราตรี');
    assert.ok(!(await p.locator('body').innerText()).includes('ชื่อเรื่องลับห้ามหลุด'));

    // Check library heatmap & click a day cell
    await p.click('[data-tab="library"]');
    await p.click('details:has(#readingHeatmap) > summary');
    await p.waitForFunction(() => document.querySelectorAll('#readingHeatmap .heat-cell').length === 84);
    assert.match(await p.innerText('#insightStreak'), /4 วัน/);
    assert.match(await p.innerText('#readingBadges'), /3 วัน/);
    await p.click(`.heat-cell[data-date="${seedInfo.twoDaysAgo}"]`);
    assert.equal(await p.inputValue('#readingDate'), seedInfo.twoDaysAgo);
    assert.match(await p.innerText('#readingLog'), /ตำนานนักดาบราตรี/);

    // Open reader via Roulette (re-spin after tab refresh clears stale pick)
    await p.click('[data-tab="home"]');
    await p.click('#btnSpinRoulette');
    await p.waitForSelector('#rouletteResult:not([hidden])');
    await p.click('#btnRouletteOpen');

    // 3. Previously On... Recap Card auto-show, dismiss once, no re-auto-pop, manual reopen
    await p.waitForSelector('#recapCard:not([hidden])');
    assert.match(await p.innerText('#recapKicker'), /5 วัน/);
    assert.match(await p.innerText('#recapChars'), /เรน/);
    assert.match(await p.innerText('#recapLines'), /เรนได้รับดาบโบราณ/);
    await p.click('#btnRecapStart');
    await p.waitForSelector('#recapCard', { state: 'hidden' });

    // Wait for reader canvas painted
    await p.waitForSelector('#readerCanvas_0[data-painted="1"]');

    // Manual reopen via menu
    await p.click('#readerMore summary');
    await p.click('#btnOpenRecap');
    await p.waitForSelector('#recapCard:not([hidden])');
    await p.click('#btnRecapClose');
    await p.waitForSelector('#recapCard', { state: 'hidden' });

    // Reopen chapter again -> must NOT auto-pop in same session
    await p.click('#btnReaderClose');
    await p.click('#btnHeroResume');
    await p.waitForSelector('#readerCanvas_0[data-painted="1"]');
    assert.equal(await p.locator('#recapCard').isHidden(), true);

    // 4. Guided Bubble Spotlight (cross page boundary + toggle original + close)
    await p.click('#readerMore summary');
    await p.click('#btnGuidedMode');
    await p.waitForSelector('#guidedSpotlight:not([hidden])');
    assert.match(await p.innerText('#guidedMeta'), /หน้า 1\/2/);
    assert.match(await p.innerText('#guidedText'), /หรือว่านี่คือกับดัก/);
    await p.click('#guidedOrigToggle');
    assert.match(await p.innerText('#guidedText'), /まさか/);
    await p.click('#guidedNext');
    await p.waitForFunction(() => document.getElementById('guidedMeta').textContent.includes('หน้า 2/2'));
    assert.match(await p.innerText('#guidedText'), /หนีเร็ว!!/);
    await p.click('#guidedPrev');
    await p.waitForFunction(() => document.getElementById('guidedMeta').textContent.includes('หน้า 1/2'));
    assert.match(await p.innerText('#guidedText'), /หรือว่านี่คือกับดัก/);
    await p.click('#guidedClose');
    await p.waitForSelector('#guidedSpotlight', { state: 'hidden' });

    // 5. Upgraded Live Dubbing (expressive prosody + bubble ring + speaker banner + cleanup)
    await p.click('#readerMore summary');
    await p.click('#openEase');
    await p.waitForSelector('#ease[open]');
    await p.click('[data-ease-tab="audio"]');
    await p.click('#startDub');
    await p.waitForFunction(() => window.dubLog.length === 2);
    const dubCheck = await p.evaluate(() => ({
      log: window.dubLog,
      seen: window.dubSeenDuringSpeak,
      bannerHidden: document.getElementById('dubBanner').hidden,
      ringCount: document.querySelectorAll('.dub-bubble-ring').length
    }));
    assert.ok(dubCheck.log[0].rate < 1, 'first bubble (thought) should speak slower');
    assert.ok(dubCheck.log[1].rate > 1 && dubCheck.log[1].pitch > 0.88 && dubCheck.log[1].pitch > dubCheck.log[0].pitch, 'second bubble (shout) should speak faster and higher than its base/thought pitch');
    assert.equal(dubCheck.seen[0].bannerVisible, true);
    assert.equal(dubCheck.seen[0].speaker, 'เรน');
    assert.equal(dubCheck.seen[0].hasRing, true);
    await p.waitForFunction(() => document.getElementById('stopDub').hidden);
    assert.equal(await p.evaluate(() => document.getElementById('dubBanner').hidden), true);
    assert.equal(await p.evaluate(() => document.querySelectorAll('.dub-bubble-ring').length), 0);

    // 6. Scene Wall & Quote Card (emotion tag, thumbDataUrl, filter, quote card modal, series modal wall)
    await p.click('#readerMore summary');
    await p.click('#openEase');
    await p.waitForSelector('#ease[open]');
    await p.click('[data-ease-tab="marks"]');
    await p.click('#sceneTagRow [data-scene-tag="fire"]');
    await p.fill('#easeNote', 'ฉากโคตรเดือด');
    await p.click('#saveScene');
    await p.waitForFunction(() => document.getElementById('easeBookmarks').textContent.includes('ฉากโคตรเดือด'));
    const savedMark = await p.evaluate(async () => {
      const db = await import('./js/db.js');
      return (await db.getSeries('hero')).bookmarks[0];
    });
    assert.equal(savedMark.tag, 'fire');
    assert.ok(savedMark.thumbDataUrl.startsWith('data:image/jpeg;base64,'));
    assert.ok(savedMark.quote.length > 0);
    await p.click('#sceneFilterBar button:has-text("🔥 เดือด")');
    assert.equal(await p.locator('#easeBookmarks article').count(), 1);

    // Open Quote Card Modal from reader Scene Wall
    await p.click('#easeBookmarks article button:has-text("การ์ดคำคม")');
    await p.waitForSelector('#quoteCardModal[open]');
    await p.selectOption('#quoteThemeSelect', 'crimson');
    await p.check('#quoteBilingualToggle');
    const pngLen = await p.evaluate(() => {
      const c = document.getElementById('quoteCardCanvas');
      return c.width === 960 && c.height === 1120 ? c.toDataURL('image/png').length : 0;
    });
    assert.ok(pngLen > 10000, 'Quote card canvas should render non-empty PNG');
    await p.click('#btnQuoteClose');
    await p.click('#easeClose');
    await p.click('#btnReaderClose');

    // Verify Scene Wall renders inside Series Detail Modal and can open Quote Card modal cleanly
    await p.click('[data-tab="library"]');
    await p.locator('[data-act="series"]').first().click();
    await p.waitForSelector('#seriesScenesDetails:not([hidden])');
    await p.click('#seriesScenesDetails > summary');
    assert.equal(await p.locator('#seriesScenesGrid article').count(), 1);
    await p.click('#seriesScenesGrid button:has-text("การ์ดคำคม")');
    await p.waitForSelector('#quoteCardModal[open]');
    await p.click('#btnQuoteClose');

    assert.deepEqual(errors, []);
    console.log('PASS v10.2.0 guided spotlight, live dubbing, scene wall, quote card, recap card, heatmap/streak, roulette & private shelf isolation');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
