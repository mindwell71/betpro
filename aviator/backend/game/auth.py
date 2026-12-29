"""Who is calling: a player with a session token, or the host with a signature."""
from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import BasePermission

from . import signing
from .models import PlayerSession


@dataclass(frozen=True)
class Player:
    id: str
    username: str
    is_authenticated: bool = True


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def create_session(player_id: str, username: str) -> str:
    """A new session; returns the one-time launch code."""
    now = timezone.now()
    code = secrets.token_urlsafe(32)
    PlayerSession.objects.create(
        player_id=player_id, username=username, code_hash=_hash(code),
        code_expires_at=now + timedelta(seconds=settings.LAUNCH_CODE_SECONDS),
        expires_at=now + timedelta(hours=settings.SESSION_HOURS))
    return code


@transaction.atomic
def exchange_code(code: str) -> str | None:
    """Swap a launch code for the session's token (once)."""
    session = PlayerSession.objects.select_for_update().filter(
        code_hash=_hash(code), token_hash=None, revoked_at=None, code_expires_at__gt=timezone.now()).first()
    if session is None:
        return None
    token = secrets.token_urlsafe(32)
    session.token_hash = _hash(token)
    session.save(update_fields=['token_hash'])
    return token


def revoke_sessions(player_id: str) -> int:
    return PlayerSession.objects.filter(player_id=player_id, revoked_at=None).update(revoked_at=timezone.now())


class PlayerAuthentication(BaseAuthentication):
    def authenticate_header(self, request):
        return 'Bearer'

    def authenticate(self, request):
        parts = get_authorization_header(request).split()
        if not parts or parts[0].lower() != b'bearer':
            return None
        token = parts[1].decode('latin-1') if len(parts) == 2 else ''
        session = PlayerSession.objects.filter(
            token_hash=_hash(token), revoked_at=None, expires_at__gt=timezone.now()).first()
        if session is None:
            raise AuthenticationFailed('Your session has ended. Open the game again.')
        return Player(session.player_id, session.username), session


class HostSignature(BasePermission):
    message = 'Missing, expired or wrong signature.'

    def has_permission(self, request, view):
        return signing.verify(request._request)
