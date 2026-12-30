import { privateSpace } from './private-space.js';

export function installScenery() {
  const controls = document.querySelector('.scenery');
  const scenes = [...controls.querySelectorAll('[data-scene]')];
  const key = privateSpace ? 'hanru.private.homeScene' : 'hanru.homeScene';
  let current = 0;
  function select(index) {
    current = (index + scenes.length) % scenes.length;
    const scene = scenes[current];
    document.getElementById('viewHome').dataset.scenery = scene.dataset.scene;
    controls.querySelector('.scene-name').textContent = scene.getAttribute('aria-label');
    scenes.forEach(button => button.setAttribute('aria-pressed', String(button === scene)));
  }

  const saved = localStorage.getItem(key);
  select(Math.max(0, scenes.findIndex(button => button.dataset.scene === (saved || (privateSpace ? 'moonlight' : 'sunset')))));
  controls.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.scene) select(scenes.indexOf(button));
    else select(current + (button === controls.firstElementChild ? -1 : 1));
    localStorage.setItem(key, scenes[current].dataset.scene);
  });
}

// Only search the already filtered shelf. Leave Enter in the input for web search.
export function installShelfSearch(openItem) {
  const input = document.getElementById('homeUrlInput');
  const matches = document.getElementById('shelfMatches');
  const card = input.closest('.translate-card');
  const close = () => {
    matches.hidden = true;
    matches.replaceChildren();
  };

  card.addEventListener('keydown', event => {
    if (matches.hidden || event.isComposing) return;
    const buttons = [...matches.querySelectorAll('button')];
    const index = buttons.indexOf(event.target);
    if (event.key === 'Escape') {
      input.focus();
      close();
    } else if (event.key === 'ArrowDown' && (event.target === input || index >= 0)) {
      event.preventDefault();
      buttons[(index + 1) % buttons.length].focus();
    } else if (event.key === 'ArrowUp' && index >= 0) {
      event.preventDefault();
      (buttons[index - 1] || input).focus();
    }
  });
  document.addEventListener('pointerdown', event => {
    if (!matches.hidden && !card.contains(event.target)) close();
  });
  card.addEventListener('focusout', event => {
    if (event.relatedTarget && !card.contains(event.relatedTarget)) close();
  });

  return function render(query, items = []) {
    close();
    if (!query) return;
    const search = query.normalize().toLowerCase();
    const title = document.createElement('strong');
    title.textContent = 'จากชั้นหนังสือของคุณ';
    matches.append(title);
    for (const item of items) {
      const {series, activeChapter} = item;
      if (!series.title?.normalize().toLowerCase().includes(search)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      const name = document.createElement('span');
      name.textContent = series.title;
      const chapter = document.createElement('small');
      chapter.textContent = activeChapter?.title || 'ดูรายละเอียด';
      button.append(name, chapter);
      button.onclick = () => {
        close();
        openItem(item);
      };
      matches.append(button);
      matches.hidden = false;
      if (matches.childElementCount === 5) break;
    }
  };
}
