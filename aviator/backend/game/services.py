"""Rounds and bets: placing, cancelling and cashing out, and the round lifecycle
the runner drives (betting -> flying -> crashed).

Cash-outs are decided by the server clock against the round's start time; the
player's browser only asks. The host is never called while a row lock is held.
Lock order is always round, then bet; a cash-out locks only its bet.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Optional

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Count, F, Sum
from django.utils import timezone

from . import engine, wallet
from .auth import Player
from .models import Bet, GameSettings, Round, WalletTransaction
from .realtime import publish

COOLDOWN_SECONDS = 3
HISTORY_SIZE = 40
# A stake still unconfirmed after this long belongs to a request that died.
PENDING_SECONDS = 30
SETTLED = (Bet.Status.CASHED, Bet.Status.LOST)
VISIBLE = (Bet.Status.ACTIVE, *SETTLED)


class GameError(ValueError):
    """A bet or cash-out that can't go through; the message is for the player."""


# -- what players see -------------------------------------------------------------

def iso(dt: Optional[datetime]) -> Optional[str]:
    return dt.isoformat() if dt else None


def round_payload(rnd: Round) -> dict:
    """The crash point and seed appear only once the round has crashed."""
    crashed = rnd.status == Round.Status.CRASHED
    return {
        'id': rnd.id, 'status': rnd.status, 'seed_hash': rnd.seed_hash,
        'betting_ends_at': iso(rnd.betting_ends_at), 'started_at': iso(rnd.started_at), 'crashed_at': iso(rnd.crashed_at),
        'crash_point': str(rnd.crash_point) if crashed else None,
        'server_seed': rnd.server_seed if crashed else None,
        'house_edge_percent': str(rnd.house_edge_percent), 'max_multiplier': str(rnd.max_multiplier),
    }


def bet_payload(bet: Bet, *, mine: bool = False) -> dict:
    data = {
        'id': bet.id, 'round': bet.round_id, 'player': bet.display_name, 'slot': bet.slot,
        'stake': str(bet.stake), 'status': bet.status,
        'cashout_multiplier': str(bet.cashout_multiplier) if bet.cashout_multiplier else None,
        'payout': str(bet.payout),
    }
    if mine:
        data['auto_cashout'] = str(bet.auto_cashout) if bet.auto_cashout else None
    return data


def settings_payload(cfg: GameSettings) -> dict:
    return {
        'enabled': cfg.enabled, 'display_name': cfg.display_name, 'currency': settings.CURRENCY,
        'rtp_percent': str(Decimal('100') - cfg.house_edge_percent),
        'min_bet': str(cfg.min_bet), 'max_bet': str(cfg.max_bet), 'max_win': str(cfg.max_win),
        'max_multiplier': str(cfg.max_multiplier), 'betting_seconds': cfg.betting_seconds,
        'rate': engine.RATE, 'chat_enabled': cfg.chat_enabled, 'host_origins': settings.HOST_ORIGINS,
    }


def history(limit: int = HISTORY_SIZE) -> list[dict]:
    rows = Round.objects.filter(status=Round.Status.CRASHED).values('id', 'crash_point')[:limit]
    return [{'id': r['id'], 'crash_point': str(r['crash_point'])} for r in rows]


# -- placing a bet ----------------------------------------------------------------

def _money(value, field: str) -> Decimal:
    try:
        amount = Decimal(str(value))
        if not amount.is_finite() or amount != amount.quantize(engine.CENT):
            raise InvalidOperation
    except InvalidOperation:
        raise GameError(f'Enter a valid {field}.')
    return amount.quantize(engine.CENT)


