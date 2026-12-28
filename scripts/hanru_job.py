"""Publish a job result or deliver one encrypted Web Push notification."""
import base64
import json
import os
import random
import re
import sys
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse, parse_qsl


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
            payload = json.load(resp)
    except urllib.error.HTTPError as exc:
        if exc.code == 404 and method == 'GET':
            return None
        raise
    if method == 'GET' and isinstance(payload, dict) and not payload.get('content') and payload.get('git_url'):
        blob_req = urllib.request.Request(payload['git_url'], headers=headers, method='GET')
        with urllib.request.urlopen(blob_req, timeout=30) as blob_resp:
            blob_payload = json.load(blob_resp)
            if isinstance(blob_payload, dict) and blob_payload.get('content'):
                payload = {**payload, 'content': blob_payload['content']}
    return payload


def publish(name, obj):
    body = base64.b64encode(json.dumps(obj, ensure_ascii=False).encode()).decode()
    retryable = (409, 422, 500, 502, 503, 504)
    for attempt in range(10):
        old = api('GET', name)
        data = dict(branch='results', message='Hanru job update', content=body)
        if old:
            data['sha'] = old['sha']
        try:
            api('PUT', name, data)
            return
        except urllib.error.HTTPError as exc:
            if exc.code not in retryable or attempt == 9:
                raise
            time.sleep(min(12.0, (attempt + 1) * random.uniform(0.6, 1.4)))


def create_channel(job):
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public = private.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    publish('channels/' + job + '.json', {'key': base64.b64encode(public).decode()})
    return private


def wait_for_file(path, seconds):
    deadline = time.monotonic() + seconds
    intervals = (10, 15, 20, 30)
    step = 0
    while time.monotonic() < deadline:
        row = api('GET', path)
        if row:
            return row
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        delay = intervals[min(step, len(intervals) - 1)]
        step += 1
        time.sleep(max(0.1, min(delay, remaining)))


def send(job):
    # Support clients from before the translation-first protocol.
    private = create_channel(job)
    if wait_for_file('results/' + job + '.json', 105 * 60):
        receipt = api('GET', 'delivery/' + job + '.json')
        if receipt:
            deliver(job, private, unpack(receipt))


def unpack(row):
    return json.loads(b64(row['content'].replace('\n', '')))


