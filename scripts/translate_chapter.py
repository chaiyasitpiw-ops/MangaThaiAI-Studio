"""GitHub Actions backend: OCR + Thai translation for a chapter. Outputs only bubble text/coords (no images stored)."""
import io, json, os, re, unicodedata, time
from threading import Lock
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote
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


CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
DEFAULT_COOLDOWN_S = 20.0
MAX_COOLDOWN_S = 45.0
provider_cooldown_until = {}
pause_lock = Lock()


def ordered_providers(providers):
    now = time.monotonic()
    with pause_lock:
        fresh = [p for p in providers if provider_cooldown_until.get(p, 0.0) <= now]
        cooled = [p for p in providers if provider_cooldown_until.get(p, 0.0) > now]
    return fresh + cooled


def cooldown_seconds(retry_after=''):
    raw = str(retry_after or '').strip()
    if raw:
        try:
            delay = float(raw)
            if delay > 0:
                return max(1.0, min(MAX_COOLDOWN_S, delay))
        except ValueError:
            pass
    return DEFAULT_COOLDOWN_S


def mark_provider_failure(provider, seconds=DEFAULT_COOLDOWN_S):
    with pause_lock:
        provider_cooldown_until[provider] = max(
            provider_cooldown_until.get(provider, 0.0),
            time.monotonic() + max(1.0, min(MAX_COOLDOWN_S, seconds)),
        )


def clear_provider_cooldown(provider):
    with pause_lock:
        provider_cooldown_until.pop(provider, None)


def detect_mymemory_sl(text):
    if SL and SL.lower() != 'auto':
        return SL
    s = str(text or '')
    if re.search(r'[\uac00-\ud7af]', s):
        return 'ko'
    if re.search(r'[\u3040-\u30ff]', s):
        return 'ja'
    if re.search(r'[\u4e00-\u9fff]', s):
        return 'zh-CN'
    if re.search(r'[\u0400-\u04ff]', s):
        return 'ru'
    return 'en'


def parse_client5_response(data):
    if isinstance(data, str):
        return data.strip()
    if isinstance(data, list):
        parts = []
        for item in data:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, list) and item and isinstance(item[0], str):
                parts.append(item[0])
        return ''.join(parts).strip()
    return ''


def normalize_thai_sara_am(text):
    s = str(text or '')
    s = re.sub('\u0e4d([\u0e48-\u0e4b]?)\u0e32', lambda m: m.group(1) + '\u0e33', s)
    s = re.sub('([\u0e48-\u0e4b])\u0e4d\u0e32', lambda m: m.group(1) + '\u0e33', s)
    return s


def map_edge_lang(code):
    s = str(code or '').strip().lower()
    if not s or s in ('auto', 'autodetect'):
        return ''
    if s in ('zh', 'zh-cn', 'cn'):
        return 'zh-Hans'
    if s == 'zh-tw':
        return 'zh-Hant'
    if s == 'jp':
        return 'ja'
    if s == 'kr':
        return 'ko'
    return s


def map_yandex_lang(sl, tl='th'):
    target = str(tl or 'th').strip().lower()
    s = str(sl or '').strip().lower()
    if not s or s in ('auto', 'autodetect'):
        return target
    if s == 'cn' or s.startswith('zh'):
        return f'zh-{target}'
    if s == 'jp':
        return f'ja-{target}'
    if s == 'kr':
        return f'ko-{target}'
    return f'{s}-{target}'


def call_edge_batch(texts):
    if not texts:
        return []
    try:
        response = requests.post(
            'https://edge.microsoft.com/translate/translatetext',
            params={'from': map_edge_lang(SL), 'to': 'th', 'isEnterpriseClient': 'false'},
            headers={'Content-Type': 'application/json', 'User-Agent': CHROME_UA},
            json=list(texts),
            timeout=15,
        )
        if response.status_code == 429:
            mark_provider_failure('edge', cooldown_seconds(response.headers.get('Retry-After', '')))
            return None
        if response.status_code in (401, 403) or response.status_code >= 500:
            mark_provider_failure('edge', DEFAULT_COOLDOWN_S)
            return None
        response.raise_for_status()
        data = response.json()
        if not isinstance(data, list) or len(data) != len(texts):
            return None
        out = []
        for entry in data:
            trans = (entry.get('translations') or []) if isinstance(entry, dict) else []
            raw = str((trans[0] or {}).get('text') or '') if trans and isinstance(trans[0], dict) else ''
            val = normalize_thai_sara_am(raw).strip()
            if not val:
                return None
            out.append(val)
        clear_provider_cooldown('edge')
        return out
    except requests.Timeout:
        mark_provider_failure('edge', DEFAULT_COOLDOWN_S)
        return None
    except (requests.RequestException, ValueError, TypeError, IndexError):
        return None


