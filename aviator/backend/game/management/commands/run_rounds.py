"""The round runner: one long-running process that drives every round.

    betting -> flying (auto cash-outs paid as the plane passes them)
    -> crashed (seed revealed) -> short pause -> next round

A PostgreSQL advisory lock makes sure only one runs; extra copies wait as
standbys. Bets and manual cash-outs don't go through here (the API decides them
from the server clock), so a slow tick never changes who wins.
"""
import logging
import time
from datetime import timedelta

from django.core.management.base import BaseCommand
from django.db import connection
from django.utils import timezone

from game import chat, engine, services
from game.models import GameSettings
from game.realtime import publish_now

logger = logging.getLogger(__name__)

TICK = 0.2
HEARTBEAT = 2.0             # so quiet moments don't make game pages fall back to polling
LOCK_ID = 0x41564941        # "AVIA"


class Command(BaseCommand):
    help = 'Run the Aviator rounds (one active instance; extra ones stand by).'
    lock_pid = None
    last_beat = 0.0

    def hold_lock(self) -> bool:
        """True while this process is the runner. The lock belongs to the database
        connection, so a new connection must win it again."""
        with connection.cursor() as cur:
            cur.execute('SELECT pg_backend_pid()')
            pid = cur.fetchone()[0]
            if pid == self.lock_pid:
                return True
            cur.execute('SELECT pg_try_advisory_lock(%s)', [LOCK_ID])
            if not cur.fetchone()[0]:
                return False
        logger.info('runner active, %s interrupted round(s) closed', services.recover())
        self.lock_pid = pid
        return True

    def beat(self) -> None:
        if time.monotonic() - self.last_beat >= HEARTBEAT:
            self.last_beat = time.monotonic()
            publish_now({'type': 'tick', 'server_time': services.iso(timezone.now())})

    def wait_until(self, moment, each=lambda: None) -> None:
        while (left := (moment - timezone.now()).total_seconds()) > 0:
            each()
            self.beat()
            time.sleep(max(0.0, min(TICK, left)))

    def run_round(self) -> None:
        rnd = services.open_round()
        self.wait_until(rnd.betting_ends_at)
        rnd = services.start_flight(rnd.id)
        self.wait_until(rnd.started_at + timedelta(seconds=engine.seconds_to(rnd.crash_point)),
                        lambda: services.settle_auto_cashouts(rnd))
        rnd = services.crash_round(rnd.id)
        try:
            chat.announce_round(rnd)
        except Exception:  # noqa: BLE001 (chat must never stop the game)
            logger.exception('win announcement failed')
        self.wait_until(timezone.now() + timedelta(seconds=services.COOLDOWN_SECONDS))

    def handle(self, *args, **options):
        while True:
            try:
                if not self.hold_lock():
                    time.sleep(2)
                elif not GameSettings.load().enabled:
                    publish_now({'type': 'paused'})
                    time.sleep(3)
                else:
                    self.run_round()
            except Exception:  # noqa: BLE001 (keep flying: reconnect, recover, start clean)
                logger.exception('round failed')
                self.lock_pid = None
                connection.close()
                time.sleep(2)
