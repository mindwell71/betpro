#!/usr/bin/env python3
"""A stand-in for your system: the four wallet endpoints the game calls, and a page
that launches the game. Standard library only. Use it to try the game and as a
reference for the behaviour INTEGRATION.md asks for.

DEMO ONLY: play money, everyone is the same player, balances are lost on restart.
A real host does each wallet step in one database transaction, with a unique
constraint on transaction_id.
"""
import hashlib
import hmac
import json
import os
import random
import threading
import time
import urllib.request
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SECRET = os.environ['AVIATOR_HOST_SECRET'].encode()
CURRENCY = os.environ.get('AVIATOR_CURRENCY', 'USD')
GAME_API = os.environ.get('GAME_API_URL', 'http://localhost:8090')     # where this server reaches the game
PORT = int(os.environ.get('PORT', '9100'))
# Chance (0 to 1) that an answer is lost after the money has moved, to exercise retries.
CHAOS = float(os.environ.get('MOCK_CHAOS', '0'))

lock = threading.Lock()
balances = {'demo': Decimal('1000.00')}
done = {}               # transaction_id -> (kind, amount): makes every call idempotent
rolled_back = set()     # debit ids that were rolled back, including ones never seen


def sign(timestamp, method, path, body):
    return hmac.new(SECRET, f'{timestamp}.{method}.{path}.'.encode() + body, hashlib.sha256).hexdigest()


def wallet(action, req):
    """Returns (HTTP status, answer)."""
    player = req['player_id']
    if player not in balances:
        return 404, {'code': 'PLAYER_BLOCKED'}
    if req['currency'] != CURRENCY:
        return 400, {'code': 'WRONG_CURRENCY'}
    if action != 'balance' and req['transaction_id'] not in done:
        amount, tx = Decimal(req['amount']), req['transaction_id']
        if action == 'debit':
            if tx in rolled_back:                       # its rollback arrived first
                return 409, {'code': 'ALREADY_ROLLED_BACK'}
            if balances[player] < amount:
                return 402, {'code': 'INSUFFICIENT_FUNDS'}
            balances[player] -= amount
        elif action == 'credit':
            balances[player] += amount
        elif action == 'rollback':
            debit = req['debit_transaction_id']
            if debit in done and debit not in rolled_back:
                balances[player] += done[debit][1]      # give back what was really taken
            rolled_back.add(debit)
        done[tx] = (action, amount)
    return 200, {'status': 'ok', 'balance': f'{balances[player]:.2f}'}


def launch(player):
    path, body = '/host/v1/sessions/', json.dumps({'player_id': player, 'username': player}).encode()
    timestamp = str(int(time.time()))
    req = urllib.request.Request(GAME_API + path, data=body, headers={
        'Content-Type': 'application/json', 'X-Aviator-Timestamp': timestamp,
        'X-Aviator-Signature': sign(timestamp, 'POST', path, body)})
    with urllib.request.urlopen(req, timeout=10) as res:
        return json.load(res)['launch_url']


PAGE = """<!doctype html><title>Demo host</title><meta name=viewport content="width=device-width">
<style>body{margin:0;height:100vh;display:flex;flex-direction:column;background:#222;color:#fff;font:14px system-ui}
p{margin:0;padding:8px 14px}iframe{flex:1;border:0}</style>
<p>Demo host, play money. Balance held here: <b id=b>?</b></p>
<iframe src="%s" allow="autoplay; fullscreen"></iframe>
<script>
const show = () => fetch('/demo-balance').then(r => r.text()).then(t => b.textContent = t);
addEventListener('message', e => { if (e.data?.type === 'aviator:balance-changed') show(); });
show(); setInterval(show, 5000);
</script>"""


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def answer(self, status, body, kind='application/json'):
        raw = json.dumps(body).encode() if kind == 'application/json' else body.encode()
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        timestamp = self.headers.get('X-Aviator-Timestamp', '')
        good = sign(timestamp, 'POST', self.path, body)
        if (not timestamp.isdigit() or abs(time.time() - int(timestamp)) > 300
                or not hmac.compare_digest(good, self.headers.get('X-Aviator-Signature', ''))):
            return self.answer(401, {'code': 'BAD_SIGNATURE'})
        action = self.path.removeprefix('/wallet/')
        if action not in ('balance', 'debit', 'credit', 'rollback'):
            return self.answer(404, {'code': 'NOT_FOUND'})
        with lock:
            status, answer = wallet(action, json.loads(body))
        if action != 'balance' and random.random() < CHAOS:
            return self.answer(502, {'code': 'CHAOS'})
        self.answer(status, answer)

    def do_GET(self):
        if self.path == '/':
            self.answer(200, PAGE % launch('demo'), 'text/html; charset=utf-8')
        elif self.path == '/demo-balance':
            self.answer(200, f'{balances["demo"]:.2f} {CURRENCY}', 'text/plain')
        else:
            self.answer(404, {'code': 'NOT_FOUND'})

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    print(f'Demo host on http://localhost:{PORT}', flush=True)
    ThreadingHTTPServer(('', PORT), Handler).serve_forever()