def call_yandex_batch(texts):
    if not texts:
        return []
    try:
        response = requests.post(
            'https://browser.translate.yandex.net/api/v1/tr.json/translate',
            params={'srv': 'browser_video_translation', 'lang': map_yandex_lang(SL, 'th')},
            headers={'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': CHROME_UA},
            data=[('text', t) for t in texts],
            timeout=15,
        )
        if response.status_code == 429:
            mark_provider_failure('yandex', cooldown_seconds(response.headers.get('Retry-After', '')))
            return None
        if response.status_code in (401, 403) or response.status_code >= 500:
            mark_provider_failure('yandex', DEFAULT_COOLDOWN_S)
            return None
        response.raise_for_status()
        data = response.json()
        if data.get('code') == 429:
            mark_provider_failure('yandex', cooldown_seconds(response.headers.get('Retry-After', '')))
            return None
        items = data.get('text')
        if data.get('code') != 200 or not isinstance(items, list) or len(items) != len(texts):
            return None
        out = [normalize_thai_sara_am(t).strip() for t in items]
        if any(not v for v in out):
            return None
        clear_provider_cooldown('yandex')
        return out
    except requests.Timeout:
        mark_provider_failure('yandex', DEFAULT_COOLDOWN_S)
        return None
    except (requests.RequestException, ValueError, TypeError, IndexError):
        return None


def call_provider(provider, text):
    try:
        if provider == 'edge':
            batch = call_edge_batch([text])
            return batch[0] if batch else ''

        if provider == 'yandex':
            batch = call_yandex_batch([text])
            return batch[0] if batch else ''

        if provider == 'gtx':
            response = requests.get(
                'https://translate.googleapis.com/translate_a/single',
                params={'client': 'gtx', 'sl': SL, 'tl': 'th', 'dt': 't', 'q': text},
                timeout=15,
            )
            if response.status_code == 429:
                mark_provider_failure(provider, cooldown_seconds(response.headers.get('Retry-After', '')))
                return ''
            if response.status_code in (401, 403) or response.status_code >= 500:
                mark_provider_failure(provider, DEFAULT_COOLDOWN_S)
                return ''
            response.raise_for_status()
            data = response.json()
            value = normalize_thai_sara_am(''.join(p[0] for p in (data[0] or []) if p and p[0])).strip()
            if value:
                clear_provider_cooldown(provider)
            return value

        if provider == 'google-client5':
            response = requests.get(
                'https://clients5.google.com/translate_a/t',
                params={'client': 'dict-chrome-ex', 'sl': SL, 'tl': 'th', 'q': text},
                headers={'User-Agent': CHROME_UA, 'Accept': 'application/json,text/plain,*/*'},
                timeout=15,
            )
            if response.status_code == 429:
                mark_provider_failure(provider, cooldown_seconds(response.headers.get('Retry-After', '')))
                return ''
            if response.status_code in (401, 403) or response.status_code >= 500:
                mark_provider_failure(provider, DEFAULT_COOLDOWN_S)
                return ''
            response.raise_for_status()
            value = normalize_thai_sara_am(parse_client5_response(response.json())).strip()
            if value:
                clear_provider_cooldown(provider)
            return value

        if provider == 'mymemory':
            src_lang = detect_mymemory_sl(text)
            response = requests.get(
                'https://api.mymemory.translated.net/get',
                params={'q': text, 'langpair': f'{src_lang}|th'},
                headers={'User-Agent': 'Mozilla/5.0'},
                timeout=15,
            )
            if response.status_code == 429:
                mark_provider_failure(provider, cooldown_seconds(response.headers.get('Retry-After', '')))
                return ''
            if response.status_code in (401, 403) or response.status_code >= 500:
                mark_provider_failure(provider, DEFAULT_COOLDOWN_S)
                return ''
            response.raise_for_status()
            data = response.json()
            resp_status = int(data.get('responseStatus') or 0)
            if resp_status == 429 or data.get('quotaFinished'):
                mark_provider_failure(provider, cooldown_seconds(response.headers.get('Retry-After', '')))
                return ''
            if resp_status >= 400:
                return ''
            value = normalize_thai_sara_am(str((data.get('responseData') or {}).get('translatedText') or '')).strip()
            if not value or 'MYMEMORY WARNING' in value.upper():
                if 'MYMEMORY WARNING' in value.upper():
                    mark_provider_failure(provider, DEFAULT_COOLDOWN_S)
                return ''
            clear_provider_cooldown(provider)
            return value
    except requests.Timeout:
        mark_provider_failure(provider, DEFAULT_COOLDOWN_S)
        return ''
    except (requests.RequestException, ValueError, TypeError, IndexError):
        return ''
    return ''


