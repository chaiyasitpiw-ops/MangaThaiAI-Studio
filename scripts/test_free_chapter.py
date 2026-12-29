"""Exercise the Actions OCR runner with a failed URL, real text and a blank page."""
import io
import json
import os
import runpy
from contextlib import chdir
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import requests
from PIL import Image, ImageDraw, ImageFont


def test_chapter():
    script = Path(__file__).resolve().with_name('translate_chapter.py')
    urls = ['https://example.org/' + page for page in ['bad', 'good', 'blank']]
    downloads = []
    translations = []

    def get(url, **kwargs):
        response = requests.Response()
        response.status_code = 200
        if url in urls:
            downloads.append(url)
            if url == urls[0]:
                raise requests.Timeout()
            image = Image.new('RGB', (800, 240), 'white')
            if url == urls[1]:
                font = ImageFont.truetype('DejaVuSans.ttf', 48)
                ImageDraw.Draw(image).text((60, 70), 'Hello world', fill='black', font=font)
            blob = io.BytesIO()
            image.save(blob, 'PNG')
            response._content = blob.getvalue()
        else:
            assert url == 'https://translate.googleapis.com/translate_a/single'
            params = kwargs['params']
            assert params['client'] == 'gtx' and 'key' not in params
            translations.append(params['q'])
            response._content = json.dumps([[['สวัสดีชาวโลก']]]).encode()
        return response

    with TemporaryDirectory() as folder, chdir(folder), patch.object(requests, 'get', get), \
            patch.object(requests, 'post', side_effect=AssertionError('unexpected provider')), \
            patch.dict(os.environ, JOB_ID='test', LANG_KEY='en', IMAGES=json.dumps(urls)):
        join = runpy.run_path(str(script))['join_wrapped_lines']
        image = Image.new('RGB',(300,200),'white')
        lines = [dict(x0=30,x1=225,y0=i*30+10,y1=i*30+46,confidence=91,text=text)
                 for i,text in enumerate(['I wanted to','bring you to','the contest!','another voice'])]
        assert [g['text'] for g in join(lines,image)] == ['I wanted to bring you to the contest!', 'another voice']
        ImageDraw.Draw(image).line((0,42,299,42),fill='black')
        assert len(join(lines,image)) == 3
        assert len(join([lines[0],dict(lines[1],x0=220,x1=290)],image)) == 2
        result = json.loads(Path('results/test.json').read_text())
    assert downloads == urls + [urls[0], urls[0]]
    assert translations == ['Hello world']
    assert [p['ok'] for p in result['pages']] == [False, True, True]
    assert result['pages'][2]['verifiedBlank']


if __name__ == '__main__':
    test_chapter()
    print('PASS free OCR, translation, checkpoint and retry ordering')
