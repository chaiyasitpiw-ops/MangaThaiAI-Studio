import base64, io, re, time
import numpy as np
import requests
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
import easyocr

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

LANGS = {
    'en': ['en'],
    'ja': ['ja', 'en'], 'jp': ['ja', 'en'],
    'ko': ['ko', 'en'], 'kr': ['ko', 'en'],
    'zh': ['ch_sim', 'en'], 'cn': ['ch_sim', 'en'],
    'auto': ['en'],
}
GTX = {
    'en': 'en',
    'ja': 'ja', 'jp': 'ja',
    'ko': 'ko', 'kr': 'ko',
    'zh': 'zh-CN', 'cn': 'zh-CN',
    'auto': 'auto',
}
readers = {}

def reader(lang):
    langs = tuple(LANGS.get(lang, ['en']))
    if langs not in readers:
        readers[langs] = easyocr.Reader(list(langs), gpu=False)
    return readers[langs]

def translate(text, lang):
    for _ in range(3):
        try:
            r = requests.get('https://translate.googleapis.com/translate_a/single',
                params={'client': 'gtx', 'sl': GTX.get(lang, 'auto'), 'tl': 'th', 'dt': 't', 'q': text}, timeout=20)
            return ''.join(p[0] for p in r.json()[0] if p[0])
        except Exception:
            time.sleep(0.8)
    return ''

def clean(t, lang):
    t = re.sub(r'\s+', ' ', t).strip()
    if lang in ('en', 'auto') and t.isupper() and len(t) > 3:
        t = t.capitalize()
    return t

def ok(t):
    if len(t.strip()) < 2: return False
    return sum(c.isalnum() for c in t) / len(t) > 0.55

def colors(arr, x0, y0, x1, y1):
    reg = arr[y0:y1, x0:x1]
    if reg.size == 0: return '#ffffff', '#111111'
    border = np.concatenate([reg[0], reg[-1], reg[:, 0], reg[:, -1]])
    bg = np.median(border, axis=0).astype(int)
    lum = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]
    return '#%02x%02x%02x' % tuple(bg), ('#111111' if lum > 128 else '#ffffff')

@app.get('/')
def health():
    return {'ok': True, 'service': 'mangathai-ocr'}

@app.post('/translate')
def do_translate(body: dict):
    lang = body.get('lang', 'en')
    if body.get('image'):
        raw = base64.b64decode(re.sub(r'^data:[^,]+,', '', body['image']))
    elif body.get('url'):
        raw = requests.get(body['url'], headers={'Referer': body.get('referer', ''), 'User-Agent': 'Mozilla/5.0'}, timeout=40).content
    else:
        return {'bubbles': [], 'error': 'no image'}
    img = Image.open(io.BytesIO(raw)).convert('RGB')
    W, H = img.size
    arr = np.array(img)
    results = reader(lang).readtext(arr, paragraph=True, x_ths=1.0, y_ths=0.6)
    bubbles = []
    for i, r in enumerate(results):
        box, text = r[0], r[1]
        text = clean(text, lang)
        if not ok(text): continue
        xs = [p[0] for p in box]; ys = [p[1] for p in box]
        pad = 6
        x0, x1 = max(0, int(min(xs)) - pad), min(W, int(max(xs)) + pad)
        y0, y1 = max(0, int(min(ys)) - pad), min(H, int(max(ys)) + pad)
        th = translate(text, lang)
        if not th or (th.strip() == text.strip() and len(text) < 6): continue
        bg, fg = colors(arr, x0, y0, x1, y1)
        bubbles.append({'id': f'hf_{int(time.time()*1000)%100000}_{i}',
            'xmin': round(x0 / W * 1000), 'xmax': round(x1 / W * 1000),
            'ymin': round(y0 / H * 1000), 'ymax': round(y1 / H * 1000),
            'original': text, 'thai': th, 'shape': 'rounded', 'bgColor': bg, 'textColor': fg})
    return {'bubbles': bubbles, 'width': W, 'height': H}
