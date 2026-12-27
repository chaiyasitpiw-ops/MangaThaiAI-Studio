"""Synthetic real Tesseract OCR, mocked downloads/translations; no private content."""
import io,json,os,runpy
from contextlib import chdir
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from PIL import Image, ImageDraw, ImageFont
import requests

def run():
    script=Path(__file__).with_name('translate_chapter.py').resolve()
    lines=['«Я!»','«Не сейчас.»','«Я!»','56']
    urls=['https://example.invalid/p'+str(i) for i in range(len(lines))]
    calls=[]; font=ImageFont.truetype('DejaVuSans.ttf',64)
    def get(url,**kwargs):
        r=requests.Response();r.status_code=200
        if url in urls:
            img=Image.new('RGB',(750,200),'white')
            ImageDraw.Draw(img).text((80,50),lines[urls.index(url)],font=font,fill='black')
            buf=io.BytesIO();img.save(buf,'PNG');r._content=buf.getvalue()
        else:
            text=kwargs['params']['q'];calls.append(text)
            if 'сейчас' in text.lower(): out='ไม่ใช่ตอนนี้'
            elif 'я' in text.lower(): out='ฉัน!'
            else: out=''
            r._content=json.dumps([[[out]]]).encode()
        return r
    with TemporaryDirectory() as temp,chdir(temp),patch.dict(os.environ,JOB_ID='fixture',LANG_KEY='ru',IMAGES=json.dumps(urls)),patch.object(requests,'get',get):
        module=runpy.run_path(str(script))
        result=json.loads(Path('results/fixture.json').read_text())
        assert all(module['good'](t) for t in ['«Я!»','Я!','«Не сейчас.»','他！','え？','I!','56'])
        assert not module['good']('@#◆')
        assert all(page['ok'] for page in result['pages']),result['pages']
        assert result['pages'][0]['bubbles'][0]['original']=='«Я!»'
        assert result['pages'][1]['bubbles'][0]['original']=='«Не сейчас.»'
        assert result['pages'][3]['bubbles'][0]['thai']=='56'
        assert len(calls)==2,calls
        assert len({p['bubbles'][0]['original'] for p in [result['pages'][0],result['pages'][2]]})==1
    print('PASS: real Russian OCR, short quoted dialogue, repeated source cache and numeric preservation')

if __name__=='__main__':run()
