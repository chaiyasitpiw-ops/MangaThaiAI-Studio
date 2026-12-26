"""GitHub Actions backend: OCR + Thai translation for a chapter. Outputs only bubble text/coords (no images stored)."""
import io, json, os, re, subprocess
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import requests
from PIL import Image
import pytesseract

TESS = {'en': 'eng', 'ko': 'kor', 'ja': 'jpn', 'zh': 'chi_sim', 'ru': 'rus', 'es': 'spa', 'pt': 'por', 'vi': 'vie', 'id': 'ind', 'fr': 'fra', 'de': 'deu', 'auto': 'eng'}
job, lang = os.environ['JOB_ID'], os.environ.get('LANG_KEY', 'en')
lang = {'kr': 'ko', 'jp': 'ja', 'cn': 'zh'}.get(lang, lang)
referer = os.environ.get('REFERER', '')
if not re.fullmatch(r'[a-zA-Z0-9_-]{1,76}', job):
    raise ValueError('Invalid job ID')
urls = json.loads(os.environ['IMAGES'])
tess = TESS.get(lang, 'eng')
SL = 'zh-CN' if lang == 'zh' else lang if lang in TESS else 'auto'

# Resolve the same enumerated choices as the browser. Never interpolate input into code.
def load_profile():
    output = subprocess.check_output(['node', '--input-type=module', '-e', '''
      import {cloudStyle,styleProfile} from './web_app/js/translation-style.js';
      import {languageGuide} from './web_app/js/language-review.js';
      import {contextSize} from './web_app/js/genre-guides.js';
      const input = JSON.parse(process.env.TRANSLATION_PROFILE || '{}');
      const style = JSON.parse(cloudStyle({style:input}, input.tone));
      const language = languageGuide(process.env.LANG_KEY || 'en', 'auto', style);
      console.log(JSON.stringify({tone:style.tone,style,contextLimit:contextSize(style.tone,style.blend),memory:styleProfile(style.tone,style)+'\\n'+language}));
    '''], cwd=Path(__file__).resolve().parents[1], text=True, timeout=15)
    return json.loads(output)


profile = load_profile()
ctx_limit = int(profile.pop('contextLimit', 8))


def good(t):
    t = t.strip()
    if len(t) < 2: return bool(re.fullmatch(r'[가-힣ぁ-ヿ一-龯]', t))
    letters = sum(ch.isalpha() for ch in t)
    return letters / max(1, len(t)) > 0.6

def fix(t):
    t = re.sub(r'\s+', ' ', t).strip()
    if lang == 'en':
        t = re.sub(r'(?<!\S)\|(?=\s+[a-zA-Z])', 'I', t)
    return t

def is_site_stamp(text):
    return bool(re.fullmatch(
        r'(?:(?:read(?: more)?(?: at| on)?|visit)\s+)?'
        r'(?:https?://)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*'
        r'\.(?:com|net|org|io|me|xyz|co|to)(?:/\S*)?',
        text.strip(), re.IGNORECASE))


def valid_thai(value):
    return isinstance(value, str) and re.search(r'[ก-๙]', value) and not re.search(r'[가-힣ぁ-ヿ一-龯А-я]', value)


def fallback(t):
    try:
        response = requests.get('https://translate.googleapis.com/translate_a/single',
            params={'client': 'gtx', 'sl': SL, 'tl': 'th', 'dt': 't', 'q': t}, timeout=15)
        response.raise_for_status()
        value = ''.join(p[0] for p in response.json()[0] if p[0])
        if valid_thai(value):
            return value
    except (requests.RequestException, ValueError, TypeError, IndexError):
        pass
    return ''


def translate_regions(regions, history):
    # Send contiguous dialogue together. Only retry invalid entries with the basic translator.
    while regions:
        size = min(20, len(regions))
        while size > 1 and sum(len(r['original']) for r in regions[:size]) > 3200:
            size -= 1
        group, regions = regions[:size], regions[size:]
        items = [r['original'] for r in group]
        values = [''] * size
        basic = False
        try:
            response = requests.post('https://mangathai-x-worker.chaiyasit120354.workers.dev/translate',
                json={**profile, 'items': items, 'sl': SL, 'tl': 'th', 'prevContext': history[-ctx_limit:]}, timeout=35)
            response.raise_for_status()
            result = response.json()
            candidate = result.get('translations') if isinstance(result, dict) else None
            if isinstance(candidate, list) and len(candidate) == size:
                values = candidate
                basic = str(result.get('model', '')).startswith('gtx') or bool(result.get('quotaFallback'))
        except (requests.RequestException, ValueError, TypeError):
            pass
        retry = [i for i, value in enumerate(values) if not valid_thai(value)]
        if retry:
            with ThreadPoolExecutor(max_workers=2) as pool:
                for i, value in zip(retry, pool.map(fallback, [items[i] for i in retry])):
                    values[i] = value
        for i, (region, thai) in enumerate(zip(group, values)):
            if thai:
                history.append(region['original'][:65] + ' → ' + thai[:70])
            yield dict(region, thai=thai, fallback=basic or i in retry)