def open_box(private, box):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    key = private.decrypt(b64(box['key']), padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
    return json.loads(AESGCM(key).decrypt(b64(box['iv']), b64(box['data']), None))


def encrypt_result(job, result, key):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if len(key) != 32 or result.get('job') != job:
        raise ValueError('Invalid result key or job')
    iv = os.urandom(12)
    data = AESGCM(key).encrypt(iv, json.dumps(result, ensure_ascii=False).encode(), job.encode())
    return {'v': 2, 'job': job, 'iv': base64.b64encode(iv).decode(), 'data': base64.b64encode(data).decode()}


def shareable_url(value):
    if not isinstance(value, str): return False
    try:
        url = urlparse(value)
        if url.scheme not in ('http','https') or not url.hostname or url.username or url.password:
            return False
        secret = r'^(?:.*(?:token|secret|signature|password|credential)|auth|authorization|sig|key|api[_-]?key|x-amz-.*|x-goog-.*)$'
        return not any(re.match(secret,k,re.I) for k,_ in parse_qsl(url.query)+parse_qsl(url.fragment))
    except ValueError:
        return False


def read_job(job, keyfile):
    from cryptography.hazmat.primitives.serialization import load_pem_private_key
    row = wait_for_file('inputs/' + job + '.json', 600)
    if not row or not keyfile.exists():
        raise ValueError('Encrypted job not received')
    payload = open_box(load_pem_private_key(keyfile.read_bytes(), None), unpack(row))
    if payload.get('job') != job or len(b64(payload['resultKey'])) != 32:
        raise ValueError('Invalid job envelope')
    images = payload['images']
    if not isinstance(images, list) or not images or any(not shareable_url(u) for u in images) or (payload.get('referer') and not shareable_url(payload['referer'])):
        raise ValueError('Invalid image sources')
    return payload


def checked_envelope(value):
    obj = json.loads(value)
    if set(obj) != {'key', 'iv', 'data'} or len(b64(obj['key'])) != 256 or len(b64(obj['iv'])) != 12 or len(b64(obj['data'])) < 16:
        raise ValueError('Invalid encrypted envelope')
    return obj


def deliver(job, private, info):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec, padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from pywebpush import webpush
    secret = open_box(private, info['box'])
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
    repo = os.getenv('GITHUB_REPOSITORY', '')
    owner = repo.split('/')[0] if '/' in repo else ''
    vapid_sub = f'https://{owner}.github.io' if owner else 'https://chaiyasitpiw-ops.github.io'
    with tempfile.NamedTemporaryFile() as f:
        f.write(pem)
        f.flush()
        webpush(subscription_info=sub, data=json.dumps({'job': job, 'done': info['done'], 'total': info['total'], **({'chapters': info['chapters']} if 'chapters' in info else {}), 'chapter': str(secret.get('chapterId',''))[:128]}),
                vapid_private_key=f.name, vapid_claims={'sub': vapid_sub}, ttl=86400, timeout=15)


def group_counts(current, group):
    """Only the last dispatch holds a subscription. Earlier jobs may finish in any order."""
    if not group:
        return current
    if len(group) > 19 or any(not re.fullmatch(r'j[0-9a-f-]{36}', item['id']) for item in group):
        raise ValueError('Invalid group')
    total = current['total'] + sum(int(item['total']) for item in group)
    done = current['done']
    deadline = time.monotonic() + 35 * 60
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
    if sys.argv[1] == 'notify' and os.getenv('JOB_BOX'):
        job_box = checked_envelope(os.environ['JOB_BOX'])
        if os.getenv('PUSH_BOX'):
            publish('subscriptions/' + job + '.json', checked_envelope(os.environ['PUSH_BOX']))
        publish('inputs/' + job + '.json', job_box)
        return
    if sys.argv[1] == 'notify' and os.getenv('PUSH_BOX'):
        publish('subscriptions/' + job + '.json', checked_envelope(os.environ['PUSH_BOX']))
        return
    if sys.argv[1] == 'notify':
        try:
            send(job)
        except Exception:
            raise SystemExit('Notification delivery failed') from None
        return
    jobfile = Path(os.getenv('RUNNER_TEMP', '.'), job + '.private.json')
    if sys.argv[1] == 'translate':
        try:
            payload = read_job(job, keyfile)
            jobfile.write_text(json.dumps({'resultKey':payload['resultKey'],'total':len(payload['images'])}))
            env = dict(os.environ, IMAGES=json.dumps(payload['images']), REFERER=payload.get('referer',''), LANG_KEY=payload.get('lang','en'))
            subprocess.run([sys.executable, 'scripts/translate_chapter.py'], env=env, check=True, timeout=70*60)
        except Exception:
            raise SystemExit('Encrypted translation could not complete') from None
        return
    if sys.argv[1] != 'publish' or not jobfile.exists():
        raise SystemExit('No private result key; refusing to publish')
    meta = json.loads(jobfile.read_text())
    file = Path('results', job + '.json')
    result = json.loads(file.read_text()) if file.exists() else {'job': job, 'pages': [], 'total': meta['total']}
    pages = result['pages']
    counts = {'done': sum(bool(p.get('ok') and (p.get('bubbles') or p.get('verifiedBlank'))) for p in pages),
              'total': result.get('total', len(pages))}
    if os.getenv('PUSH_BOX'):
        publish('delivery/' + job + '.json', {'box': json.loads(os.environ['PUSH_BOX']), **counts})
    publish('results/' + job + '.json', encrypt_result(job, result, b64(meta['resultKey'])))
    jobfile.unlink(missing_ok=True)
    file.unlink(missing_ok=True)
    publish('totals/' + job + '.json', counts)
    if os.getenv('NOTIFY') == 'true' and keyfile.exists():
        # Keep the private key only on this runner. Even if Push fails, the device can decrypt its saved result.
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
    else:
        keyfile.unlink(missing_ok=True)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        raise SystemExit('Hanru private job failed') from None
