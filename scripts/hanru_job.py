"""Publish a job result or deliver one encrypted Web Push notification."""
import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse


def b64(data):
    return base64.b64decode(data, validate=True)


def api(method, name, data=None):
    url = f"https://api.github.com/repos/{os.environ['GITHUB_REPOSITORY']}/contents/{name}"
    if method == 'GET':
        url += '?ref=results'
    headers = {'Authorization': 'Bearer ' + os.environ['GH_TOKEN'], 'Accept': 'application/vnd.github+json'}
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data else None, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as exc:
        if exc.code == 404 and method == 'GET':
            return None
        raise


def publish(name, obj):
    body = base64.b64encode(json.dumps(obj, ensure_ascii=False).encode()).decode()
    for attempt in range(5):
        old = api('GET', name)
        data = dict(branch='results', message='Hanru job update', content=body)
        if old:
            data['sha'] = old['sha']
        try:
            api('PUT', name, data)
            return
        except urllib.error.HTTPError as exc:
            if exc.code != 409 or attempt == 4:
                raise
            time.sleep(attempt + 1)


def send(job):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from pywebpush import webpush
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public = private.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    publish('channels/' + job + '.json', {'key': base64.b64encode(public).decode()})
    deadline = time.monotonic() + 105 * 60
    while time.monotonic() < deadline:
        row = api('GET', 'results/' + job + '.json')
        if row:
            break
        time.sleep(12)
    else:
        return
    # Large results are served raw by the Contents API. Read the small delivery file instead.
    receipt = api('GET', 'delivery/' + job + '.json')
    if not receipt:
        return
    info = json.loads(b64(receipt['content'].replace('\n', '')))
    box = info['box']
    key = private.decrypt(b64(box['key']), padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
    secret = json.loads(AESGCM(key).decrypt(b64(box['iv']), b64(box['data']), None))
    sub = secret['subscription']
    endpoint = urlparse(sub['endpoint'])
    host = endpoint.hostname or ''
    allowed = host == 'fcm.googleapis.com' or host.endswith(('.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com')) or host == 'push.services.mozilla.com'
    if endpoint.scheme != 'https' or endpoint.port not in (None, 443) or endpoint.username or endpoint.password or not allowed:
        raise ValueError('Unsupported push service')
    d = base64.urlsafe_b64decode(secret['d'] + '==')
    vapid = ec.derive_private_key(int.from_bytes(d, 'big'), ec.SECP256R1())
    pem = vapid.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    import tempfile
    with tempfile.NamedTemporaryFile() as f:
        f.write(pem)
        f.flush()
        webpush(subscription_info=sub, data=json.dumps({'job': job, 'done': info['done'], 'total': info['total'], 'chapter': str(secret.get('chapterId',''))[:128]}),
                vapid_private_key=f.name, vapid_claims={'sub': 'https://chaiyasitpiw-ops.github.io'}, ttl=86400, timeout=15)


def main():
    job = os.environ['JOB_ID']
    if not re.fullmatch('[a-zA-Z0-9_-]{1,76}', job):
        raise ValueError('Invalid job ID')
    if sys.argv[1] == 'notify':
        try:
            send(job)
        except Exception:
            raise SystemExit('Notification delivery failed') from None
        return
    file = Path('results', job + '.json')
    result = json.loads(file.read_text()) if file.exists() else {'job': job, 'pages': [], 'total': len(json.loads(os.environ['IMAGES']))}
    envelope = os.getenv('PUSH_BOX')
    if envelope:
        pages = result['pages']
        publish('delivery/' + job + '.json', {'box': json.loads(envelope), 'done': sum(bool(p.get('ok') and (p.get('bubbles') or p.get('verifiedBlank'))) for p in pages), 'total': result.get('total', len(pages))})
    publish('results/' + job + '.json', result)


if __name__ == '__main__':
    main()
