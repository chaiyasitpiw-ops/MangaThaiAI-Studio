export function clearOverlay(page) {
    if (!page.overlay) return;
    page.overlay.frame.replaceWith(page.image);
    page.overlay.toggle.remove();
    page.overlay = null;
}

export function showOverlay(page, paragraphs, translations, width, height) {
    const frame = document.createElement('div');
    frame.className = 'translated-frame';
    const layer = document.createElement('div');
    layer.className = 'translation-layer';
    // The complete, accessible translation is also printed directly below.
    layer.setAttribute('aria-hidden', 'true');
    for (const [i, paragraph] of paragraphs.entries()) {
        const b = paragraph.box;
        if (!b || !(b.right > b.left && b.bottom > b.top)) continue;
        const label = document.createElement('span');
        label.textContent = translations[i];
        label.style.left = b.left / width * 100 + '%';
        label.style.top = b.top / height * 100 + '%';
        label.style.width = (b.right - b.left) / width * 100 + '%';
        label.style.height = (b.bottom - b.top) / height * 100 + '%';
        label.style.fontSize = 'clamp(8px,' +
            ((b.bottom - b.top) / paragraph.lineCount / width * 75) + 'cqw,30px)';
        layer.append(label);
    }
    if (!layer.childElementCount) return;
    page.image.replaceWith(frame);
    frame.append(page.image, layer);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'overlay-toggle';
    toggle.textContent = 'แสดงคำแปลบนภาพ';
    toggle.setAttribute('aria-pressed', 'true');
    toggle.onclick = () => {
        layer.hidden = !layer.hidden;
        toggle.setAttribute('aria-pressed', String(!layer.hidden));
    };
    frame.before(toggle);
    page.overlay = { frame, toggle };
}
