"""Exercise the real VAPID signer and Web Push encryption without contacting a device."""
import base64
import json
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

import http_ece
import requests
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

import hanru_job


def encoded(value):
    return base64.b64encode(value).decode()


def url_encoded(value):
    return base64.urlsafe_b64encode(value).decode().rstrip('=')


def test_delivery():
    vapid = ec.generate_private_key(ec.SECP256R1())
    device = ec.generate_private_key(ec.SECP256R1())
    auth = os.urandom(16)
    endpoint = 'https://fcm.googleapis.com/fcm/send/fixture'
    receiver = device.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    secret = {'d': url_encoded(vapid.private_numbers().private_value.to_bytes(32, 'big')), 'chapterId': 'chapter',
              'subscription': {'endpoint': endpoint, 'keys': {'p256dh': url_encoded(receiver), 'auth': url_encoded(auth)}}}
    receipt = {}
    messages = []

    def register_channel(name, channel):
        public = serialization.load_der_public_key(base64.b64decode(channel['key']))
        key, iv = os.urandom(32), os.urandom(12)
        wrapped = public.encrypt(key, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
        receipt.update(done=2, total=3, box={'key': encoded(wrapped), 'iv': encoded(iv),
                       'data': encoded(AESGCM(key).encrypt(iv, json.dumps(secret).encode(), None))})

    def capture_message(session, request, **kwargs):
        messages.append(request.url)
        assert request.url == endpoint
        assert request.headers['authorization'].lower().startswith('vapid')
        payload = http_ece.decrypt(request.body, private_key=device, auth_secret=auth, version='aes128gcm')
        assert json.loads(payload) == {'job': 'test', 'chapter': 'chapter', 'done': 2, 'total': 3}
        response = requests.Response()
        response.status_code = 201
        return response

    def read_receipt(method, name):
        return {'content': encoded(json.dumps(receipt).encode())}

    with patch.object(hanru_job, 'publish', register_channel), patch.object(hanru_job, 'api', read_receipt), \
            patch.object(requests.Session, 'send', capture_message):
        hanru_job.send('test')

    # Run the new translation-first protocol across separate workflow invocations.
    files = {}
    def publish(name, data):
        files[name] = data
        if name.startswith('channels/'):
            register_channel(name, data)

    def read_subscription(method, name):
        assert 'results/test.json' in files
        assert name == 'subscriptions/test.json'
        return {'content': encoded(json.dumps(files[name]).encode())}

    with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {
            'JOB_ID':'test', 'NOTIFY':'true', 'RUNNER_TEMP':folder, 'PUSH_BOX':''}), \
            patch.object(hanru_job, 'publish', publish), patch.object(hanru_job, 'api', read_subscription), \
            patch.object(requests.Session, 'send', capture_message), patch.object(sys, 'argv', ['job','prepare']):
        from contextlib import chdir
        with chdir(folder):
            hanru_job.main()
            assert Path('test.pem').exists()
            sys.argv[1] = 'notify'
            with patch.dict(os.environ, {'PUSH_BOX':json.dumps(receipt['box'])}):
                hanru_job.main()
            assert list(files) == ['channels/test.json','subscriptions/test.json']
            assert endpoint not in json.dumps(files)
            Path('results').mkdir()
            Path('results/test.json').write_text(json.dumps({'job':'test','total':3,'pages':[
                {'ok':True,'verifiedBlank':True}, {'ok':False}, {'ok':True,'bubbles':[{'thai':'คำแปล'}]}]}))
            key = os.urandom(32)
            Path('test.private.json').write_text(json.dumps({'resultKey':encoded(key),'total':3}))
            sys.argv[1] = 'publish'
            hanru_job.main()
            box = files['results/test.json']
            assert box['v'] == 2 and 'pages' not in box
            assert 'คำแปล' not in json.dumps(box,ensure_ascii=False)
            private = json.loads(AESGCM(key).decrypt(base64.b64decode(box['iv']),base64.b64decode(box['data']),b'test'))
            assert private['pages'][2]['bubbles'][0]['thai'] == 'คำแปล'
            assert not Path('test.pem').exists()
    assert messages == [endpoint,endpoint]
    with patch.object(hanru_job,'wait_for_file',return_value={'content':encoded(b'{"done":2,"total":4}')}):
        assert hanru_job.group_counts({'done':3,'total':3},[{'id':'j'+'a'*36,'total':4}]) == {
            'done':5, 'total':7, 'chapters':2}


if __name__ == '__main__':
    test_delivery()
    print('PASS: signed completion notification decrypts on the intended test device')
