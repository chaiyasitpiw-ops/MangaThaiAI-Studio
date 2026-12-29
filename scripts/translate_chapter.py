"""GitHub Actions backend: OCR + Thai translation for a chapter. Outputs only bubble text/coords (no images stored)."""
import io, json, os, re, unicodedata, time
from threading import Lock
from concurrent.futures import ThreadPoolExecutor
import requests
from PIL import Image, ImageStat
import pytesseract

TESS = {'en': 'eng', 'ko': 'kor', 'ja': 'jpn', 'zh': 'chi_sim', 'ru': 'rus', 'es': 'spa', 'pt': 'por', 'vi': 'vie', 'id': 'ind', 'fr': 'fra', 'de': 'deu', 'auto': 'eng'}
job, lang = os.environ['JOB_ID'], os.environ.get('LANG_KEY', 'en')
lang = {'kr': 'ko', 'jp': 'ja', 'cn': 'zh'}.get(lang, lang)
referer = os.environ.get('REFERER', '')
if not re.fullmatch(r'[a-zA-Z0-9_-]{1,76}', job):
    raise ValueError('Invalid job ID')
urls = json.loads(os.environ['IMAGES'])
tess = TESS.get(lang, 'eng')
if lang == 'ja':
    try:
        if 'jpn_vert' in pytesseract.get_languages(config=''):
            tess = 'jpn+jpn_vert'
    except Exception:
        pass
SL = 'zh-CN' if lang == 'zh' else lang if lang in TESS else 'auto'

def good(t):
    t = unicodedata.normalize('NFKC', t).strip()
    letters = ''.join(ch for ch in t if ch.isalpha())
    if not letters:
        # Standalone numbers / coded values in a panel are still meaningful.
        return bool(re.fullmatch(r'[+−-]?\d+(?:[.,:/]\d+)*(?:\s*%)?', t))
    if len(letters) <= 2:
        # Keep Russian «Я!», Japanese え？, Chinese 他！, English I/A, etc.;
        # punctuation must not reduce the confidence of a real short line.
        if re.search(r'[가-힣ぁ-ヿ一-鿿\u0400-\u04ff]', letters):
            return all(ch.isalpha() or ch.isspace() or unicodedata.category(ch).startswith('P') for ch in t)
        if letters.lower() in ('i','a','no','ok','oh','hi','go','ah','uh'):
            return all(ch.isalpha() or ch.isspace() or unicodedata.category(ch).startswith('P') for ch in t)
    useful = sum(ch.isalnum() for ch in t)
    return useful / max(1, len(t)) >= 0.5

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
    return isinstance(value, str) and re.search(r'[ก-๙]', value) and not re.search(r'[가-힣ぁ-ヿ一-龯\u0400-\u04ff]', value)


provider_pause = 0
pause_lock = Lock()
def translate_text(t):
    global provider_pause
    for attempt in range(2):
        wait = provider_pause - time.monotonic()
        if wait > 0:
            time.sleep(max(0.0, min(30.0, wait)))
        try:
            response = requests.get('https://translate.googleapis.com/translate_a/single',
                params={'client': 'gtx', 'sl': SL, 'tl': 'th', 'dt': 't', 'q': t}, timeout=15)
            if response.status_code == 429:
                try: delay = float(response.headers.get('Retry-After','10'))
                except ValueError: delay = 10
                bounded = max(1.0, min(30.0, delay))
                with pause_lock:
                    provider_pause = max(provider_pause, time.monotonic() + bounded)
                if attempt == 0:
                    time.sleep(bounded)
                    continue
                return ''
            response.raise_for_status()
            value = ''.join(p[0] for p in response.json()[0] if p[0])
            if valid_thai(value):
                return value
            return ''
        except (requests.RequestException, ValueError, TypeError, IndexError):
            return ''
    return ''


# Scoped to one job; never cache failures or share dialogue between chapters.
translation_cache = {}
def translate_regions(regions):
    texts = list(dict.fromkeys(r['original'] for r in regions))
    numeric = re.compile(r'[+−-]?\d+(?:[.,:/]\d+)*(?:\s*%)?')
    missing = [t for t in texts if t not in translation_cache and not numeric.fullmatch(t)]
    with ThreadPoolExecutor(max_workers=2) as pool:
        for text, thai in zip(missing, pool.map(translate_text, missing)):
            if thai:
                translation_cache[text] = thai
    for region in regions:
        source = region['original']
        # Preserve pure numbers (including punctuation) even if the free endpoint
        # has no Thai text to return.
        identity = source if numeric.fullmatch(source) else ''
        yield dict(region, thai=translation_cache.get(source, identity), fallback=True)

