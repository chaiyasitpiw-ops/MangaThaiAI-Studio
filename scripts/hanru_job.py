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


def create_channel(job):
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public = private.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    publish('channels/' + job + '.json', {'key': base64.b64encode(public).decode()})
    return private


def wait_for_file(path, seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        row = api('GET', path)
        if row:
            return row
        time.sleep(8)


def send(job):
    # Support clients from before the translation-first protocol.
    private = create_channel(job)
    if wait_for_file('results/' + job + '.json', 105 * 60):
        receipt = api('GET', 'delivery/' + job + '.json')
        if receipt:
            deliver(job, private, unpack(receipt))


def unpack(row):
    return json.loads(b64(row['content'].replace('\n', '')))


def deliver(job, private, info):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec, padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from pywebpush import webpush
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
        webpush(subscription_info=sub, data=json.dumps({'job': job, 'done': info['done'], 'total': info['total'], **({'chapters': info['chapters']} if 'chapters' in info else {}), 'chapter': str(secret.get('chapterId',''))[:128]}),
                vapid_private_key=f.name, vapid_claims={'sub': 'https://chaiyasitpiw-ops.github.io'}, ttl=86400, timeout=15)


def group_counts(current, group):
    """Only the last dispatch holds a subscription. Earlier jobs may finish in any order."""
    if not group:
        return current
    if len(group) > 19 or any(not re.fullmatch(r'j[0-9a-f-]{36}', item['id']) for item in group):
        raise ValueError('Invalid group')
    total = current['total'] + sum(int(item['total']) for item in group)
    done = current['done']
    deadline = time.monotonic() + 85 * 60
    for item in group:
        receipt = wait_for_file('totals/' + item['id'] + '.json', max(1, deadline - time.monotonic()))
        if receipt:
            done += unpack(receipt)['done']
    return {'done': done, 'total': total, 'chapters': 1 + len(group)}


def main():
    job = os.environ['JOB_ID']
    if not re.fullmatch('[a-zA-Z0-9_-]{1,76}', job):
        raise ValueError('Invalid job ID')
    keyfile = Path(os.getenv('RUNNER_TEMP', '.'), job + '.pem')
    if sys.argv[1] == 'prepare':
        from cryptography.hazmat.primitives import serialization
        private = create_channel(job)
        keyfile.write_bytes(private.private_bytes(serialization.Encoding.PEM,
                            serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        return
    if sys.argv[1] == 'notify' and os.getenv('PUSH_BOX'):
        publish('subscriptions/' + job + '.json', json.loads(os.environ['PUSH_BOX']))
        return
    if sys.argv[1] == 'notify':
        try:
            send(job)
        except Exception:
            raise SystemExit('Notification delivery failed') from None
        return
    file = Path('results', job + '.json')
    result = json.loads(file.read_text()) if file.exists() else {'job': job, 'pages': [], 'total': len(json.loads(os.environ['IMAGES']))}
    pages = result['pages']
    counts = {'done': sum(bool(p.get('ok') and (p.get('bubbles') or p.get('verifiedBlank'))) for p in pages),
              'total': result.get('total', len(pages))}
    if os.getenv('PUSH_BOX'):
        publish('delivery/' + job + '.json', {'box': json.loads(os.environ['PUSH_BOX']), **counts})
    publish('results/' + job + '.json', result)
    publish('totals/' + job + '.json', counts)
    if os.getenv('NOTIFY') == 'true' and keyfile.exists():
        # Keep the private key only on this runner. Even a failed Push leaves a readable result.
        try:
            from cryptography.hazmat.primitives.serialization import load_pem_private_key
            subscription = wait_for_file('subscriptions/' + job + '.json', 300)
            if subscription:
                counts = group_counts(counts, json.loads(os.getenv('JOB_GROUP') or '[]'))
                deliver(job, load_pem_private_key(keyfile.read_bytes(), None),
                        {'box': unpack(subscription), **counts})
        except Exception:
            raise SystemExit('Notification delivery failed') from None
        finally:
            keyfile.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
