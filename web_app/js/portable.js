import { exportLibrary, readLibraryBackup, restoreLibrary } from './library-backup.js';
import { privateSpace, changeShelf, registerReaderLock } from './private-space.js';

const marker = 'HanruLocked1\n';
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const encode = (text) => new TextEncoder().encode(text);
async function derive(password, salt) {
  const base = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}
export async function lock(file, password) {
  if (!password || password.length < 10) throw Error('รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร');
  const salt = random(16),
    iv = random(12);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await derive(password, salt),
    await file.arrayBuffer()
  );
  return new Blob([marker, salt, iv, cipher], { type: 'application/octet-stream' });
}
export async function unlock(file, password, required = false) {
  const n = marker.length;
  if ((await file.slice(0, n).text()) !== marker) {
    if (required) throw Error('ปลายทางต้องเป็นคลังเข้ารหัส Hanru');
    return file;
  }
  const header = new Uint8Array(await file.slice(n, n + 28).arrayBuffer());
  try {
    const key = await derive(password, header.slice(0, 16));
    return new Blob([
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: header.slice(16) },
        key,
        await file.slice(n + 28).arrayBuffer()
      )
    ]);
  } catch {
    throw Error('รหัสผ่านผิดหรือไฟล์เสียหาย');
  }
}
export async function syncLibrary(url, password) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || password.length < 10)
    throw Error('ใช้ HTTPS ส่วนตัวและรหัสผ่านอย่างน้อย 10 ตัวอักษร');
  const init = { cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' };
  const response = await fetch(endpoint, { ...init, signal: AbortSignal.timeout(60000) });
  const headers = { 'Content-Type': 'application/octet-stream' };
  let counts = { added: 0, repaired: 0, edited: 0 };
  if (response.status === 404) headers['If-None-Match'] = '*';
  else {
    if (!response.ok) throw Error('อ่านคลังปลายทางไม่ได้');
    const tag = response.headers.get('etag');
    if (!tag || tag.startsWith('W/')) throw Error('เซิร์ฟเวอร์ต้องส่ง ETag แบบเข้มและเปิดให้ CORS อ่านได้');
    headers['If-Match'] = tag;
    const data = await readLibraryBackup(await unlock(await response.blob(), password, true));
    if (data.shelf !== privateSpace) throw Error('ใช้ไฟล์แยกสำหรับแต่ละชั้น');
    counts = await restoreLibrary(data, false, { sync: true, detail: true });
  }
  const body = await lock(await exportLibrary(), password);
  const saved = await fetch(endpoint, {
    ...init,
    method: 'PUT',
    headers,
    body,
    signal: AbortSignal.timeout(120000)
  });
  if (!saved.ok) throw Error('รับข้อมูลแล้ว แต่อัปโหลดไม่ได้หรือไฟล์เปลี่ยน กรุณาซิงก์ใหม่');
  return counts;
}
const pinKey = 'hanru.private.pin';
async function verifyPin(pin) {
  const stored = JSON.parse(localStorage.getItem(pinKey) || 'null');
  if (!stored) return;
  if (!pin) throw Error('กรอก PIN ปัจจุบันก่อน');
  const key = await derive(pin, new Uint8Array(stored.salt));
  try {
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(stored.iv) },
      key,
      new Uint8Array(stored.data)
    );
  } catch {
    throw Error('PIN ไม่ถูกต้อง');
  }
}
// Keep the translation queue in this document. Never persist an unlocked
// session or expose the chapter when returning from another app.
function installReaderLock() {
  const dialog = document.getElementById('privateReaderLock');
  const input = document.getElementById('readerUnlockPin');
  const error = document.getElementById('readerUnlockError');
  let generation = 0;
  registerReaderLock(() => {
    if (!dialog?.showModal) return false;
    generation++;
    document.documentElement.classList.add('reader-locked');
    window.speechSynthesis?.cancel();
    input.value = error.textContent = '';
    input.hidden = !localStorage.getItem(pinKey);
    if (!dialog.open) dialog.showModal();
    return true;
  });
  dialog.addEventListener('cancel', e => e.preventDefault());
  document.getElementById('exitLockedReader').onclick = () => changeShelf(false);
  document.getElementById('readerUnlockForm').onsubmit = async e => {
    e.preventDefault();
    const attempt = generation;
    try {
      await verifyPin(input.value);
      if (document.hidden || generation !== attempt) return;
      input.value = '';
      dialog.close();
      document.documentElement.classList.remove('reader-locked');
    } catch (err) {
      input.value = '';
      error.textContent = err.message;
    }
  };
}
let switchInput = '';
export function offerPrivateShelf(input = '') {
  const dialog = document.getElementById('shelfSwitch');
  if (privateSpace || dialog.open) return;
  switchInput = input;
  document.getElementById('shelfHint').textContent = input
    ? 'รายการนี้อาจเป็นเนื้อหา 18+ เปิดชั้นส่วนตัวเพื่อตรวจลิงก์หรือคำค้นก่อนเริ่ม'
    : 'คุณกำลังใช้ชั้นทั่วไป';
  const pin = document.getElementById('switchPin');
  pin.hidden = !localStorage.getItem(pinKey);
  pin.value = document.getElementById('switchError').textContent = '';
  dialog.showModal();
  if (!pin.hidden) pin.focus();
}

export function installPin(run) {
  const dialog = document.getElementById('shelfSwitch');
  const pin = document.getElementById('switchPin');
  document.getElementById('chooseShelf').onclick = () => offerPrivateShelf();
  document.getElementById('cancelSwitch').onclick = () => dialog.close();
  dialog.onclose = () => { pin.value = switchInput = ''; };
  document.getElementById('shelfSwitchForm').onsubmit = async e => {
    e.preventDefault();
    const submit = e.currentTarget.querySelector('[type=submit]');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await verifyPin(pin.value);
      if (dialog.open && !document.hidden) changeShelf(true,switchInput);
    } catch (err) {
      document.getElementById('switchError').textContent = err.message;
      pin.focus();
    } finally {
      pin.value = '';
      submit.disabled = false;
    }
  };
  if (privateSpace) installReaderLock();
  const field = document.getElementById('shelfPin');
  const next = document.getElementById('newPin');
  run('enterPrivate', async () => {
    await verifyPin(field.value);
    field.value = '';
    changeShelf(true);
  });
  run('changePin', async () => {
    await verifyPin(field.value);
    if (next.value) {
      if (!/^\d{6,12}$/.test(next.value)) throw Error('ใช้ตัวเลข 6 ถึง 12 หลัก');
      const salt = random(16),
        iv = random(12);
      const data = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        await derive(next.value, salt),
        encode('Hanru')
      );
      localStorage.setItem(
        pinKey,
        JSON.stringify({ salt: [...salt], iv: [...iv], data: [...new Uint8Array(data)] })
      );
    } else if (confirm('ยกเลิก PIN ชั้นส่วนตัวบนเครื่องนี้?')) localStorage.removeItem(pinKey);
    field.value = next.value = '';
    return localStorage.getItem(pinKey) ? 'ตั้ง PIN แล้ว' : 'ไม่ได้ใช้ PIN';
  });
}
