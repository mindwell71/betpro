"""Frames to everyone watching, through the Erlang engine. Best effort: the game
page falls back to polling, so a failure here never affects a round."""
import json
import logging

import requests
from django.conf import settings
from django.db import transaction

logger = logging.getLogger(__name__)


def publish_now(payload: dict) -> None:
    try:
        requests.post(f'{settings.REALTIME_URL}/publish', data=json.dumps(payload, default=str).encode(),
                      headers={'X-Internal-Token': settings.REALTIME_SECRET}, timeout=1).raise_for_status()
    except requests.RequestException as exc:
        logger.warning('realtime publish failed: %s', type(exc).__name__)


def publish(payload: dict) -> None:
    """Send once the current transaction commits (at once outside one)."""
    transaction.on_commit(lambda: publish_now(payload))