def translate_text(t):
    for provider in ordered_providers(('gtx', 'edge', 'google-client5', 'yandex', 'mymemory')):
        value = call_provider(provider, t)
        if valid_thai(value):
            return value
    return ''


def make_batch_marker(items):
    mid = 987654321
    while any(str(mid) in str(item) for item in items):
        mid += 1
    return f'[[[{mid}]]]', str(mid)


def split_batch_output(raw, digits, expected_len):
    parts = [p.strip() for p in re.split(rf'\[\[\[\s*{re.escape(digits)}\s*\]\]\]', str(raw or ''))]
    if len(parts) != expected_len:
        return None
    return parts


def chunk_texts(items, max_items=12, max_bytes=2400):
    chunks, cur, cur_len = [], [], 0
    for item in items:
        enc_len = len(quote(item, safe='')) + 36
        if cur and (len(cur) >= max_items or cur_len + enc_len > max_bytes):
            chunks.append(cur)
            cur, cur_len = [], 0
        cur.append(item)
        cur_len += enc_len
    if cur:
        chunks.append(cur)
    return chunks


# Scoped to one job; never cache failures or share dialogue between chapters.
translation_cache = {}
def translate_regions(regions):
    texts = list(dict.fromkeys(r['original'] for r in regions))
    numeric = re.compile(r'[+−-]?\d+(?:[.,:/]\d+)*(?:\s*%)?')
    missing = [t for t in texts if t not in translation_cache and not numeric.fullmatch(t)]
    if len(missing) == 1:
        thai = translate_text(missing[0])
        if thai:
            translation_cache[missing[0]] = thai
    elif len(missing) >= 2:
        unmatched = []
        for chunk in chunk_texts(missing, max_items=12, max_bytes=2400):
            if len(chunk) == 1:
                unmatched.append(chunk[0])
                continue
            marker, digits = make_batch_marker(chunk)
            joined = f'\n{marker}\n'.join(chunk)
            parts = None
            for provider in ordered_providers(('gtx', 'edge', 'google-client5', 'yandex')):
                if provider == 'edge':
                    cand = call_edge_batch(chunk)
                elif provider == 'yandex':
                    cand = call_yandex_batch(chunk)
                else:
                    raw = call_provider(provider, joined)
                    cand = split_batch_output(raw, digits, len(chunk)) if raw else None
                if cand is not None:
                    parts = cand
                    break
            if parts is not None:
                for src, thai in zip(chunk, parts):
                    if valid_thai(thai):
                        translation_cache[src] = thai
                    else:
                        unmatched.append(src)
            else:
                unmatched.extend(chunk)
        if unmatched:
            with ThreadPoolExecutor(max_workers=4) as pool:
                for text, thai in zip(unmatched, pool.map(translate_text, unmatched)):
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
        for entry in reversed(groups):
            group, last = entry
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
            if any(sum(strip.crop((0, y, strip.width, y+1)).tobytes()) < 235 * strip.width for y in range(strip.height)):
                continue
            choices.append(entry)
        if len(choices) != 1:
            groups.append([dict(box),box])
            continue
        group = choices[0][0]
        group['text'] = group['text'] + ' ' + text
        group['confidence'] = min(group['confidence'],box['confidence'])
        group['x0'] = min(group['x0'],box['x0'])
        group['x1'] = max(group['x1'],box['x1'])
        group['y1'] = box['y1']
        choices[0][1] = box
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
