"""The chat lobby, and the notice that posts each round's best win."""
from __future__ import annotations

import re
from datetime import timedelta
from decimal import Decimal
from typing import Optional

from django.conf import settings
from django.utils import timezone

from . import engine
from .auth import Player
from .models import Bet, ChatMessage, ChatMute, GameSettings, Round
from .realtime import publish

MAX_LENGTH = 160
HISTORY = 60
MIN_GAP_SECONDS = 3
PER_MINUTE = 8
# (multiplier, payout) at or above which a round's best win is announced.
ANNOUNCE_RULES = ((Decimal('5'), Decimal('5')), (Decimal('2'), Decimal('50')))
LINK = re.compile(r'(https?://|www\.|\b[\w-]+\.(com|net|org|io|co|zw|me|app|xyz|bet|link)\b)', re.I)
PHONE = re.compile(r'(\+?\d[\d\s-]{7,}\d)')


class ChatError(ValueError):
    """A message that can't be posted; the text is for the player."""


def payload(m: ChatMessage) -> dict:
    return {'id': m.id, 'kind': m.kind, 'name': m.name, 'body': m.body, 'at': m.created_at.isoformat()}


def recent() -> list[dict]:
    return [payload(m) for m in reversed(ChatMessage.objects.filter(hidden=False)[:HISTORY])]


def _create(**fields) -> ChatMessage:
    msg = ChatMessage.objects.create(**fields)
    publish({'type': 'chat', 'message': payload(msg)})
    return msg


def post(*, player: Player, body) -> ChatMessage:
    now = timezone.now()
    if not GameSettings.load().chat_enabled:
        raise ChatError('Chat is switched off right now.')
    text = re.sub(r'[\s\x00]+', ' ', str(body or '')).strip()
    if not text:
        raise ChatError('Type a message first.')
    if len(text) > MAX_LENGTH:
        raise ChatError(f'Keep it under {MAX_LENGTH} characters.')
    if LINK.search(text) or PHONE.search(text):
        raise ChatError('Links and phone numbers aren’t allowed in chat.')
    if ChatMute.objects.filter(player_id=player.id, until__gt=now).exists():
        raise ChatError('You’re muted in chat for now.')
    if not Bet.objects.filter(player_id=player.id, status__in=['active', 'cashed', 'lost']).exists():
        raise ChatError('Place your first bet to join the chat.')
    times = list(ChatMessage.objects.filter(player_id=player.id, created_at__gte=now - timedelta(minutes=1))
                 .values_list('created_at', flat=True))
    if len(times) >= PER_MINUTE or (times and (now - max(times)).total_seconds() < MIN_GAP_SECONDS):
        raise ChatError('Slow down a little.')
    return _create(player_id=player.id, name=engine.mask_name(player.username), body=text)


def announce_round(rnd: Round) -> Optional[ChatMessage]:
    if not GameSettings.load().chat_enabled:
        return None
    wins = rnd.bets.filter(status=Bet.Status.CASHED).order_by('-payout')
    best = next((b for b in wins if any(b.cashout_multiplier >= x and b.payout >= p for x, p in ANNOUNCE_RULES)), None)
    if best is None:
        return None
    return _create(kind=ChatMessage.Kind.WIN, name='Big win',
                   body=f'{best.display_name} cashed out at {best.cashout_multiplier}x and won {best.payout:,.2f} {settings.CURRENCY}!')
