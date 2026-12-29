"""Delivers credits and rollbacks to the host until it confirms them, and voids
bets whose request died. Any number of these can run at once."""
import logging
import threading
import time

from django.core.management.base import BaseCommand
from django.db import connection

from game import services, wallet

logger = logging.getLogger(__name__)


def forever(step, idle: float) -> None:
    """Run `step` for good; pause when it reports nothing to do."""
    while True:
        try:
            busy = step()
        except Exception:  # noqa: BLE001 (a database blip must not end the deliveries)
            logger.exception('dispatcher step failed')
            connection.close()
            busy = False
        if not busy:
            time.sleep(idle)


class Command(BaseCommand):
    help = 'Deliver wins and refunds to the host wallet.'

    def add_arguments(self, parser):
        parser.add_argument('--workers', type=int, default=4)

    def handle(self, *args, **options):
        for _ in range(max(1, options['workers'])):
            threading.Thread(target=forever, args=(wallet.deliver, 0.25), daemon=True).start()
        forever(services.sweep_pending, 5)
