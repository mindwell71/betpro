"""Aviator, a multiplayer crash game. Everyone flies the same round: bets are
taken during a short countdown, then the multiplier climbs until the round's
pre-committed crash point. A bet pays stake x the multiplier it was cashed out
at; one still riding at the crash loses.

This service holds no player money. Balances live in the host system; every
movement is a WalletTransaction sent to it (wallet.py).
"""
import uuid
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q


class GameSettings(models.Model):
    """Operator settings (one row, edited in the Django admin). Shown to players."""
    enabled = models.BooleanField(default=True)
    display_name = models.CharField(max_length=40, default='Aviator', help_text='The name players see.')
    house_edge_percent = models.DecimalField(
        max_digits=4, decimal_places=2, default=Decimal('3.00'),
        help_text='Used from the next round. Each round publishes the edge it was drawn with.')
    min_bet = models.DecimalField(max_digits=10, decimal_places=2, default=Decimal('0.10'))
    max_bet = models.DecimalField(max_digits=10, decimal_places=2, default=Decimal('100.00'))
    max_win = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal('10000.00'),
                                  help_text='Most one bet can pay; a bet that reaches it is cashed out there.')
    max_multiplier = models.DecimalField(max_digits=10, decimal_places=2, default=Decimal('1000.00'))
    round_stake_limit = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal('5000.00'),
                                            help_text='Total stakes one round accepts.')
    betting_seconds = models.PositiveSmallIntegerField(default=6)
    chat_enabled = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = 'game settings'

    def __str__(self) -> str:
        return 'Game settings'

    @classmethod
    def load(cls) -> 'GameSettings':
        return cls.objects.get_or_create(pk=1)[0]

    def clean(self):
        problems = {}
        if self.house_edge_percent is not None and not Decimal('0') <= self.house_edge_percent <= Decimal('50'):
            problems['house_edge_percent'] = 'Between 0% and 50%.'
        if self.min_bet is not None and self.min_bet <= 0:
            problems['min_bet'] = 'Must be above zero.'
        if None not in (self.min_bet, self.max_bet) and self.max_bet < self.min_bet:
            problems['max_bet'] = 'Must be at least the minimum bet.'
        if None not in (self.max_win, self.max_bet) and self.max_win < self.max_bet:
            problems['max_win'] = 'Must be at least the maximum bet.'
        if self.max_multiplier is not None and self.max_multiplier < 2:
            problems['max_multiplier'] = 'Must be at least 2x.'
        if None not in (self.round_stake_limit, self.max_bet) and self.round_stake_limit < self.max_bet:
            problems['round_stake_limit'] = 'Must be at least the maximum bet.'
        if self.betting_seconds is not None and not 3 <= self.betting_seconds <= 30:
            problems['betting_seconds'] = '3 to 30 seconds.'
        if problems:
            raise ValidationError(problems)


class PlayerSession(models.Model):
    """One launch of the game by the host for one of its players. The launch code
    (in the URL) works once and is exchanged for a token; only hashes are kept."""
    player_id = models.CharField(max_length=64, db_index=True)
    username = models.CharField(max_length=64)
    code_hash = models.CharField(max_length=64, unique=True)
    code_expires_at = models.DateTimeField()
    token_hash = models.CharField(max_length=64, unique=True, null=True, blank=True)
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class Round(models.Model):
    class Status(models.TextChoices):
        BETTING = 'betting', 'Taking bets'
        FLYING = 'flying', 'Flying'
        CRASHED = 'crashed', 'Crashed'

    status = models.CharField(max_length=8, choices=Status.choices, default=Status.BETTING, db_index=True)
    # Secret until the crash; its SHA-256 (seed_hash) is public from the start.
    server_seed = models.CharField(max_length=64)
    seed_hash = models.CharField(max_length=64)
    crash_point = models.DecimalField(max_digits=10, decimal_places=2)
    house_edge_percent = models.DecimalField(max_digits=4, decimal_places=2)
    # The cap the crash point was drawn with, so old rounds still verify after a change.
    max_multiplier = models.DecimalField(max_digits=10, decimal_places=2)
    betting_ends_at = models.DateTimeField()
    started_at = models.DateTimeField(null=True, blank=True)
    crashed_at = models.DateTimeField(null=True, blank=True)
    # Stakes reserved while betting is open; recounted from the bets when the round closes.
    total_stake = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    total_payout = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    bet_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-id']

    def __str__(self) -> str:
        return f'Round {self.id} ({self.status})'