@transaction.atomic
def _reserve(player: Player, stake, slot, auto_cashout, now) -> tuple[Bet, WalletTransaction]:
    """Check the rules and hold the slot and the round's stake limit. No money has moved."""
    cfg = GameSettings.load()
    if not cfg.enabled:
        raise GameError('The game is paused right now.')
    if slot not in (1, 2):
        raise GameError('Choose bet 1 or bet 2.')
    stake = _money(stake, 'stake')
    if not cfg.min_bet <= stake <= cfg.max_bet:
        raise GameError(f'Bets are {cfg.min_bet} to {cfg.max_bet} {settings.CURRENCY}.')
    auto = None
    if auto_cashout not in (None, ''):
        auto = _money(auto_cashout, 'auto cash-out')
        if not Decimal('1.01') <= auto <= cfg.max_multiplier:
            raise GameError(f'Auto cash-out must be between 1.01x and {cfg.max_multiplier}x.')

    rnd = Round.objects.select_for_update().filter(status=Round.Status.BETTING).order_by('-id').first()
    if rnd is None or now >= rnd.betting_ends_at:
        raise GameError('Bets for this round are closed. Wait for the next one.')
    if rnd.total_stake + stake > cfg.round_stake_limit:
        raise GameError('This round is full. Try the next one.')
    cap = engine.max_win_multiplier(stake, cfg.max_win)
    try:
        with transaction.atomic():
            bet = Bet.objects.create(
                round=rnd, player_id=player.id, display_name=engine.mask_name(player.username), slot=slot,
                stake=stake, auto_cashout=auto, target=min(auto, cap) if auto else cap)
    except IntegrityError:
        raise GameError('You already have a bet in this slot.')
    Round.objects.filter(pk=rnd.pk).update(total_stake=F('total_stake') + stake, bet_count=F('bet_count') + 1)
    tx = WalletTransaction.objects.create(bet=bet, kind=WalletTransaction.Kind.DEBIT, player_id=player.id,
                                          amount=stake, currency=settings.CURRENCY)
    return bet, tx


def _release(bet: Bet) -> None:
    Round.objects.filter(pk=bet.round_id, status=Round.Status.BETTING).update(
        total_stake=F('total_stake') - bet.stake, bet_count=F('bet_count') - 1)


def _lock(bet_id: int) -> tuple[Round, Bet]:
    """Round first, then bet: the order every caller that needs both must use."""
    round_id = Bet.objects.values_list('round_id', flat=True).get(pk=bet_id)
    rnd = Round.objects.select_for_update().get(pk=round_id)
    return rnd, Bet.objects.select_for_update().get(pk=bet_id)


def _finish_debit(bet_id: int, outcome: str, error: str = '') -> tuple[Bet, bool]:
    """Apply the host's answer to a pending bet: 'done', 'declined' or 'voided'
    (unknown). A stake taken too late to fly, or perhaps taken, is rolled back.
    Returns (bet, whether it is on the round)."""
    now = timezone.now()
    with transaction.atomic():
        rnd, bet = _lock(bet_id)
        WalletTransaction.objects.filter(bet=bet, kind=WalletTransaction.Kind.DEBIT, status=WalletTransaction.Status.PENDING).update(
            status=outcome, completed_at=now, last_error=error[:200])
        if bet.status != Bet.Status.PENDING:
            return bet, False       # the sweeper gave up on it first, and queued the rollback
        if outcome == WalletTransaction.Status.DONE and rnd.status == Round.Status.BETTING:
            bet.status = Bet.Status.ACTIVE
            bet.save(update_fields=['status'])
            publish({'type': 'bet', 'bet': bet_payload(bet)})
            return bet, True
        declined = outcome == WalletTransaction.Status.DECLINED
        bet.status = Bet.Status.DECLINED if declined else Bet.Status.REFUNDED
        bet.settled_at = now
        bet.save(update_fields=['status', 'settled_at'])
        _release(bet)
        if not declined:
            wallet.queue(bet, WalletTransaction.Kind.ROLLBACK, bet.stake)
        return bet, False


def place_bet(*, player: Player, stake, slot: int = 1, auto_cashout=None, now=None) -> tuple[Bet, Optional[str]]:
    """Reserve, ask the host for the stake, then confirm. Returns (bet, new balance)."""
    bet, tx = _reserve(player, stake, slot, auto_cashout, now or timezone.now())
    try:
        balance = wallet.debit(tx)
    except wallet.Declined as exc:
        _finish_debit(bet.id, WalletTransaction.Status.DECLINED, str(exc))
        raise GameError(str(exc))
    except wallet.Unknown as exc:
        _finish_debit(bet.id, WalletTransaction.Status.VOIDED, str(exc))
        raise GameError('Your bet couldn’t be confirmed, so it wasn’t placed. Any stake taken is being returned.')
    bet, placed = _finish_debit(bet.id, WalletTransaction.Status.DONE)
    if not placed:
        raise GameError('The round started before your stake arrived. It is being returned.')
    return bet, balance


