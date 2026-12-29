#!/usr/bin/env python3
"""Checks that a host's wallet endpoints follow INTEGRATION.md. Run it against a
staging system before going live. Standard library only.

    AVIATOR_HOST_SECRET=... python3 check_host.py https://host.example.com/aviator/wallet <player_id> [currency]

It moves 1.00 out of and back into the player's balance, so use a test player with
at least 2.00. The balance ends where it started if every check passes.
"""
import hashlib
import hmac
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from decimal import Decimal
from urllib.parse import urlsplit


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


opener = urllib.request.build_opener(NoRedirect)
base, player = sys.argv[1].rstrip('/'), sys.argv[2]
currency = sys.argv[3] if len(sys.argv) > 3 else 'USD'
secret = os.environ['AVIATOR_HOST_SECRET'].encode()
failures = 0


def call(action, body, key=secret, age=0):
    url = f'{base}/{action}'
    raw = json.dumps({'player_id': player, 'currency': currency, **body}).encode()
    ts = str(int(time.time()) - age)
    sig = hmac.new(key, f'{ts}.POST.{urlsplit(url).path}.'.encode() + raw, hashlib.sha256).hexdigest()
    req = urllib.request.Request(url, data=raw, headers={
        'Content-Type': 'application/json', 'X-Aviator-Timestamp': ts, 'X-Aviator-Signature': sig})
    try:
        with opener.open(req, timeout=10) as res:
            status, text = res.status, res.read()
    except urllib.error.HTTPError as exc:
        status, text = exc.code, exc.read()
    except OSError as exc:
        sys.exit(f'Cannot reach {url}: {exc}')
    try:
        data = json.loads(text)
    except ValueError:
        data = {}
    return status, data if isinstance(data, dict) else {}


def check(name, passed, detail=''):
    global failures
    failures += not passed
    print(f'{"ok  " if passed else "FAIL"} {name}' + ('' if passed else f'   got: {detail}'))


def ok(answer):
    return answer[0] == 200 and answer[1].get('status') == 'ok'


def balance():
    answer = call('balance', {})
    try:
        return Decimal(str(answer[1]['balance'])) if ok(answer) else sys.exit(f'balance failed: {answer}')
    except (KeyError, ArithmeticError):
        sys.exit(f'balance must return a decimal string: {answer}')


def tx(amount='1.00', debit=None):
    body = {'transaction_id': str(uuid.uuid4()), 'amount': amount, 'round_id': 'check', 'bet_id': 'check'}
    return {**body, 'debit_transaction_id': debit['transaction_id']} if debit else body


start = balance()
if start < 2:
    sys.exit(f'The test player needs at least 2.00, has {start}.')

a = call('debit', tx(), key=b'wrong')
check('a wrong signature is refused', a[0] in (401, 403), a)
a = call('debit', tx(), age=3600)
check('an old timestamp is refused', a[0] in (401, 403), a)
check('refused calls move nothing', balance() == start, balance())

first = tx()
a = call('debit', first)
check('debit takes the stake', ok(a) and balance() == start - 1, a)
a = call('debit', first)
check('the same debit again succeeds without taking twice', ok(a) and balance() == start - 1, (a, balance()))

win = tx(debit=first)
a = call('credit', win)
check('credit pays the win', ok(a) and balance() == start, a)
a = call('credit', win)
check('the same credit again succeeds without paying twice', ok(a) and balance() == start, (a, balance()))

second = tx()
call('debit', second)
back = tx(debit=second)
a = call('rollback', back)
check('rollback returns the stake', ok(a) and balance() == start, (a, balance()))
a = call('rollback', back)
check('the same rollback again succeeds without returning twice', ok(a) and balance() == start, (a, balance()))

late = tx()
a = call('rollback', tx(debit=late))
check('rollback of a debit never seen succeeds and moves nothing', ok(a) and balance() == start, (a, balance()))
a = call('debit', late)
check('that debit arriving afterwards is refused', not ok(a) and balance() == start, (a, balance()))

a = call('debit', tx(f'{start + 1:.2f}'))
check('too large a debit answers 4xx INSUFFICIENT_FUNDS', 400 <= a[0] < 500 and a[1].get('code') == 'INSUFFICIENT_FUNDS', a)
check('the balance ends where it started', balance() == start, balance())

print(f'\n{failures} check(s) failed.' if failures else '\nAll checks passed.')
sys.exit(bool(failures))
