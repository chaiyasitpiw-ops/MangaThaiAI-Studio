import { editJournal, markVisited, readStory, askStory, readerRank, isClue } from './story-journal.js';
import { createEffects } from './scene-effects.js';
import { getChapter, getSeries, getSettings } from './db.js';
import { inShelf } from './private-space.js';

const el = id => document.getElementById(id);
function node(tag, text = '', className = '') {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = className;
  return n;
}
function button(text, action, cls) {
  const b = node('button', text, cls);
  b.type = 'button';
  b.onclick = async () => {
    try { await action(); }
    catch (e) { el('worldStatus').textContent = e.message; }
  };
  return b;
}
const locationLabel = page => page.chapter.title + ' · หน้า ' + (page.index + 1);
const lineLabel = line => (line.speaker ? line.speaker + ' · ' : '') + line.text;
const peersOf = person => [...person.peers].sort((a,b) => b[1] - a[1]);

export function installUniverse(api, prefs, guided, study, save) {
  const {state, notify, jumpToPage, openChapter, stopScroll, getVisiblePageIndex, paintPageCanvas} = api;
  const dialog = el('universe'), body = el('worldBody'), status = el('worldStatus');
  const audio = { enabled: false };
  const effects = createEffects(prefs, notify, audio);
  let version = 0, here, story, lastVisit, selected, loading;
  function progress() {
    const page = state.pages[state.currentPageIndex];
    effects.apply(page);
    if (!page || document.hidden || lastVisit === page.id) return;
    lastVisit = page.id;
    markVisited(state.chapter, page).catch(() => {
      if (lastVisit === page.id) lastVisit = null;
      notify('บันทึกหน้าอ่านไม่สำเร็จ');
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (el('readerOverlay').classList.contains('open')) progress();
  });
  function clear() {
    version++;
    story = here = selected = loading = null;
    status.textContent = el('worldPosition').textContent = '';
    body.replaceChildren();
    dialog.removeAttribute('data-theme');
  }
  function close() {
    if (dialog.open) dialog.close();
    clear();
  }
  function reset() {
    close();
    effects.close();
    audio.enabled = false;
    lastVisit = null;
  }
  dialog.oncancel = clear;
  el('worldClose').onclick = close;
  async function go(page) {
    const current = version;
    if (page.chapter.id === state.chapter.id) {
      close();
      jumpToPage(page.index);
      return;
    }
    const series = await getSeries(state.series.id);
    const chapter = await getChapter(page.chapter.id);
    if (current !== version || !inShelf(series) || chapter?.seriesId !== series.id) return;
    close();
    await openChapter(series, chapter, {startPageIndex: page.index});
  }
  function source(line) {
    const b = button(lineLabel(line), () => go(line.page), 'world-line');
    b.append(node('small', locationLabel(line.page) + ' →'));
    return b;
  }
  function editHere() {
    const i = here.index;
    close();
    return api.openBubbleEditor(i);
  }
  function relationships(links) {
    const details = node('details');
    details.append(node('summary','บันทึกความสัมพันธ์ ณ หน้านี้'));
    const peer = node('select'), kind = node('select');
    peer.setAttribute('aria-label','คู่สนทนา');
    kind.setAttribute('aria-label','ความสัมพันธ์');
    for (const [name] of links) peer.add(new Option(name,name));
    for (const text of ['เพื่อน','ครอบครัว','คู่รัก','พันธมิตร','คู่แข่ง','ศัตรู','ไม่แน่ใจ']) kind.add(new Option(text,text));
    details.append(peer,kind,button('บันทึก',()=>{
      const pair = [selected,peer.value];
      const entry = {kind:'relation',pair,text:kind.value,id:crypto.randomUUID(),pageId:here.id};
      return change(here,j => {
        j.notes = j.notes.filter(n=>n.kind!=='relation' || n.pageId!==here.id || !pair.every(name=>n.pair.includes(name)));
        if (j.notes.length >= 100) throw Error('บันทึกเต็ม 100 รายการในตอนนี้');
        j.notes.push(entry);
      },'cast');
    },'world-primary'));
    body.append(details);
    for (const n of story.notes.filter(n=>n.kind==='relation' && n.pair.includes(selected)).reverse()) {
      const row = node('div','','world-row');
      row.append(button(n.pair.find(v=>v!==selected)+' · '+n.text+' · '+locationLabel(n.page),()=>go(n.page)),
        button('ลบ',()=>change(n.page,j=>{j.notes=j.notes.filter(item=>item.id!==n.id);},'cast'),'world-delete'));
      body.append(row);
    }
  }
  function showCast(name) {
    const names = [...story.cast.keys()];
    if (!names.length) {
      body.append(node('p','ยังไม่พบชื่อในหน้าที่เปิดอ่าน เพิ่มผู้พูดและผู้ฟังในเมนูแก้บับเบิล'),button('แก้บับเบิลหน้านี้',editHere));
      return;
    }
    selected = story.cast.has(name) ? name : names[0];
    const person = story.cast.get(selected);
    const select = node('select');
    select.setAttribute('aria-label','เลือกตัวละคร');
    for (const n of names) select.add(new Option(n,n));
    select.value = selected;
    const choose = n => { selected = n; render('cast'); };
    select.onchange = () => choose(select.value);
    const links = peersOf(person);
    body.append(select, node('small','เส้นเชื่อมแสดงคู่สนทนา · ตัวเลขคือจำนวนบทพูด'));
    if (links.length) {
      const frame = node('div','','world-map');
      const map = node('div','','world-orbit');
      const center = node('strong', selected);
      map.append(center);
      const peers = links.slice(0,6);
      peers.forEach(([peer,count],i) => {
        const angle = peers.length === 1 ? 0 : 2 * Math.PI * i / peers.length - Math.PI / 2;
        const ray = node('i');
        ray.style.transform = 'rotate(' + angle + 'rad)';
        const b = button(peer + ' · ' + count, () => choose(peer));
        b.style.left = (50 + 34*Math.cos(angle)) + '%';
        b.style.top = (50 + 37*Math.sin(angle)) + '%';
        map.append(ray,b);
      });
      frame.append(map);
      const zoom = node('input');
      zoom.type = 'range'; zoom.min = 100; zoom.max = 210; zoom.value = 100;
      zoom.setAttribute('aria-label','ซูมแผนผัง');
      zoom.oninput = () => { map.style.width = zoom.value + '%'; };
      frame.onpointerdown = e => {
        if (e.pointerType !== 'mouse' || e.target.closest('button')) return;
        frame.setPointerCapture(e.pointerId);
        const x = e.clientX + frame.scrollLeft, y = e.clientY + frame.scrollTop;
        frame.onpointermove = ev => frame.scrollTo(x-ev.clientX,y-ev.clientY);
      };
      frame.onlostpointercapture = () => { frame.onpointermove = null; };
      body.append(frame, zoom);
      relationships(links);
      if (links.length > 6) for (const [peer,n] of links.slice(6)) body.append(button(peer+' · '+n,()=>choose(peer)));
    }
    const first = person.lines[0], last = person.lines.at(-1);
    body.append(node('h3',selected + ' · ' + person.lines.length + ' บทพูด'),
      button('พบครั้งแรก · '+locationLabel(first.page),()=>go(first.page)),
      button('ล่าสุด · '+locationLabel(last.page),()=>go(last.page)));
    for (const line of person.lines.slice(-5).reverse()) body.append(source(line));
  }
  function showAsk() {
    const form = node('form'), input = node('input'), output = node('div','','world-list');
    input.placeholder = 'เช่น เรนคุยกับใคร หรือ กุญแจ';
    input.type = 'search'; input.required = true; input.maxLength = 100;
    input.setAttribute('aria-label','ถาม Hanru');
    form.append(input, node('button','ค้นหา','world-primary'));
    form.onsubmit = e => {
      e.preventDefault();
      const {summary,hits} = askStory(story,input.value);
      output.replaceChildren(node('p',summary),...hits.map(source));
    };
    body.append(node('h3','ถาม Hanru'),node('small','ค้นชื่อ คู่สนทนา หรือคำในบทพูดบนเครื่อง เฉพาะหน้าที่เปิดถึงหน้านี้'),form);
    const examples = node('div','','world-row');
    for (const name of [...story.cast.keys()].slice(0,3)) {
      examples.append(button(name+' พูดกับใคร',()=>{input.value = name+' พูดกับใคร'; form.requestSubmit();}));
    }
    body.append(examples,output);
  }
  async function change(page, edit, target = 'notes') {
    const token = version;
    await editJournal(state.series.id, page.chapter.id, edit);
    if (token !== version) return;
    loading = story = null;
    await render(target);
  }
  function showNotes() {
    const input = node('input');
    input.placeholder = 'จดเบาะแสหรือทายว่าจะเกิดอะไรขึ้น';
    input.maxLength = 280;
    input.setAttribute('aria-label','ปมหรือคำทาย');
    const add = async (kind, text = input.value.trim(), origin = here) => {
      if (!text) return input.focus();
      const entry = {kind, text, id: crypto.randomUUID(), pageId: origin.id};
      await change(origin, journal => {
        if (journal.notes.length >= 100) throw Error('บันทึกเต็ม 100 รายการในตอนนี้');
        journal.notes.push(entry);
      });
    };
    const row = node('div','','world-row');
    row.append(button('＋ เก็บเบาะแส',()=>add('clue')),button('✦ ทายเรื่อง',()=>add('guess'),'world-primary'));
    body.append(input,row,node('small','เมื่อเปิดหน้าต่อไป กลับมาตรวจคำทายและบันทึกผลเองได้'));
    for (const entry of story.notes.filter(n => n.kind !== 'relation').reverse()) {
      const card = node('article');
      const guess = entry.kind === 'guess';
      card.append(node('small',guess?'คำทาย':'เบาะแส'),node('p',entry.text),
        button(locationLabel(entry.page)+' →',()=>go(entry.page)));
      const update = answer => change(entry.page, journal => {
        const note = journal.notes.find(n => n.id === entry.id);
        if (note) note.answer = { pageId:here.id, text:answer };
      });
      if (entry.answer) {
        const resolved = story.pages.find(p => p.id === entry.answer.pageId);
        card.append(button(entry.answer.text+' · '+locationLabel(resolved)+' →',()=>go(resolved),'world-primary'),
          button('ยกเลิกผล',()=>change(entry.page, journal=>{
            const note = journal.notes.find(n=>n.id===entry.id);
            if (note) delete note.answer;
          })));
      } else if (entry.page.id !== here.id) {
        if (guess) card.append(button('ทายถูก',()=>update('ทายถูก')),button('ทายผิด',()=>update('ทายผิด')));
        else card.append(button('เฉลยที่หน้านี้',()=>update('คลี่คลายแล้ว')));
      }
      card.append(button('ลบ',()=>change(entry.page, j=>{j.notes = j.notes.filter(n=>n.id !== entry.id);}),'world-delete'));
      body.append(card);
    }
    const clues = story.lines.filter(l => isClue(l.text) && !story.notes.some(n=>n.text === l.text)).slice(-5);
    if (clues.length) body.append(node('h3','บทพูดที่อาจเป็นเบาะแส'));
    for (const line of clues.reverse()) {
      body.append(source(line),button('＋ เก็บประโยคนี้',()=>add('clue',line.text.slice(0,280),line.page)));
    }
  }
  function showRank() {
    const {xp,level,title} = readerRank(story.pages.length);
    const meter = node('progress');
    meter.max = 100; meter.value = xp % 100;
    meter.setAttribute('aria-label','ความคืบหน้าสู่เลเวลถัดไป');
    body.append(node('small','HANRU  /  LV. '+level),node('h2',title),meter,
      node('p',xp+' XP · อีก '+(100-meter.value)+' XP ถึงเลเวลถัดไป'),
      node('small','หน้าที่เปิดในเรื่องนี้ถึงจุดอ่านปัจจุบัน รับหน้าละ 10 XP ครั้งเดียว'),
      node('h3','ธีมโลกของเรื่อง'));
    for (const [required,id,label] of [[1,'violet','ม่วงราตรี'],[2,'jade','หยก'],[3,'sun','อำพัน']]) {
      const b = button(label+' · Lv. '+required,()=>{prefs.worldTheme=id; save(); render('rank');});
      b.disabled = level < required;
      b.setAttribute('aria-pressed',String(dialog.dataset.theme === id));
      body.append(b);
    }
    body.append(node('h3','ความสำเร็จ'));
    for (const [ok,label] of [[story.cast.size>=2,'พบตัวละคร 2 คน'],[story.notes.some(n=>n.kind==='clue'),'เก็บเบาะแสแรก'],[story.notes.some(n=>n.answer?.text==='ทายถูก'),'ทายถูกครั้งแรก']])
      body.append(node('p',(ok?'✓ ':'○ ')+label));
  }
  async function compare() {
    const token = ++version;
    body.replaceChildren(node('small','กำลังเตรียมภาพ…'));
    const original = node('canvas'), thai = node('canvas');
    const page = state.pages[here.index];
    await paintPageCanvas(thai,page,false);
    if (version !== token) return;
    await paintPageCanvas(original,page,true);
    if (version !== token) return;
    if (thai.dataset.painted !== '1' || original.dataset.painted !== '1') {
      body.replaceChildren(node('p','ยังโหลดภาพหน้านี้ไม่ได้'));
      return;
    }
    const slider = node('input');
    slider.type = 'range'; slider.min = 0; slider.max = 100; slider.value = 50;
    slider.setAttribute('aria-label','สัดส่วนภาพต้นฉบับ');
    const frame = node('div','','world-compare');
    frame.append(thai, original);
    slider.oninput = () => frame.style.setProperty('--split',slider.value+'%');
    const drag = e => {
      const rect = frame.getBoundingClientRect();
      slider.value = 100 * (e.clientX - rect.left) / rect.width;
      slider.oninput();
    };
    frame.onpointerdown = e => { frame.setPointerCapture(e.pointerId); drag(e); };
    frame.onpointermove = e => { if (frame.hasPointerCapture(e.pointerId)) drag(e); };
    body.replaceChildren(node('small','ต้นฉบับ ← ลากเพื่อเทียบ → ภาษาไทย'),slider,frame);
  }
  function showPlay() {
    const actions = node('div','','world-row');
    actions.append(button('▶ เล่นตามบทพูด',()=>{const i = here.index; close(); return guided.open(i,null,true);},'world-primary'),
      button('◐ ลากเทียบภาพ',compare));
    body.append(actions, node('h3','บรรยากาศของฉาก'));
    for (const [key,text] of [['ambience','ปรับแสงขอบจอตามบทพูด'],['rainAudio','เสียงฝนเมื่อเจอฉากฝนตก'],['impact','สั่นเบา ๆ ในฉากต่อสู้']]) {
      const label = node('label'), box = node('input');
      box.type = 'checkbox'; box.checked = key === 'rainAudio' ? audio.enabled : !!prefs[key];
      box.disabled = key !== 'ambience' && !prefs.ambience;
      box.onchange = () => {
        if (key === 'rainAudio') {
          audio.enabled = box.checked;
          if (box.checked) effects.enableAudio();
        } else { prefs[key] = box.checked; save(); }
        effects.apply(state.pages[here.index]);
        showPlayTab();
      };
      label.append(box,document.createTextNode(text));
      body.append(label);
    }
    if (getSettings().economy || navigator.connection?.saveData) body.append(node('small','โหมดประหยัดกำลังพักเอฟเฟกต์'));
    body.append(node('h3','สวมบทพากย์'),node('small','เลือกตัวละคร ระบบจะหยุดรอให้คุณอ่านบทเองโดยไม่ใช้ไมค์'));
    const select = node('select');
    select.setAttribute('aria-label','เลือกบทพากย์');
    const speakers = new Set(story.lines.filter(l=>l.page.chapter.id===here.chapter.id && l.speaker).map(l=>l.speaker));
    for (const name of speakers) select.add(new Option(name,name));
    if (!speakers.size) body.append(node('small','กรอกชื่อผู้พูดในเมนูแก้บับเบิลก่อนสวมบท'),button('แก้บับเบิลหน้านี้',editHere));
    else body.append(select,button('เริ่มสวมบท',()=>{close(); study.startRole(select.value);},'world-primary'));
  }
  function showPlayTab() { body.replaceChildren(); showPlay(); }
  async function render(key) {
    const token = ++version;
    for (const b of dialog.querySelectorAll('[data-world]')) b.setAttribute('aria-pressed',String(b.dataset.world === key));
    body.replaceChildren(node('small','กำลังรวบรวมหน้าที่เปิดอ่าน…'));
    status.textContent = '';
    try {
      const anchor = here;
      const read = local => readStory(state.series,state.chapter,state.pages,here.index,()=>here===anchor && dialog.open,local);
      // Keep playback and comparison fast even when a series has thousands of pages.
      const data = key === 'play' && !loading ? await read(true) : await (loading ||= read(false));
      if (version !== token || !data) return;
      story = data;
      const {level} = readerRank(story.pages.length);
      if (loading) dialog.dataset.theme = level >= 3 && prefs.worldTheme === 'sun' ? 'sun' :
        level >= 2 && prefs.worldTheme === 'jade' ? 'jade' : 'violet';
      body.replaceChildren();
      body.scrollTop = 0;
      if (key === 'play') showPlay();
      if (key === 'cast') showCast(selected);
      if (key === 'ask') showAsk();
      if (key === 'notes') showNotes();
      if (key === 'rank') showRank();
    } catch(e) {
      if (version === token) {
        loading = null;
        body.replaceChildren();
        status.textContent = e.message;
      }
    }
  }
  for (const b of dialog.querySelectorAll('[data-world]')) b.onclick = () => render(b.dataset.world);
  el('openWorld').onclick = el('easeWorld').onclick = () => openWorld();
  el('studyCast').onclick=()=>openWorld(el('studyCast').dataset.name);
  function openWorld(name) {
    const index = getVisiblePageIndex();
    if (!state.pages[index]) return notify('ยังไม่มีหน้าให้อ่าน');
    stopScroll();
    study.stopDub();
    el('readerMore').open = false;
    el('ease').close();
    here = { chapter:state.chapter,index,id:state.pages[index].id };
    el('worldPosition').textContent = locationLabel(here);
    dialog.dataset.theme = 'violet';
    dialog.showModal();
    if(name) selected=name;
    render(name ? 'cast' : 'play');
  };
  return { progress, reset, blocked:()=>dialog.open };
}
