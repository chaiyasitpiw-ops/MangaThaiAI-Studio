"""Read one public page per translation of Pepper&Carrot (David Revoy and contributors, CC BY 4.0)."""
import io, json, os, re, runpy, time
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse
from pathlib import Path
import requests
from PIL import Image

class Images(HTMLParser):
    def __init__(self,base):
        super().__init__()
        self.base,self.sources,self.links=base,[],[]
    def handle_starttag(self,tag,attrs):
        attrs=dict(attrs)
        if tag=='img':
            url=urljoin(self.base,attrs.get('data-src') or attrs.get('src') or '')
            if url not in self.sources: self.sources.append(url)
        if tag=='a' and attrs.get('href'): self.links.append(urljoin(self.base,attrs['href']))

host='https://www.peppercarrot.com'
def valid(link):
    url=urlparse(link)
    return url.scheme=='https' and url.hostname in ['www.peppercarrot.com','peppercarrot.com','www.davidrevoy.com']
def get(url):
    if not valid(url): raise ValueError('Unexpected origin')
    for i in range(4):
        r=requests.get(url,timeout=20,allow_redirects=False)
        if r.is_redirect:
            url=urljoin(url,r.headers['Location'])
            if not valid(url): raise ValueError('Unexpected redirect')
            continue
        r.raise_for_status()
        return r
    raise ValueError('Too many redirects')
def episode(code):
    base=host+'/'+code+'/webcomic/'
    link=base+'ep06_The-Potion-Contest.html'
    r=get(link)
    parser=Images(r.url)
    parser.feed(r.content.decode('utf8','replace'))
    selected=[v for v in parser.sources if re.search(r'(?:E0?6P0?[1-9]|ep06.*(?:p|page)[-_]?0?[1-9])',v,re.I) and valid(v)]
    if code=='en':
        print('SITE',r.status_code,r.url,len(parser.sources),len(selected),flush=True)
        print('SOURCES',json.dumps(parser.sources[:15]),flush=True)
        print('LANGS',json.dumps([a for a in parser.links if 'ep06' in a][:46]),flush=True)
    return r.url,selected
os.environ.update(JOB_ID='public',IMAGES='[]',LANG_KEY='en')
app=runpy.run_path('scripts/translate_chapter.py')
scan=app['ocr_image']
out=[]
for lang,code in [('en','en'),('jp','ja'),('es','es'),('pt','pt'),('fr','fr'),('kr','ko'),('cn','zh'),('de','de'),('ru','ru'),('id','id'),('vi','vi')]:
    try:
        sitecode={'ko':'kr','zh':'cn'}.get(code,code)
        url,images=episode(sitecode)
        if not images:
            print('NO_PAGE',code,url,flush=True)
            if code=='en': break
            continue
        link=next((v for v in images if re.search('E06P02',v,re.I)),images[min(1,len(images)-1)])
        if not re.search('/'+sitecode+'[_/-]',link,re.I) and lang!='en':
            print('MISMATCH',code,link,flush=True)
            continue
        img=Image.open(io.BytesIO(get(link).content)).convert('RGB')
        scan.__globals__.update(lang=code,tess=app['TESS'][code])
        primary,uncertain=scan(img)
        if uncertain or not primary:
            second,_=scan(img,sparse=True)
            primary,_=app['merge_scans'](primary,second)
        primary=app['join_wrapped_lines'](primary,img)
        primary.sort(key=lambda b:(b['y0'],b['x0']))
        words=[b['text'] for b in primary if not app['is_site_stamp'](b['text']) and len(b['text'])>=2]
        print('PAGE',json.dumps([lang,url,link,img.size,len(primary),uncertain,words[:12]],ensure_ascii=False),flush=True)
        items=[w for w in words if sum(ch.isalpha() for ch in w)>=3 and len(w)<380][:10]
        if items: out.append(dict(lang=lang,items=items))
        time.sleep(1)
    except Exception as e:
        print('WEBSITE_ERROR',lang,str(e)[:200],flush=True)
        if lang=='en': break
Path('results/public.json').write_text(json.dumps(out,ensure_ascii=False))
if not out: raise SystemExit('No page OCR available')
