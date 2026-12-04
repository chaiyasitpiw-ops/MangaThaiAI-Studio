const key = 'mangathai.saved.links';
const query = document.getElementById('query');
const saved = document.getElementById('saved');
let links = [];
try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(list)) links = list.filter(item => typeof item === 'string' && /^https?:\/\//i.test(item));
} catch { /* Private browsing may disable storage. */ }

function render() {
    saved.replaceChildren();
    if (!links.length) return;
    const title = document.createElement('h2');
    title.textContent = 'ชั้นหนังสือของฉัน';
    const list = document.createElement('ul');
    for (const link of links) {
        const row = document.createElement('li');
        const open = document.createElement('button');
        open.textContent = link.replace(/^https?:\/\//, '');
        open.onclick = () => {
            if (query.disabled) return;
            query.value = link;
            document.getElementById('open').requestSubmit();
        };
        const remove = document.createElement('button');
        remove.textContent = 'ลบ';
        remove.onclick = () => { links = links.filter(item => item !== link); save(); };
        row.append(open, remove);
        list.append(row);
    }
    saved.append(title, list);
}
function save() {
    try { localStorage.setItem(key, JSON.stringify(links)); } catch {
        document.getElementById('status').textContent = 'เบราว์เซอร์เก็บลิงก์ได้เฉพาะระหว่างเปิดหน้านี้';
    }
    render();
}
document.getElementById('bookmark').onclick = () => {
    let url;
    try { url = new URL(query.value.trim()); } catch { /* Prompt below. */ }
    if (!url || !['https:', 'http:'].includes(url.protocol)) {
        document.getElementById('status').textContent = 'วางลิงก์เรื่องหรือตอนก่อนเก็บเข้าชั้นหนังสือ';
        query.focus();
        return;
    }
    links = [url.href, ...links.filter(item => item !== url.href)];
    save();
};
render();