def ocr_image(img, sparse=False):
    W, H = img.size
    out, step = [], 1600
    uncertain = False
    y = 0
    while y < H:
        h = min(step, H - y)
        crop = img.crop((0, y, W, y + h))
        d = pytesseract.image_to_data(crop, lang=tess, config='--psm 11' if sparse else '', timeout=90, output_type=pytesseract.Output.DICT)
        groups = {}
        for i, txt in enumerate(d['text']):
            if not txt.strip(): continue
            if float(d['conf'][i]) < 50:
                uncertain |= any(ch.isalnum() for ch in txt)
                continue
            k = (d['block_num'][i], d['par_num'][i])
            g = groups.setdefault(k, {'w': [], 'x0': 10**9, 'y0': 10**9, 'x1': 0, 'y1': 0})
            g['w'].append(txt)
            g['x0'] = min(g['x0'], d['left'][i]); g['y0'] = min(g['y0'], d['top'][i])
            g['x1'] = max(g['x1'], d['left'][i] + d['width'][i]); g['y1'] = max(g['y1'], d['top'][i] + d['height'][i])
        for g in groups.values():
            text = fix(' '.join(g['w']))
            if not good(text):
                uncertain |= any(ch.isalnum() for ch in text)
                continue
            bw = g['x1'] - g['x0']
            bh = g['y1'] - g['y0']
            if (bw > W * 0.72 and bh > W * 0.56) or (bw * bh > W * W * 0.28 and len(text) <= 24):
                continue
            pad = 8
            out.append({'text': text, 'x0': max(0, g['x0'] - pad), 'x1': min(W, g['x1'] + pad),
                        'y0': y + max(0, g['y0'] - pad), 'y1': y + min(h, g['y1'] + pad)})
        y += step
    return out, uncertain

os.makedirs('results', exist_ok=True)
output = f'results/{job}.json'


def checkpoint():
    with open(output + '.tmp', 'w', encoding='utf-8') as f:
        json.dump({'job': job, 'pages': pages, 'total': len(urls)}, f, ensure_ascii=False)
    os.replace(output + '.tmp', output)


def translate_page(idx, previous=None):
    bubbles = []
    watermarks = []
    missing = []
    regions = []
    try:
        # A partial OCR pass has exact coordinates. Retry only its missing strings.
        if previous and previous.get('missing'):
            bubbles = list(previous['bubbles'])
            watermarks = previous['watermarks']
            regions = previous['missing']
        else:
            r = requests.get(urls[idx], headers={'Referer': referer, 'User-Agent': 'Mozilla/5.0'}, timeout=40)
            r.raise_for_status()
            img = Image.open(io.BytesIO(r.content)).convert('RGB')
            W, H = img.size
            if min(W, H) >= 64 and all(lo == hi for lo, hi in img.getextrema()):
                return {'index': idx, 'ok': True, 'verifiedBlank': True, 'bubbles': [], 'missing': [], 'watermarks': []}
            scan, uncertain = ocr_image(img, sparse=previous is not None)
            # Check the same image in sparse mode before accepting an illustration or a stamp-only page.
            verified_blank = False
            if previous is None and min(W, H) >= 64 and not uncertain and all(is_site_stamp(b['text']) for b in scan):
                second, uncertain = ocr_image(img, sparse=True)
                verified_blank = not uncertain and all(is_site_stamp(b['text']) for b in second)
                scan = second or scan
            for i, b in enumerate(scan):
                box = {'xmin': round(b['x0'] / W * 1000), 'xmax': round(b['x1'] / W * 1000),
                       'ymin': round(b['y0'] / H * 1000), 'ymax': round(b['y1'] / H * 1000)}
                if is_site_stamp(b['text']):
                    watermarks.append(box)
                    continue
                shape = 'seamless' if (b['x1'] - b['x0']) > W * 0.55 and (b['y1'] - b['y0']) > W * 0.35 else 'rounded'
                regions.append({'id': f'gh_{idx}_{i}', **box, 'original': b['text'],
                                'shape': shape, 'bgColor': 'auto', 'textColor': '#111111'})
            if verified_blank:
                return {'index': idx, 'ok': True, 'verifiedBlank': True,
                        'bubbles': [], 'missing': [], 'watermarks': watermarks}
        history = [b['original'][:65] + ' → ' + b['thai'][:70]
                   for p in pages[max(0, idx-3):idx] for b in p['bubbles']]
        history.extend(b['original'][:65] + ' → ' + b['thai'][:70] for b in bubbles)
        for region in translate_regions(regions, history):
            (bubbles if region['thai'] else missing).append(region)
        bubbles.sort(key=lambda b: (b['ymin'], b['xmin']))
        return {'index': idx, 'ok': bool(bubbles) and not missing,
                'bubbles': bubbles, 'missing': missing, 'watermarks': watermarks}
    except Exception as exc:
        if previous:
            return previous
        return {'index': idx, 'ok': False, 'error': type(exc).__name__, 'bubbles': []}


# Commit each attempt before advancing. Publish the exact blocked page if its retries run out.
pages = []
checkpoint()
for idx in range(len(urls)):
    page = translate_page(idx)
    pages.append(page)
    checkpoint()
    for _ in range(2):
        if page['ok']:
            break
        page = translate_page(idx, page)
        pages[idx] = page
        checkpoint()
    print(f"page {idx+1}/{len(urls)}: {len(page['bubbles'])} bubbles", flush=True)
    if not page['ok']:
        break
