"""The host system's wallet, over HTTP. The contract is in INTEGRATION.md.

A call has three outcomes, and mixing them up loses money:
  * confirmed: HTTP 200 with {"status": "ok"};
  * declined: a 4xx with a code from DECLINES. The host moved nothing;
  * unknown: anything else (timeout, 5xx, a proxy's error page). The host may or
    may not have moved the money, so a debit is rolled back, and a credit or
    rollback is sent again until confirmed.
"""
from __future__ import annotations

import json
import logging
import threading
from datetime import timedelta
from decimal import Decimal, InvalidOperation
from typing import Optional
from urllib.parse import urlsplit

import requests
from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from . import signing
from .models import Bet, WalletTransaction

logger = logging.getLogger(__name__)

DECLINES = {
    'INSUFFICIENT_FUNDS': 'Not enough balance.',
    'PLAYER_BLOCKED': 'You can’t place bets right now.',
    'LIMIT_REACHED': 'You’ve reached your betting limit.',
}
LEASE_SECONDS = 30      # a claimed delivery is retried by someone else after this
MAX_BACKOFF = 300
STUCK_ATTEMPTS = 8      # from here on, reported as needing attention

_local = threading.local()


class Declined(Exception):
    """The host refused; nothing moved. str() is for the player."""


class Unknown(Exception):
    """No trustworthy answer from the host."""


def _call(name: str, body: dict) -> dict:
    url = f'{settings.HOST_WALLET_URL}/{name}'
    raw = json.dumps(body, separators=(',', ':')).encode()
    if not hasattr(_local, 'http'):
        _local.http = requests.Session()
    try:
        res = _local.http.post(url, data=raw, timeout=settings.HOST_TIMEOUT, allow_redirects=False, headers={
            'Content-Type': 'application/json', **signing.headers('POST', urlsplit(url).path, raw)})
        data = res.json()
    except (requests.RequestException, ValueError) as exc:
        raise Unknown(type(exc).__name__) from exc
    if not isinstance(data, dict):
        raise Unknown(f'HTTP {res.status_code}, not an object')
    if res.status_code == 200 and data.get('status') == 'ok':
        return data
    code = data.get('code')
    if 400 <= res.status_code < 500 and code in DECLINES:
        raise Declined(DECLINES[code])
    raise Unknown(f'HTTP {res.status_code} {str(code or "")[:60]}'.strip())


def _balance(data: dict) -> Optional[str]:
    try:
        value = Decimal(str(data.get('balance')))
        return f'{value:.2f}' if value.is_finite() else None
    except InvalidOperation:
        return None


def balance(player_id: str) -> Optional[str]:
    """The player's balance, or None when the host can't say."""
    try:
        return _balance(_call('balance', {'player_id': player_id, 'currency': settings.CURRENCY}))
    except (Declined, Unknown):
        return None


def _body(tx: WalletTransaction) -> dict:
    body = {'transaction_id': str(tx.uuid), 'player_id': tx.player_id, 'amount': f'{tx.amount:.2f}',
            'currency': tx.currency, 'round_id': str(tx.bet.round_id), 'bet_id': str(tx.bet_id)}
    if tx.kind != WalletTransaction.Kind.DEBIT:
        debit = WalletTransaction.objects.get(bet_id=tx.bet_id, kind=WalletTransaction.Kind.DEBIT)
        body['debit_transaction_id'] = str(debit.uuid)
    return body


def debit(tx: WalletTransaction) -> Optional[str]:
    """Take the stake; returns the new balance. Raises Declined or Unknown.
    Never retried: an unknown outcome is rolled back instead."""
    return _balance(_call('debit', _body(tx)))


def queue(bet: Bet, kind: str, amount: Decimal) -> WalletTransaction:
    """Record a credit or rollback to deliver. Call inside the transaction that settles the bet."""
    return WalletTransaction.objects.create(
        bet=bet, kind=kind, player_id=bet.player_id, amount=amount, currency=settings.CURRENCY,
        next_attempt_at=timezone.now())


# -- delivery -------------------------------------------------------------------

OUTGOING = Q(kind__in=[WalletTransaction.Kind.CREDIT, WalletTransaction.Kind.ROLLBACK], status=WalletTransaction.Status.PENDING)


def _claim(tx_id: Optional[int] = None) -> Optional[WalletTransaction]:
    """Take one due delivery. No lock is held while the host is being called: the
    lease keeps others off, and the host ignores a repeat if the lease runs out."""
    now = timezone.now()
    with transaction.atomic():
        due = WalletTransaction.objects.select_for_update(skip_locked=True).filter(OUTGOING, next_attempt_at__lte=now)
        if tx_id is not None:
            due = due.filter(pk=tx_id)
        tx = due.order_by('next_attempt_at').first()
        if tx is None:
            return None
        tx.attempts += 1
        tx.next_attempt_at = now + timedelta(seconds=LEASE_SECONDS)
        tx.save(update_fields=['attempts', 'next_attempt_at'])
    return tx


def deliver(tx_id: Optional[int] = None) -> Optional[tuple[WalletTransaction, Optional[str]]]:
    """Send one due credit or rollback (a given one, or the oldest due).
    None when there was nothing to send, else (transaction, new balance if confirmed)."""
    tx = _claim(tx_id)
    if tx is None:
        return None
    try:
        data = _call(tx.kind, _body(tx))
    except (Declined, Unknown) as exc:
        # A host may not decline money it owes: keep sending.
        wait = min(MAX_BACKOFF, 2 ** min(tx.attempts, 10))
        WalletTransaction.objects.filter(OUTGOING, pk=tx.pk).update(
            next_attempt_at=timezone.now() + timedelta(seconds=wait), last_error=str(exc)[:200])
        log = logger.error if tx.attempts >= STUCK_ATTEMPTS else logger.warning
        log('%s %s not confirmed (attempt %s): %s', tx.kind, tx.uuid, tx.attempts, exc)
        return tx, None
    WalletTransaction.objects.filter(pk=tx.pk).update(
        status=WalletTransaction.Status.DONE, completed_at=timezone.now(), next_attempt_at=None, last_error='')
    tx.status = WalletTransaction.Status.DONE
    return tx, _balance(data)


def backlog() -> dict:
    """Money this service still owes the host's players."""
    pending = WalletTransaction.objects.filter(OUTGOING)
    oldest = pending.order_by('created_at').values_list('created_at', flat=True).first()
    return {'pending': pending.count(), 'stuck': pending.filter(attempts__gte=STUCK_ATTEMPTS).count(),
            'oldest_seconds': int((timezone.now() - oldest).total_seconds()) if oldest else 0}
