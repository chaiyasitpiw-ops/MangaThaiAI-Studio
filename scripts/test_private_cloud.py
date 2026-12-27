"""Privacy regression with synthetic content; never accesses real chapters or GitHub."""
import base64
import json
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch
from contextlib import chdir

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import hanru_job

def enc(b):
    return base64.b64encode(b).decode()

def seal(public, payload):
    raw, iv = os.urandom(32), os.urandom(12)
    key = public.encrypt(raw,padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),algorithm=hashes.SHA256(),label=None))
    return {'key':enc(key),'iv':enc(iv),'data':enc(AESGCM(raw).encrypt(iv,json.dumps(payload).encode(),None))}

def main():
    job='jprivacyfixture'
    rsa_key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    result_key=os.urandom(32)
    payload={'job':job,'resultKey':enc(result_key),'images':['https://example.invalid/FIXTURE_PUBLIC_PAGE'], 'referer':'https://example.invalid/private', 'lang':'ru'}
    private_key=rsa_key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption())
    box=seal(rsa_key.public_key(),payload)
    assert 'FIXTURE_PUBLIC_PAGE' not in json.dumps(box)
    assert hanru_job.checked_envelope(json.dumps(box)) == box
    assert not hanru_job.shareable_url('https://example.invalid/?token=FIXTURE_SECRET')
    assert not hanru_job.shareable_url('https://example.invalid/#access_token=FIXTURE_SECRET')
    assert hanru_job.shareable_url('https://example.invalid/a.png?v=1')
    try:
        hanru_job.checked_envelope(json.dumps(payload))
        raise AssertionError('accepted unencrypted input')
    except ValueError:
        pass
    with tempfile.TemporaryDirectory() as temp, chdir(temp), patch.dict(os.environ,{'JOB_ID':job,'RUNNER_TEMP':temp,'JOB_BOX':json.dumps(box),'PUSH_BOX':'','NOTIFY':'false'}):
        files={}
        with patch.object(hanru_job,'publish',side_effect=lambda name,data:files.update({name:data})), patch.object(sys,'argv',['job','notify']):
            hanru_job.main()
        assert files['inputs/'+job+'.json']==box
        Path(job+'.pem').write_bytes(private_key)
        with patch.object(hanru_job,'wait_for_file',return_value={'content':enc(json.dumps(box).encode())}):
            assert hanru_job.read_job(job,Path(job+'.pem'))==payload
        # When there is no local private ticket, publishing fails closed.
        with patch.object(hanru_job,'publish') as publish, patch.object(sys,'argv',['job','publish']):
            try:
                hanru_job.main()
                raise AssertionError('publication accepted without key')
            except SystemExit:
                assert not publish.called
        Path(job+'.private.json').write_text(json.dumps({'resultKey':enc(result_key),'total':1}))
        Path('results').mkdir()
        result={'job':job,'pages':[{'index':0,'ok':True,'bubbles':[{'original':'Я!', 'thai':'ฉัน!'}]}],'total':1}
        Path('results',job+'.json').write_text(json.dumps(result))
        with patch.object(hanru_job,'publish',side_effect=lambda name,data:files.update({name:data})), patch.object(sys,'argv',['job','publish']):
            hanru_job.main()
        published=files['results/'+job+'.json']
        assert set(published)=={'v','job','iv','data'} and published['v']==2
        assert json.loads(AESGCM(result_key).decrypt(base64.b64decode(published['iv']),base64.b64decode(published['data']),job.encode()))==result
        assert not Path(job+'.private.json').exists() and not Path('results',job+'.json').exists()
        try:
            AESGCM(os.urandom(32)).decrypt(base64.b64decode(published['iv']),base64.b64decode(published['data']),job.encode())
            raise AssertionError('wrong key decrypted')
        except InvalidTag:
            pass
    print('PASS: encrypted inputs, fail-closed publication, encrypted results, wrong-key rejection, no plaintext publication')

if __name__=='__main__': main()