def overlap(a, b):
    x = max(0, min(a['x1'], b['x1']) - max(a['x0'], b['x0']))
    y = max(0, min(a['y1'], b['y1']) - max(a['y0'], b['y0']))
    aa = max(1, (a['x1']-a['x0'])*(a['y1']-a['y0']))
    ba = max(1, (b['x1']-b['x0'])*(b['y1']-b['y0']))
    return x*y/min(aa,ba)

def merge_scans(primary, secondary):
    out = list(primary)
    conflict = False
    for item in secondary:
        near = [(overlap(item, prior), i) for i, prior in enumerate(out)]
        score, index = max(near, default=(0,-1))
        if score < .65:
            out.append(item)
            continue
        prior = out[index]
        a = re.sub(r'\W+', '', prior['text']).casefold()
        b = re.sub(r'\W+', '', item['text']).casefold()
        if a == b:
            if item.get('confidence',0) > prior.get('confidence',0):
                out[index] = item
        elif a and b and (a in b or b in a):
            # A cropped partial line may be extended by the overlapping scan.
            if len(b)>len(a): out[index]=item
        else:
            conflict = True
    return out, conflict

def join_wrapped_lines(scan, img):
    """Join aligned continuations across a clear white strip, never a panel edge."""
    groups = []
    for box in sorted(scan, key=lambda b: (b['y0'], b['x0'])):
        text = box['text']
        choices = []
        for group, last in reversed(groups):
            # OCR boxes have 8px padding per side. Compare the last physical
            # line, not the cumulative height of the growing speech bubble.
            gap = box['y0'] - last['y1'] + 16
            h = max(1, last['y1'] - last['y0'] - 16)
            h2 = max(1, box['y1'] - box['y0'] - 16)
            if gap < 2 or gap > min(h, h2)*1.1 or max(h,h2)>1.65*min(h,h2):
                continue
            if is_site_stamp(text) or is_site_stamp(last['text']) or not re.search(r'[^\W\d_]{2}', text):
                continue
            if not re.search(r'[^\W\d_]{2}', last['text']) or re.search(r'[.!?。！？…]["”’]?$' ,last['text']):
                continue
            if not (text[0].islower() or re.search(r'(?:[,，-]|\b(?:the|of|to|and|a|de|la|und|et|my|have))$',last['text'],re.I)):
                continue
            left, right = max(box['x0'],last['x0'])+8, min(box['x1'],last['x1'])-8
            if right-left < max(12, .6*(min(box['x1']-box['x0'],last['x1']-last['x0'])-16)):
                continue
            if abs(box['x0']+box['x1']-last['x0']-last['x1']) > 2.5*max(h,h2):
                continue
            strip = img.crop((left,last['y1']-8,right,box['y0']+8)).convert('L')
            # Check each row to catch even a one-pixel border.
            if any(ImageStat.Stat(strip.crop((0,y,strip.width,y+1))).mean[0]<235 for y in range(strip.height)):
                continue
            choices.append(group)
        if len(choices)!=1:
            groups.append([dict(box),box])
            continue
        group = choices[0]
        group['text'] = group['text']+' '+text
        group['confidence'] = min(group['confidence'],box['confidence'])
        group['x0'] = min(group['x0'],box['x0'])
        group['x1'] = max(group['x1'],box['x1'])
        group['y1'] = box['y1']
        for entry in groups:
            if entry[0] is group:
                entry[1] = box
                break
    return [g for g,_ in groups]


