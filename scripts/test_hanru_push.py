"""Exercise the real VAPID signer and Web Push encryption without contacting a device."""
import base64
import json
import os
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

    def register_channel(name, channel):
        public = serialization.load_der_public_key(base64.b64decode(channel['key']))
        key, iv = os.urandom(32), os.urandom(12)
        wrapped = public.encrypt(key, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
        receipt.update(done=2, total=3, box={'key': encoded(wrapped), 'iv': encoded(iv),
                       'data': encoded(AESGCM(key).encrypt(iv, json.dumps(secret).encode(), None))})

    def capture_message(session, request, **kwargs):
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


if __name__ == '__main__':
    test_delivery()
    print('PASS: signed completion notification decrypts on the intended test device')
