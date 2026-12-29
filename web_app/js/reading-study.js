import { scopedSeries } from './chronology.js';
import { learnCorrections, storyMemory } from './reader-tools.js';
import { getVoicePairs } from './db.js';
import { assessLine, nearbyContext, sceneLine } from './scene-language.js';
import { isValidTranslatedBubble } from './translation-reliability.js';
import { getSeries, saveSeries, getChapter, savePage, getGlossary, getSettings, saveSettings } from './db.js';
import { readingOrder, roles } from './scene-language.js';
import { devicePair, deviceTranslation, ruleSuggestion, suggestionFor } from './local-review.js';
import { alternatives, dialogueLanguage } from './language-review.js';
import { inShelf, privateSpace } from './private-space.js';
import { fetchJsonWithTimeout } from './translation-reliability.js';
import { sceneTagLabel, dubProsody, captureSceneThumb, openQuoteCardModal } from './reading-fun.js';

const el = (id) => document.getElementById(id);
const label = (b) => b.speaker?.trim() || 'ผู้บรรยาย';
const ordered = (page) =>
  readingOrder(
    (page?.bubbles || []).filter((b) => !b.hidden && (b.original || b.thai)),
    el('readerModeSelect').value === 'manga_rtl'
  );
export function rememberPhrasing(oldLines, lines) {
  if (privateSpace || !getSettings().comfort?.sharedStyle) return;
  const examples = getSettings().phrasing || [];
  for (const b of lines) {
    const old = oldLines.find((item) => item.id === b.id);
    if (!old?.thai || !b.thai || old.thai === b.thai) continue;
    examples.unshift([old.thai.slice(0, 130), b.thai.slice(0, 130)]);
  }
  saveSettings({ phrasing: examples.slice(0, 8) });
}
export function phrasing(settings) {
  if (privateSpace || !settings.comfort?.sharedStyle || !settings.phrasing?.length) return '';
  return (
    'Preferred Thai phrasing, before and after. Style only, never copy facts or names: ' +
    JSON.stringify(settings.phrasing).slice(0, 700)
  );
}
export function installStudy({
  state,
  prefs,
  openChapter,
  jumpToPage,
  openBubbleEditor,
  getVisiblePageIndex,
  notify,
  stopScroll,
  repaint,
  refresh
}) {
  const panel = el('ease'),
    msg = el('easeMessage'),
    synth = window.speechSynthesis;
  let index = 0,
    current = null,
    request = 0,
    voiceSession = 0;
  const report = (e) => {
    msg.textContent = e.message || String(e);
  };
  function action(id, fn) {
    el(id).onclick = async () => {
      msg.textContent = '';
      try {
        await fn();
      } catch (e) {
        report(e);
      }
    };
  }
  function button(host, text, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.onclick = async () => {
      try {
        await fn();
      } catch (e) {
        report(e);
      }
    };
    host.append(b);
  }
  async function update(fields) {
    const old = state.series;
    const stored = await getSeries(old.id);
    if (!inShelf(stored) || state.series?.id !== old.id) throw Error('กรุณาเปิดเรื่องนี้อีกครั้ง');
    const next = await saveSeries({ ...stored, ...fields });
    if (state.series?.id === next.id) Object.assign(state.series, fields);
    refresh?.();
  }
  function wordList() {
    const host = el('studyWords');
    host.replaceChildren();
    const words = state.series.wordbook || [];
    if (!words.length) host.textContent = 'ยังไม่มีคำศัพท์';
    for (const w of words) {
      const item = document.createElement('article');
      item.textContent = [w.word, w.reading, w.thai].filter(Boolean).join(' · ');
      button(item, 'ลบ', async () => {
        await update({ wordbook: words.filter((v) => v !== w) });
        wordList();
      });
      host.append(item);
    }
  }
  function chooseWord(word, thai = '') {
    request++;
    el('wordSource').value = word;
    el('wordThai').value = thai;
    const known = state.series.wordbook?.find((w) => w.word === word);
    el('studyPronunciation').textContent = known?.reading || '';
    if (known) el('wordThai').value = known.thai;
  }
  function line(pageIndex, bubble) {
    index = pageIndex;
    const list = ordered(state.pages[index]);
    current = bubble || list[0] || null;
    const b = current;
    msg.textContent = '';
    const source = el('studySource'),
      variants = el('studyVariants');
    source.replaceChildren();
    variants.replaceChildren();
    el('studyMeta').textContent =
      'หน้า ' +
      (index + 1) +
      (b
        ? ' · ' +
          (list.indexOf(b) + 1) +
          '/' +
          list.length +
          ' · ' +
          [b.speaker, roles[b.role], b.mood].filter(Boolean).join(' · ')
        : '');
    el('studyThai').textContent = b?.thai || 'ยังไม่มีคำแปลในกรอบนี้';
    el('studyEdit').disabled = !b;
    el('studyHide').disabled=!b;
    el('studyHide').textContent=b?.peekOnly ? 'แสดงคำแปลจุดนี้' : 'ซ่อนคำแปลจุดนี้';
    el('studyCast').disabled=!b?.speaker;
    el('studyCast').dataset.name=b?.speaker || '';
    el('studyCast').textContent=b?.speaker ? 'ดูประวัติ '+b.speaker : 'ยังไม่ระบุผู้พูด';
    el('repair').open=false;
    el('repair').hidden=!b;
    el('repairBefore').textContent='ก่อนแก้ · '+(b?.thai || '');
    el('repairSpeaker').value=b?.speaker || '';
    el('repairSource').value=b?.original || '';
    el('repairReason').selectedIndex=0;
    el('repairThai').value=b?.thai || '';
    el('repairAdvice').textContent='';
    el('repairDevice').hidden=true;
    if (b?.original) {
      const lang=dialogueLanguage(b.original,state.series.sourceLang);
      devicePair(lang).then(pair=>{
        if (current===b && pair) el('repairDevice').hidden=false;
      });
    }
    el('studyCompare').disabled = !b?.original;
    el('studyCompared').textContent = '';
    el('confirmSpeaker').disabled = !b;
    el('confirmSpeaker').textContent = b?.speakerConfirmed
      ? '✓ แก้ผู้พูดที่ยืนยันแล้ว'
      : 'ยืนยันหรือแก้ผู้พูด';
    const original = b?.original || '';
    chooseWord(original, b?.thai || '');
    const locale = { jp: 'ja', kr: 'ko', cn: 'zh' }[state.series.sourceLang] || 'und';
    const tokens = Intl.Segmenter
      ? new Intl.Segmenter(locale, { granularity: 'word' }).segment(original)
      : original.split(/(\s+)/).map((segment) => ({ segment, isWordLike: !!segment.trim() }));
    for (const token of tokens) {
      if (token.isWordLike) button(source, token.segment, () => chooseWord(token.segment));
      else source.append(token.segment);
    }
    if (b) {
      getGlossary(state.series.id)
        .then((terms) => {
          if (b !== current) return;
          const series=scopedSeries(state.series,state.chapter);
          const proposal=suggestionFor(b) || ruleSuggestion(b,series,terms);
          const notes=assessLine(b,series,terms).notes;
          if (proposal && !el('repair').open && el('repairThai').value===(b.thai || '')) {
            el('repairThai').value=proposal.thai;
          }
          el('repairAdvice').textContent=[
            ...notes, proposal && (proposal.provider==='rules' ? 'มีคำแนะนำจากกฎภาษา' : 'มีคำแนะนำจาก AI')
          ].filter(Boolean).join(' · ');
          const options = [
            ...new Set(
              [
                ...alternatives(b, terms),
                proposal?.thai
              ].filter(Boolean)
            )
          ];
          if (options.length) variants.textContent = 'คำแปลทางเลือก · ' + options.join(' / ');
          else variants.textContent = 'ยังไม่มีคำแปลทางเลือกที่บันทึกไว้';
        })
        .catch(report);
    }
    wordList();
  }
  function step(delta) {
    let i = index;
    const list = ordered(state.pages[i]);
    const next = list[list.indexOf(current) + delta];
    if (next) return line(i, next);
    while (state.pages[(i += delta)]) {
      const group = ordered(state.pages[i]);
      if (group.length) {
        jumpToPage(i);
        return line(i, delta > 0 ? group[0] : group.at(-1));
      }
    }
    msg.textContent = delta > 0 ? 'ถึงท้ายตอนแล้ว' : 'อยู่ต้นตอนแล้ว';
  }
  action('studyBack', () => step(-1));
  action('studyNext', () => step(1));
  action('studyEdit', () => {
    panel.close();
    openBubbleEditor(index, current.id);
  });
  function editable() {
    const page=state.pages[index];
    if(!page?.bubbles?.includes(current) || state.translatingSet.has(page.id) || page.translationDraft)
      throw Error('กรุณารอให้แปลหน้านี้เสร็จก่อน');
    return page;
  }
  async function saveLine(page,b,next) {
    if(editable()!==page || current!==b) throw Error('เลือกกล่องอีกครั้ง');
    const bubbles=page.bubbles.map(item=>item===b ? next : item);
    const saved=await savePage({...page,bubbles},state.chapter.title+' หน้า '+(index+1));
    if(state.pages[index]!==page) return;
    Object.assign(page,saved);
    repaint();
    if(current===b) line(index,next);
  }
  action('studyHide',async()=>{
    const page=editable();
    await saveLine(page,current,{...current,peekOnly:!current.peekOnly});
    panel.close();
  });
  function proposed() {
    return {...current,original:el('repairSource').value.trim(),thai:el('repairThai').value.trim(),
      speaker:el('repairSpeaker').value.trim(),repairReason:el('repairReason').value};
  }
  action('repairDevice',async()=>{
    const page=editable(), b=current, draft=proposed();
    if (!draft.original) throw Error('กรอกต้นฉบับก่อน');
    const lang=dialogueLanguage(draft.original,state.series.sourceLang);
    const [thai,terms]=await Promise.all([deviceTranslation(draft.original,lang),getGlossary(state.series.id)]);
    if (current!==b || state.pages[index]!==page || !panel.open) return;
    if (JSON.stringify(proposed())!==JSON.stringify(draft)) throw Error('มีการเปลี่ยนข้อความ กรุณาลองอีกครั้ง');
    el('repairThai').value=thai;
    msg.textContent=assessLine({...draft,thai},scopedSeries(state.series,state.chapter),terms).notes.join(' · ') || 'แปลบนเครื่องแล้ว ตรวจคำแปลก่อนบันทึก';
  });
  action('repairSuggest',async()=>{
    const page=editable(), b=current, draft=proposed(), settings=getSettings();
    if(!draft.original) throw Error('กรอกต้นฉบับก่อน');
    const series=scopedSeries(state.series,state.chapter);
    const list=ordered(page), pos=list.indexOf(b);
    const [glossary,voices,client]=await Promise.all([getGlossary(series.id),getVoicePairs(series.id,state.chapter),import('./translator-offline.js')]);
    if(current!==b || state.pages[index]!==page) return;
    const context=nearbyContext(list,pos,pos,[],voices);
    context.push(sceneLine(draft),'Revise Thai · '+draft.repairReason+' · '+draft.thai.slice(0,100));
    msg.textContent='กำลังขอคำแปลใหม่…';
    const thai=await client.translateSingleClient(draft.original,series.sourceLang,series.tone,glossary,settings.workerUrl,context,
      {force:true,memory:storyMemory(series,settings.learnEdits),style:series.style,speakerGender:series.speakerGender});
    if(current!==b || state.pages[index]!==page || !panel.open) return;
    if(JSON.stringify(proposed())!==JSON.stringify(draft)) throw Error('มีการเปลี่ยนข้อความ กรุณาลองอีกครั้ง');
    if(!isValidTranslatedBubble({...draft,thai})) throw Error('ยังไม่ได้คำแปลใหม่');
    el('repairThai').value=thai;
    msg.textContent=assessLine({...draft,thai},series,glossary).notes.join(' · ') || 'ตรวจคำแปลก่อนบันทึก';
  });
  action('repairSave',async()=>{
    const page=editable(), b=current, draft=proposed();
    if(!draft.original || !isValidTranslatedBubble(draft)) throw Error('ตรวจต้นฉบับและคำแปลไทยอีกครั้ง');
    const next={...draft,manual:true,previousThai:b.thai,aiSuggestion:null,ruleSuggestion:null,
      speakerConfirmed:draft.speaker!==b.speaker ? !!draft.speaker : b.speakerConfirmed};
    if(draft.repairReason==='ล้นกรอบ') delete next.fontSize;
    const chapter=state.chapter, series=state.series;
    const voices=await getVoicePairs(series.id,chapter);
    await saveLine(page,b,next);
    if(state.pages[index]!==page) return;
    if(getSettings().learnEdits) await update({corrections:learnCorrections(state.series,[b],[next],voices,series.tone,chapter)});
    msg.textContent='บันทึกคำแก้แล้ว';
  });
  action('confirmSpeaker', async () => {
    const page = state.pages[index];
    if (!current || state.translatingSet.has(page.id) || page.translationDraft)
      throw Error('กรุณารอให้แปลหน้านี้เสร็จก่อน');
    const name = prompt('ชื่อผู้พูดตามภาพ · เว้นว่างหากยังไม่แน่ใจ', current.speaker || '');
    if (name == null) return;
    const next = {
      ...current,
      speaker: name.trim().slice(0, 60),
      speakerConfirmed: !!name.trim(),
      manual: true
    };
    const bubbles = page.bubbles.map((b) => (b === current ? next : b));
    const saved = await savePage({ ...page, bubbles }, state.chapter.title + ' หน้า ' + (index + 1));
    if (state.pages[index] !== page) return;
    Object.assign(page, saved);
    line(index, next);
    msg.textContent = 'บันทึกผู้พูดแล้ว';
  });
  el('wordSource').oninput = () => {
    request++;
    el('wordThai').value = '';
    el('studyPronunciation').textContent = '';
  };
  async function dictionary(word) {
    return fetchJsonWithTimeout(
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=th&dt=t&dt=rm&dt=bd&q=' +
        encodeURIComponent(word.slice(0, 500)),
      { credentials: 'omit', referrerPolicy: 'no-referrer' }
    );
  }
  action('studyCompare', async () => {
    const b = current;
    if (!b?.original) return;
    const data = await dictionary(b.original);
    if (b !== current) return;
    const alt = data[0]
      ?.map((v) => v[0] || '')
      .join('')
      .trim();
    el('studyCompared').textContent = !alt
      ? 'ไม่พบคำแปล'
      : alt === b.thai
        ? 'ได้คำแปลตรงกับในภาพ'
        : 'คำแปลเทียบ · ' + alt;
  });
  action('lookupWord', async () => {
    const word = el('wordSource').value.trim();
    if (!word) throw Error('เลือกคำก่อนค้น');
    const token = ++request;
    const data = await dictionary(word);
    if (token !== request) return;
    const thai = data[0]?.map((v) => v[0] || '').join('');
    if (!thai) throw Error('ไม่พบคำแปล');
    el('wordThai').value = thai;
    el('studyPronunciation').textContent = data[0]
      .map((v) => v[3] || '')
      .join('')
      .trim();
    msg.textContent =
      data[1]
        ?.flatMap((v) => v[1] || [])
        .slice(0, 5)
        .join(' · ') || (el('studyPronunciation').textContent ? '' : 'บริการไม่ได้ส่งคำอ่านกลับมา');
  });
  action('saveWord', async () => {
    const word = el('wordSource').value.trim(),
      thai = el('wordThai').value.trim();
    if (!word || !thai) throw Error('กรอกคำศัพท์และคำแปล');
    await update({
      wordbook: [
        { word, thai, reading: el('studyPronunciation').textContent },
        ...(state.series.wordbook || []).filter((w) => w.word !== word)
      ]
    });
    wordList();
    msg.textContent = 'บันทึกคำศัพท์แล้ว';
  });
  let selectedTag = '';
  let filterTag = '';
  let quoteCandidates = [];

  function syncTagButtons() {
    el('sceneTagRow')?.querySelectorAll('[data-scene-tag]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.sceneTag === selectedTag));
    });
  }

  el('sceneTagRow')?.querySelectorAll('[data-scene-tag]').forEach((btn) => {
    btn.onclick = () => {
      selectedTag = selectedTag === btn.dataset.sceneTag ? '' : btn.dataset.sceneTag || '';
      syncTagButtons();
    };
  });

  function populateQuotePicker(pageIndex) {
    const sel = el('sceneQuoteSelect');
    if (!sel) return;
    sel.replaceChildren(new Option('เลือกอัตโนมัติ / ไม่เลือก', ''));
    quoteCandidates = ordered(state.pages[pageIndex]).filter((b) => b.thai?.trim());
    quoteCandidates.forEach((b, idx) => {
      const preview = `${b.speaker ? b.speaker + ': ' : ''}${b.thai.replace(/\s+/g, ' ').slice(0, 44)}`;
      sel.add(new Option(preview, String(idx)));
    });
  }

  function marks() {
    const list = state.series.bookmarks || [],
      host = el('easeBookmarks'),
      filterBar = el('sceneFilterBar');
    populateQuotePicker(getVisiblePageIndex());
    syncTagButtons();

    const usedTags = [...new Set(list.map((x) => x.tag).filter(Boolean))];
    if (filterTag && !usedTags.includes(filterTag)) filterTag = '';
    if (filterBar) {
      filterBar.replaceChildren();
      filterBar.hidden = usedTags.length === 0;
      if (usedTags.length) {
        const makeFilter = (id, text) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'scene-tag-btn';
          btn.textContent = text;
          btn.setAttribute('aria-pressed', String(filterTag === id));
          btn.onclick = () => {
            filterTag = id;
            marks();
          };
          filterBar.append(btn);
        };
        makeFilter('', 'ทั้งหมด');
        for (const tagId of usedTags) makeFilter(tagId, sceneTagLabel(tagId) || tagId);
      }
    }

    host.replaceChildren();
    const visible = filterTag ? list.filter((x) => x.tag === filterTag) : list;
    if (!visible.length) {
      host.textContent = list.length ? 'ไม่มีฉากที่ติดแท็กนี้' : 'ยังไม่ได้คั่นหน้า';
      return;
    }
    for (const entry of visible) {
      const item = document.createElement('article');
      item.className = 'scene-card';
      if (entry.thumbDataUrl) {
        const img = document.createElement('img');
        img.className = 'scene-thumb';
        img.src = entry.thumbDataUrl;
        img.alt = entry.quote || entry.note || entry.title || 'ฉากโปรด';
        item.append(img);
      }
      const tagText = sceneTagLabel(entry.tag);
      if (tagText) {
        const pill = document.createElement('span');
        pill.className = 'scene-tag-pill';
        pill.textContent = tagText;
        item.append(pill);
      }
      if (entry.quote) {
        const q = document.createElement('p');
        q.className = 'scene-quote-text';
        q.textContent = `“${entry.quote}”`;
        item.append(q);
      }
      if (entry.note) {
        const noteEl = document.createElement('p');
        noteEl.className = 'scene-note-text';
        noteEl.textContent = entry.note;
        item.append(noteEl);
      }
      const actions = document.createElement('div');
      actions.className = 'scene-card-actions';
      // Keep the jump-to-page button FIRST inside <article> for quick keyboard/test targeting.
      button(actions, entry.title + ' · หน้า ' + (entry.index + 1), async () => {
        const ch = await getChapter(entry.chapterId);
        if (ch?.seriesId !== state.series.id) throw Error('ไม่พบตอนนี้ ลองตรวจถังขยะ');
        panel.close();
        if (ch.id === state.chapter.id) jumpToPage(entry.index);
        else await openChapter(state.series, ch, { startPageIndex: entry.index });
      });
      button(actions, '🎨 การ์ดคำคม', () => {
        openQuoteCardModal(entry, state.series.title, notify);
      });
      button(actions, 'ลบ', async () => {
        await update({ bookmarks: list.filter((x) => x !== entry) });
        marks();
      });
      item.append(actions);
      host.append(item);
    }
  }
  action('saveScene', async () => {
    const idx = getVisiblePageIndex();
    const selVal = el('sceneQuoteSelect')?.value ?? '';
    const pickedBubble =
      selVal !== ''
        ? quoteCandidates[Number(selVal)] || null
        : ordered(state.pages[idx]).find((b) => b.thai?.trim()) || null;
    const thumbDataUrl = captureSceneThumb(el('readerCanvas_' + idx), pickedBubble);
    const mark = {
      id: 'bm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      title: state.chapter.title,
      chapterId: state.chapter.id,
      index: idx,
      note: el('easeNote').value.trim(),
      tag: selectedTag,
      quote: pickedBubble?.thai?.trim() || '',
      original: pickedBubble?.original?.trim() || '',
      speaker: pickedBubble?.speaker?.trim() || '',
      thumbDataUrl,
      createdAt: Date.now()
    };
    const nextList = [
      mark,
      ...(state.series.bookmarks || []).filter(
        (m) => m.chapterId !== mark.chapterId || m.index !== mark.index
      )
    ].slice(0, 40);
    // Keep thumbnails only for the newest 25 scenes to keep IndexedDB and .hanru backups compact.
    const trimmed = nextList.map((m, i) => (i >= 25 && m.thumbDataUrl ? { ...m, thumbDataUrl: '' } : m));
    await update({ bookmarks: trimmed });
    el('easeNote').value = '';
    selectedTag = '';
    if (el('sceneQuoteSelect')) el('sceneQuoteSelect').value = '';
    marks();
    msg.textContent = 'คั่นหน้าแล้ว';
  });
  const voices = () => synth?.getVoices().filter((v) => /^th(-|_|$)/i.test(v.lang)) || [];
  function voiceControls() {
    const area = el('dubVoices');
    area.replaceChildren();
    const available = voices();
    const names = new Set(['ผู้บรรยาย']);
    for (const page of state.pages) for (const b of page.bubbles || []) if (b.speaker) names.add(label(b));
    for (const name of names) {
      const row = document.createElement('label');
      row.textContent = name;
      const menu = document.createElement('select');
      menu.add(new Option('เลือกอัตโนมัติ', ''));
      for (const voice of available) menu.add(new Option(voice.name, voice.voiceURI));
      menu.value = state.series.voiceMap?.find((v) => v.name === name)?.uri || '';
      menu.onchange = () =>
        update({
          voiceMap: [
            { name, uri: menu.value },
            ...(state.series.voiceMap || []).filter((v) => v.name !== name)
          ]
        }).catch(report);
      row.append(menu);
      area.append(row);
    }
  }
  synth?.addEventListener?.('voiceschanged', () => {
    if (panel.open && !el('dubVoices').closest('section').hidden) voiceControls();
  });
  function clearDubVisuals() {
    document.querySelector('.dub-active')?.classList.remove('dub-active');
    document.querySelectorAll('.dub-bubble-ring').forEach((n) => n.remove());
    const banner = el('dubBanner');
    if (banner) banner.hidden = true;
    el('roleNext').hidden = true;
    el('roleNext').onclick = null;
  }
  function stopDub() {
    voiceSession++;
    if (!el('stopDub').hidden) synth?.cancel();
    el('stopDub').hidden = true;
    clearDubVisuals();
  }
  el('stopDub').onclick = stopDub;
  action('startDub', () => startDub());
  function startDub(role = '') {
    const canSpeak = synth && window.SpeechSynthesisUtterance;
    if (!role && !canSpeak) throw Error('อุปกรณ์นี้ไม่มีระบบอ่านออกเสียง');
    stopScroll();
    stopDub();
    synth?.cancel();
    panel.close();
    const session = voiceSession;
    let pos = getVisiblePageIndex(),
      queue = [],
      spoken = false;
    const speakers = new Map();
    el('stopDub').hidden = false;
    function speak() {
      if (session !== voiceSession) return;
      while (!queue.length && pos < state.pages.length) {
        queue = ordered(state.pages[pos]).filter((b) => b.thai?.trim());
        if (queue.length) jumpToPage(pos);
        pos++;
      }
      if (!queue.length) {
        stopDub();
        notify(spoken ? 'อ่านถึงท้ายตอนแล้ว' : 'ยังไม่มีบทพูดที่แปลแล้ว');
        return;
      }
      const b = queue.shift(),
        name = label(b),
        available = voices();
      if (!speakers.has(name)) speakers.set(name, speakers.size);
      const n = speakers.get(name);
      const prosody = dubProsody(b, prefs.dubRate, n, prefs);
      if (prosody.skip) {
        setTimeout(speak, 20);
        return;
      }
      spoken = true;
      const voice = state.series.voiceMap?.find((v) => v.name === name);
      clearDubVisuals();
      const banner = el('dubBanner');
      if (banner) {
        el('dubSpeaker').textContent = name;
        const moodBadge = el('dubMoodBadge');
        moodBadge.textContent = prosody.moodLabel;
        moodBadge.hidden = !prosody.moodLabel;
        el('dubLine').textContent = b.thai;
        banner.hidden = false;
      }
      const canvas = el('readerCanvas_' + (pos - 1));
      if (canvas) {
        const card = canvas.closest('article,.reader-page-card');
        card?.classList.add('dub-active');
        const rect = canvas.getBoundingClientRect();
        if (card && rect.width > 0 && rect.height > 0 && Number.isFinite(b.xmin) && Number.isFinite(b.xmax)) {
          const ring = document.createElement('div');
          ring.className = 'dub-bubble-ring';
          Object.assign(ring.style, {
            left: canvas.offsetLeft + (rect.width * b.xmin) / 1000 + 'px',
            top: canvas.offsetTop + (rect.height * b.ymin) / 1000 + 'px',
            width: Math.max(12, (rect.width * (b.xmax - b.xmin)) / 1000) + 'px',
            height: Math.max(12, (rect.height * (b.ymax - b.ymin)) / 1000) + 'px'
          });
          card.append(ring);
        }
        const stage = el('readerStage');
        if (rect.height > stage.clientHeight)
          stage.scrollTo({
            top:
              stage.scrollTop +
              rect.top -
              stage.getBoundingClientRect().top +
              ((b.ymin + b.ymax) * rect.height) / 2000 -
              stage.clientHeight / 2,
            behavior: 'smooth'
          });
      }
      const localVoices = role ? available.filter(v => v.localService === true) : available;
      if (role && (name === role || !canSpeak || !localVoices.length)) {
        const next = el('roleNext');
        next.textContent = name === role ? 'ตาคุณ · อ่านจบแล้วไปต่อ →' : 'ไม่มีเสียงไทยในเครื่อง · ถัดไป →';
        next.hidden = false;
        next.onclick = () => {
          next.hidden = true;
          next.onclick = null;
          speak();
        };
        return;
      }
      const u = new SpeechSynthesisUtterance(b.thai);
      u.lang = 'th-TH';
      u.rate = prosody.rate;
      u.pitch = prosody.pitch;
      u.volume = prosody.volume;
      const chosen = localVoices.find((v) => v.voiceURI === voice?.uri) || localVoices[n % localVoices.length];
      if (chosen) u.voice = chosen;
      u.onend = () => setTimeout(speak, prosody.pauseMs);
      u.onerror = () => {
        if (session === voiceSession) {
          stopDub();
          notify('ตรวจเสียงภาษาไทยบนอุปกรณ์');
        }
      };
      synth.speak(u);
    }
    speak();
  }
  return { line, marks, voiceControls, stopDub, startRole: startDub };
}
