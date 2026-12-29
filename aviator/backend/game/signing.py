"""Request signing, the same in both directions:

    X-Aviator-Timestamp: <unix seconds>
    X-Aviator-Signature: hex(HMAC-SHA256(secret, "<timestamp>.<METHOD>.<path?query>." + raw body))
"""
from __future__ import annotations

import hashlib
import hmac
import time

from django.conf import settings


def sign(timestamp: str, method: str, path: str, body: bytes) -> str:
    message = f'{timestamp}.{method.upper()}.{path}.'.encode() + body
    return hmac.new(settings.HOST_SECRET.encode(), message, hashlib.sha256).hexdigest()


def headers(method: str, path: str, body: bytes) -> dict[str, str]:
    timestamp = str(int(time.time()))
    return {'X-Aviator-Timestamp': timestamp, 'X-Aviator-Signature': sign(timestamp, method, path, body)}


def verify(request) -> bool:
    timestamp = request.headers.get('X-Aviator-Timestamp', '')
    given = request.headers.get('X-Aviator-Signature', '')
    if not (timestamp.isascii() and timestamp.isdigit()) or abs(time.time() - int(timestamp)) > settings.SIGNATURE_MAX_AGE:
        return False
    expected = sign(timestamp, request.method, request.get_full_path(), request.body)
    return hmac.compare_digest(expected.encode(), given.encode())