def sweep_pending(now=None) -> int:
    """Void bets whose request died between reserving and confirming."""
    cutoff = (now or timezone.now()) - timedelta(seconds=PENDING_SECONDS)
    stale = list(Bet.objects.filter(status=Bet.Status.PENDING, created_at__lt=cutoff).values_list('id', flat=True)[:100])
    for bet_id in stale:
        _finish_debit(bet_id, WalletTransaction.Status.VOIDED, 'no answer recorded')
    return len(stale)


# -- cancelling and cashing out ---------------------------------------------------

def _refund(bet: Bet, now) -> WalletTransaction:
    """Give the stake back (caller holds the bet's lock)."""
    bet.status = Bet.Status.REFUNDED
    bet.settled_at = now
    bet.save(update_fields=['status', 'settled_at'])
    return wallet.queue(bet, WalletTransaction.Kind.ROLLBACK, bet.stake)


def _pay(bet: Bet, multiplier: Decimal, now) -> WalletTransaction:
    """Cash a riding bet out at `multiplier` (caller holds the bet's lock)."""
    bet.status = Bet.Status.CASHED
    bet.cashout_multiplier = multiplier
    bet.payout = (bet.stake * multiplier).quantize(engine.CENT, rounding='ROUND_DOWN')
    bet.settled_at = now
    bet.save(update_fields=['status', 'cashout_multiplier', 'payout', 'settled_at'])
    publish({'type': 'cashout', 'bet': bet_payload(bet)})
    return wallet.queue(bet, WalletTransaction.Kind.CREDIT, bet.payout)


def _own(player_id: str, bet_id: int) -> None:
    if not Bet.objects.filter(pk=bet_id, player_id=player_id).exists():
        raise GameError('Bet not found.')


@transaction.atomic
def cancel_bet(*, player_id: str, bet_id: int, now=None) -> tuple[Bet, WalletTransaction]:
    """Take a bet back while the countdown is still running."""
    now = now or timezone.now()
    _own(player_id, bet_id)
    rnd, bet = _lock(bet_id)
    if bet.status != Bet.Status.ACTIVE or rnd.status != Round.Status.BETTING or now >= rnd.betting_ends_at:
        raise GameError('This bet can no longer be cancelled.')
    tx = _refund(bet, now)
    _release(bet)
    publish({'type': 'cancel', 'bet': bet.id, 'round': rnd.id})
    return bet, tx


@transaction.atomic
def cash_out(*, player_id: str, bet_id: int, now=None) -> tuple[Bet, WalletTransaction]:
    """Cash out at the multiplier the plane is at now, by the server clock. Only the
    bet is locked: a started round's start time and crash point never change."""
    now = now or timezone.now()
    _own(player_id, bet_id)
    bet = Bet.objects.select_for_update().get(pk=bet_id)
    if bet.status == Bet.Status.CASHED:
        raise GameError(f'Already cashed out at {bet.cashout_multiplier}x.')
    if bet.status != Bet.Status.ACTIVE:
        raise GameError('This bet is settled.')
    rnd = Round.objects.get(pk=bet.round_id)
    if rnd.started_at is None:
        raise GameError('The round hasn’t started yet. Cancel the bet instead.')
    multiplier = engine.multiplier_at((now - rnd.started_at).total_seconds())
    if multiplier >= rnd.crash_point:
        raise GameError(f'Too late, the plane flew away at {rnd.crash_point}x.')
    return bet, _pay(bet, min(multiplier, bet.target), now)


# -- round lifecycle (driven by the runner) ---------------------------------------