def ocr_image(img, sparse=False):
    W, H = img.size
    out, step = [], 1600
    uncertain = False
    recovery_budget = 12
    y = 0
    while y < H:
        h = min(step, H - y)
        crop = img.crop((0, y, W, y + h))
        d = pytesseract.image_to_data(crop, lang=tess, config='--psm 11' if sparse else '', timeout=90, output_type=pytesseract.Output.DICT)
        groups = {}
        for i, txt in enumerate(d['text']):
            if not txt.strip(): continue
            conf = float(d['conf'][i])
            if conf < 50:
                # Short quoted lines can score very poorly in a full-page scan
                # despite readable glyphs. Try one tight, padded single-line
                # OCR without guessing the missing characters.
                x0,y0=d['left'][i],d['top'][i]
                bw,bh=d['width'][i],d['height'][i]
                if recovery_budget and good(txt) and len(txt)<=12 and 0<bw<=W*.55 and 0<bh<=W*.22:
                    recovery_budget-=1
                    try:
                        tight=crop.crop((max(0,x0-18),max(0,y0-18),min(W,x0+bw+18),min(h,y0+bh+18)))
                        r=pytesseract.image_to_data(tight,lang=tess,config='--psm 13',timeout=12,output_type=pytesseract.Output.DICT)
                        candidates=[(str(t).strip(),float(c)) for t,c in zip(r['text'],r['conf']) if str(t).strip()]
                        recovered=' '.join(t for t,c in candidates)
                        if candidates and min(c for t,c in candidates)>=65 and good(recovered):
                            txt=recovered;conf=min(c for t,c in candidates)
                    except Exception:
                        pass
                if conf < 50:
                    uncertain |= any(ch.isalnum() for ch in txt)
                    continue
            k = (d['block_num'][i], d['par_num'][i])
            g = groups.setdefault(k, {'w': [], 'c': [], 'x0': 10**9, 'y0': 10**9, 'x1': 0, 'y1': 0})
            g['w'].append(txt); g['c'].append(conf)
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
                        'y0': y + max(0, g['y0'] - pad), 'y1': y + min(h, g['y1'] + pad),
                        'confidence':sum(g['c'])/max(1,len(g['c']))})
        if y+h >= H: break
        y += step-128
    deduped, conflict = merge_scans([],out)
    return deduped, uncertain or conflict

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
    coverage_uncertain = False
    try:
        # A partial OCR pass has exact coordinates. Retry only its missing strings.
        if previous and previous.get('missing') and not previous.get('coverageUncertain'):
            bubbles = list(previous['bubbles'])
            watermarks = previous['watermarks']
            regions = previous['missing']
        else:
            r = requests.get(urls[idx], headers={'Referer': referer, 'User-Agent': 'Mozilla/5.0'}, timeout=40)
            r.raise_for_status()
            img = Image.open(io.BytesIO(r.content)).convert('RGB')
            W, H = img.size
            if min(W, H) >= 64 and (all(lo == hi for lo, hi in img.getextrema()) or all(s < 1.5 for s in ImageStat.Stat(img).stddev)):
                return {'index': idx, 'ok': True, 'verifiedBlank': True, 'bubbles': [], 'missing': [], 'watermarks': []}
            scan, uncertain = ocr_image(img, sparse=previous is not None)
            # Do not declare non-uniform art to be blank merely because OCR found
            # no text. Re-scan doubtful pages and keep any newly discovered lines.
            if uncertain or not any(not is_site_stamp(b['text']) for b in scan):
                second, second_uncertain = ocr_image(img, sparse=previous is None)
                scan, disagreement = merge_scans(scan, second)
                coverage_uncertain = disagreement or (uncertain and (second_uncertain or not second))
            if not any(not is_site_stamp(b['text']) for b in scan):
                coverage_uncertain = True
            for i, b in enumerate(join_wrapped_lines(scan, img)):
                box = {'xmin': round(b['x0'] / W * 1000), 'xmax': round(b['x1'] / W * 1000),
                       'ymin': round(b['y0'] / H * 1000), 'ymax': round(b['y1'] / H * 1000)}
                if is_site_stamp(b['text']):
                    watermarks.append(box)
                    continue
                shape = 'seamless' if (b['x1'] - b['x0']) > W * 0.55 and (b['y1'] - b['y0']) > W * 0.35 else 'rounded'
                regions.append({'id': f'gh_{idx}_{i}', **box, 'original': b['text'],
                                'shape': shape, 'bgColor': 'auto', 'textColor': '#111111'})
        if previous and previous.get('coverageUncertain'):
            # Reuse exact source/position matches from the previous successful pass.
            prior = previous.get('bubbles', [])
            for region in regions[:]:
                old = next((p for p in prior if p.get('original') == region['original']
                    and min(p['xmax'],region['xmax'])>max(p['xmin'],region['xmin'])
                    and min(p['ymax'],region['ymax'])>max(p['ymin'],region['ymin'])),None)
                if old:
                    bubbles.append(dict(region,thai=old['thai'],fallback=True))
                    regions.remove(region)
        for region in translate_regions(regions):
            (bubbles if region['thai'] else missing).append(region)
        bubbles.sort(key=lambda b: (b['ymin'], b['xmin']))
        return {'index': idx, 'ok': bool(bubbles) and not missing and not coverage_uncertain,
                'bubbles': bubbles, 'missing': missing, 'watermarks': watermarks, 'coverageUncertain':coverage_uncertain}
    except Exception as exc:
        if previous:
            return previous
        return {'index': idx, 'ok': False, 'error': type(exc).__name__, 'bubbles': []}


# Finish a first pass before retrying failures so one bad URL cannot block the chapter.
pages = []
checkpoint()
for attempt in range(3):
    for idx in range(len(urls)):
        previous = pages[idx] if attempt else None
        if previous and previous['ok']:
            continue
        page = translate_page(idx, previous)
        if attempt:
            pages[idx] = page
        else:
            pages.append(page)
        checkpoint()
        print(f"page {idx+1}/{len(urls)}: {len(page['bubbles'])} bubbles", flush=True)
