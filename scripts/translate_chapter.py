"""GitHub Actions backend: OCR + Thai translation for a chapter. Outputs only bubble text/coords (no images stored)."""
import io, json, os, re, sys, time
import requests
from PIL import Image
import pytesseract

TESS = {'en': 'eng', 'ko': 'kor', 'ja': 'jpn', 'zh': 'chi_sim', 'ru': 'rus', 'auto': 'eng'}
job, lang = os.environ['JOB_ID'], os.environ.get('LANG_KEY', 'en')
lang = {'kr': 'ko', 'jp': 'ja', 'cn': 'zh'}.get(lang, lang)
referer = os.environ.get('REFERER', '')
if not re.fullmatch(r'[a-zA-Z0-9_-]{1,76}', job):
    raise ValueError('Invalid job ID')
urls = json.loads(os.environ['IMAGES'])
tess = TESS.get(lang, 'eng')
SL = {'en': 'en', 'ko': 'ko', 'ja': 'ja', 'zh': 'zh-CN', 'ru': 'ru', 'auto': 'auto'}.get(lang, 'en')

def good(t):
    t = t.strip()
    if len(t) < 2: return False
    letters = sum(ch.isalpha() for ch in t)
    return letters / max(1, len(t)) > 0.6

def fix(t):
    t = re.sub(r'\s+', ' ', t).strip()
    if t.isupper() and lang == 'en': t = t.capitalize()
    return t

def is_site_stamp(text):
    return bool(re.fullmatch(
        r'(?:(?:read(?: more)?(?: at| on)?|visit)\s+)?'
        r'(?:https?://)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*'
        r'\.(?:com|net|org|io|me|xyz|co|to)(?:/\S*)?',
        text.strip(), re.IGNORECASE))


def translate(t):
    def thai(value):
        return isinstance(value, str) and re.search(r'[ก-๙]', value)

    try:
        response = requests.get('https://translate.googleapis.com/translate_a/single',
            params={'client': 'gtx', 'sl': SL, 'tl': 'th', 'dt': 't', 'q': t}, timeout=15)
        response.raise_for_status()
        value = ''.join(p[0] for p in response.json()[0] if p[0])
        if thai(value):
            return value
    except (requests.RequestException, ValueError, TypeError, IndexError):
        pass
    try:
        response = requests.post('https://mangathai-x-worker.chaiyasit120354.workers.dev/translate',
            json={'items': [t], 'sl': SL, 'tl': 'th', 'tone': 'natural'}, timeout=25)
        response.raise_for_status()
        value = response.json()['translations'][0]
        if thai(value):
            return value
    except (requests.RequestException, ValueError, TypeError, KeyError, IndexError):
        pass
    return ''


def ocr_image(img):
    W, H = img.size
    out, step = [], 1600
    y = 0
    while y < H:
        h = min(step, H - y)
        crop = img.crop((0, y, W, y + h))
        d = pytesseract.image_to_data(crop, lang=tess, output_type=pytesseract.Output.DICT)
        groups = {}
        for i, txt in enumerate(d['text']):
            if not txt.strip() or float(d['conf'][i]) < 50: continue
            k = (d['block_num'][i], d['par_num'][i])
            g = groups.setdefault(k, {'w': [], 'x0': 10**9, 'y0': 10**9, 'x1': 0, 'y1': 0})
            g['w'].append(txt)
            g['x0'] = min(g['x0'], d['left'][i]); g['y0'] = min(g['y0'], d['top'][i])
            g['x1'] = max(g['x1'], d['left'][i] + d['width'][i]); g['y1'] = max(g['y1'], d['top'][i] + d['height'][i])
        for g in groups.values():
            text = fix(' '.join(g['w']))
            if not good(text): continue
            pad = 8
            out.append({'text': text, 'x0': max(0, g['x0'] - pad), 'x1': min(W, g['x1'] + pad),
                        'y0': y + max(0, g['y0'] - pad), 'y1': y + min(h, g['y1'] + pad)})
        y += step
    return out

pages = []
os.makedirs('results', exist_ok=True)
output = f'results/{job}.json'


def checkpoint():
    with open(output + '.tmp', 'w', encoding='utf-8') as f:
        json.dump({'job': job, 'pages': pages, 'total': len(urls)}, f, ensure_ascii=False)
    os.replace(output + '.tmp', output)


checkpoint()
for idx, u in enumerate(urls):
    bubbles = []
    watermarks = []
    missing = []
    try:
        r = requests.get(u, headers={'Referer': referer, 'User-Agent': 'Mozilla/5.0'}, timeout=40)
        r.raise_for_status()
        img = Image.open(io.BytesIO(r.content)).convert('RGB')
        W, H = img.size
        for i, b in enumerate(ocr_image(img)):
            box = {'xmin': round(b['x0'] / W * 1000), 'xmax': round(b['x1'] / W * 1000),
                   'ymin': round(b['y0'] / H * 1000), 'ymax': round(b['y1'] / H * 1000)}
            if is_site_stamp(b['text']):
                watermarks.append(box)
                continue
            th = translate(b['text'])
            region = {'id': f'gh_{idx}_{i}', **box, 'original': b['text'], 'thai': th,
                      'shape': 'rounded', 'bgColor': 'auto', 'textColor': '#111111'}
            (bubbles if th else missing).append(region)
        pages.append({'index': idx, 'ok': bool(bubbles) and not missing,
                      'bubbles': bubbles, 'missing': missing, 'watermarks': watermarks})
    except Exception as e:
        pages.append({'index': idx, 'ok': False, 'error': str(e)[:120], 'bubbles': []})
    checkpoint()
    print(f'page {idx+1}/{len(urls)}: {len(bubbles)} bubbles', flush=True)