@transaction.atomic
def open_round(*, now=None) -> Round:
    now = now or timezone.now()
    cfg = GameSettings.load()
    seed = engine.new_seed()
    rnd = Round.objects.create(
        server_seed=seed, seed_hash=engine.seed_hash(seed), crash_point=engine.ONE,
        house_edge_percent=cfg.house_edge_percent, max_multiplier=cfg.max_multiplier,
        betting_ends_at=now + timedelta(seconds=cfg.betting_seconds))
    # Derived from the round id, so it's fixed once the row exists and before any bet.
    rnd.crash_point = engine.crash_point(seed, rnd.id, rnd.house_edge_percent, rnd.max_multiplier)
    rnd.save(update_fields=['crash_point'])
    publish({'type': 'round', 'round': round_payload(rnd), 'server_time': iso(now)})
    return rnd


@transaction.atomic
def start_flight(round_id: int, *, now=None) -> Round:
    rnd = Round.objects.select_for_update().get(pk=round_id)
    if rnd.status == Round.Status.BETTING:
        now = now or timezone.now()     # after the lock, so the flight never starts in the past
        rnd.status = Round.Status.FLYING
        rnd.started_at = now
        rnd.save(update_fields=['status', 'started_at'])
        publish({'type': 'round', 'round': round_payload(rnd), 'server_time': iso(now)})
    return rnd


def settle_auto_cashouts(rnd: Round, *, now=None) -> int:
    """Pay riding bets whose target the plane has passed. Returns how many."""
    now = now or timezone.now()
    reached = min(engine.multiplier_at((now - rnd.started_at).total_seconds()), rnd.crash_point)
    paid = 0
    for bet_id in list(Bet.objects.filter(round=rnd, status=Bet.Status.ACTIVE, target__lte=reached).values_list('id', flat=True)):
        with transaction.atomic():
            bet = Bet.objects.select_for_update().get(pk=bet_id)
            if bet.status == Bet.Status.ACTIVE:
                _pay(bet, bet.target, now)
                paid += 1
    return paid


def _close(rnd: Round, now) -> None:
    """Mark the round crashed, with totals counted from its settled bets."""
    totals = rnd.bets.filter(status__in=SETTLED).aggregate(n=Count('id'), stake=Sum('stake'), payout=Sum('payout'))
    rnd.status = Round.Status.CRASHED
    rnd.started_at = rnd.started_at or now
    rnd.crashed_at = now
    rnd.bet_count, rnd.total_stake, rnd.total_payout = totals['n'], totals['stake'] or 0, totals['payout'] or 0
    rnd.save(update_fields=['status', 'started_at', 'crashed_at', 'bet_count', 'total_stake', 'total_payout'])
    publish({'type': 'crash', 'round': round_payload(rnd), 'server_time': iso(now)})


@transaction.atomic
def crash_round(round_id: int, *, now=None) -> Round:
    """End the flight: targets at or below the crash point pay, every other riding
    bet loses, and the seed is revealed."""
    now = now or timezone.now()
    rnd = Round.objects.select_for_update().get(pk=round_id)
    if rnd.status == Round.Status.CRASHED:
        return rnd
    for bet in Bet.objects.select_for_update().filter(round=rnd, status=Bet.Status.ACTIVE).order_by('id'):
        if bet.target <= rnd.crash_point:
            _pay(bet, bet.target, now)
        else:
            bet.status = Bet.Status.LOST
            bet.settled_at = now
            bet.save(update_fields=['status', 'settled_at'])
    _close(rnd, now)
    return rnd


@transaction.atomic
def recover(*, now=None) -> int:
    """After a restart: a round still taking bets refunds them; one that was flying
    pays the auto cash-outs it would have reached and refunds the rest, since nobody
    could cash out while the game was down. Returns rounds closed."""
    now = now or timezone.now()
    closed = 0
    for rnd in Round.objects.select_for_update().exclude(status=Round.Status.CRASHED).order_by('id'):
        for bet in Bet.objects.select_for_update().filter(round=rnd, status=Bet.Status.ACTIVE).order_by('id'):
            if rnd.status == Round.Status.FLYING and bet.target <= rnd.crash_point:
                _pay(bet, bet.target, now)
            else:
                _refund(bet, now)
        _close(rnd, now)
        closed += 1
    return closed