class Bet(models.Model):
    class Status(models.TextChoices):
        PENDING = 'pending', 'Waiting for the stake'
        ACTIVE = 'active', 'Riding'
        CASHED = 'cashed', 'Cashed out'
        LOST = 'lost', 'Lost'
        REFUNDED = 'refunded', 'Refunded'
        DECLINED = 'declined', 'Declined by the host'

    round = models.ForeignKey(Round, on_delete=models.PROTECT, related_name='bets')
    player_id = models.CharField(max_length=64, db_index=True)
    display_name = models.CharField(max_length=20)       # masked, e.g. "t***o"
    slot = models.PositiveSmallIntegerField(default=1)
    stake = models.DecimalField(max_digits=10, decimal_places=2)
    auto_cashout = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    # Where the bet cashes out by itself: its auto cash-out or the max win, fixed when placed.
    target = models.DecimalField(max_digits=16, decimal_places=2)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.PENDING)
    cashout_multiplier = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    payout = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    settled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-id']
        indexes = [models.Index(fields=['round', 'status', 'target']), models.Index(fields=['status', 'created_at'])]
        constraints = [
            # A cancelled or declined bet frees its slot.
            models.UniqueConstraint(fields=['round', 'player_id', 'slot'], name='one_live_bet_per_slot',
                                    condition=~Q(status__in=['refunded', 'declined'])),
        ]

    def __str__(self) -> str:
        return f'{self.stake} on round {self.round_id} ({self.status})'


class WalletTransaction(models.Model):
    """One money movement in the host's wallet. `uuid` is the idempotency key the
    host sees. Credits and rollbacks are written in the same database transaction
    as the bet they settle, then delivered until the host confirms them."""

    class Kind(models.TextChoices):
        DEBIT = 'debit', 'Stake taken'
        CREDIT = 'credit', 'Win paid'
        ROLLBACK = 'rollback', 'Stake returned'

    class Status(models.TextChoices):
        PENDING = 'pending', 'Not confirmed yet'
        DONE = 'done', 'Confirmed by the host'
        DECLINED = 'declined', 'Declined by the host'
        VOIDED = 'voided', 'Outcome unknown, rolled back'

    uuid = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    kind = models.CharField(max_length=8, choices=Kind.choices)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.PENDING)
    bet = models.ForeignKey(Bet, on_delete=models.PROTECT, related_name='transactions')
    player_id = models.CharField(max_length=64, db_index=True)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=8)
    attempts = models.PositiveIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=200, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-id']
        indexes = [models.Index(fields=['next_attempt_at'], name='wallet_tx_due', condition=Q(status='pending'))]
        constraints = [
            models.UniqueConstraint(fields=['bet'], condition=Q(kind='debit'), name='one_debit_per_bet'),
            # The database itself refuses to pay a bet twice, or both pay and refund it.
            models.UniqueConstraint(fields=['bet'], condition=Q(kind__in=['credit', 'rollback']), name='one_settlement_per_bet'),
        ]


class ChatMessage(models.Model):
    class Kind(models.TextChoices):
        CHAT = 'chat', 'Player message'
        WIN = 'win', 'Big win'

    kind = models.CharField(max_length=8, choices=Kind.choices, default=Kind.CHAT)
    player_id = models.CharField(max_length=64, blank=True, default='', db_index=True)
    name = models.CharField(max_length=20)
    body = models.CharField(max_length=200)
    hidden = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-id']


class ChatMute(models.Model):
    player_id = models.CharField(max_length=64, unique=True)
    until = models.DateTimeField()
