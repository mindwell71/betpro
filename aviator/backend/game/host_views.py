"""The host system's API (server to server). Every request must be signed."""
from __future__ import annotations

from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db.models import Count, Sum
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from . import auth, services, wallet
from .models import GameSettings, Round, WalletTransaction


class HostView(APIView):
    authentication_classes: list = []
    permission_classes = [auth.HostSignature]


def _bad(message: str) -> Response:
    return Response({'detail': message}, status=status.HTTP_400_BAD_REQUEST)


class SessionsView(HostView):
    """POST /host/v1/sessions/ {player_id, username}: a one-time URL to open the game."""

    def post(self, request):
        player_id, username = (str(request.data.get(k) or '').strip() for k in ('player_id', 'username'))
        if not 1 <= len(player_id) <= 64 or not 1 <= len(username) <= 64:
            return _bad('player_id and username are required, up to 64 characters each.')
        code = auth.create_session(player_id, username)
        # In the fragment, so the code never reaches access logs or Referer headers.
        return Response({'launch_url': f'{settings.PUBLIC_URL}/#code={code}', 'expires_in': settings.LAUNCH_CODE_SECONDS},
                        status=status.HTTP_201_CREATED)


class RevokeView(HostView):
    """POST /host/v1/sessions/revoke/ {player_id}: end every session of a player (log-out, block)."""

    def post(self, request):
        player_id = str(request.data.get('player_id') or '').strip()
        return Response({'revoked': auth.revoke_sessions(player_id)}) if player_id else _bad('player_id is required.')


class TransactionsView(HostView):
    """GET /host/v1/transactions/?after=<cursor>&limit=&player_id=&status=: oldest first, for reconciliation."""

    def get(self, request):
        q = request.query_params
        try:
            after, limit = int(q.get('after') or 0), min(max(int(q.get('limit') or 200), 1), 1000)
        except ValueError:
            return _bad('after and limit are whole numbers.')
        rows = WalletTransaction.objects.filter(pk__gt=after).select_related('bet').order_by('pk')
        for field in ('player_id', 'status'):
            if q.get(field):
                rows = rows.filter(**{field: q[field]})
        rows = list(rows[:limit])
        return Response({
            'results': [{
                'cursor': t.pk, 'transaction_id': str(t.uuid), 'kind': t.kind, 'status': t.status, 'player_id': t.player_id,
                'amount': str(t.amount), 'currency': t.currency, 'attempts': t.attempts, 'last_error': t.last_error,
                'created_at': services.iso(t.created_at), 'completed_at': services.iso(t.completed_at),
                'bet': {'id': str(t.bet_id), 'round_id': str(t.bet.round_id), 'status': t.bet.status, 'stake': str(t.bet.stake),
                        'cashout_multiplier': str(t.bet.cashout_multiplier) if t.bet.cashout_multiplier else None,
                        'payout': str(t.bet.payout)},
            } for t in rows],
            'next_after': rows[-1].pk if rows else after,
        })


class StatsView(HostView):
    """GET /host/v1/stats/?from=&to= (ISO 8601; default the last 24 hours): takings of finished rounds."""

    def get(self, request):
        now = timezone.now()
        try:
            start, end = (parse_datetime(request.query_params[k]) if k in request.query_params else d
                          for k, d in (('from', now - timedelta(days=1)), ('to', now)))
        except ValueError:
            start = end = None
        if not start or not end or timezone.is_naive(start) or timezone.is_naive(end):
            return _bad('from and to are ISO 8601 times with a UTC offset.')
        t = Round.objects.filter(status=Round.Status.CRASHED, crashed_at__gte=start, crashed_at__lt=end).aggregate(
            rounds=Count('id'), bets=Sum('bet_count'), stake=Sum('total_stake'), payout=Sum('total_payout'))
        stake, payout = t['stake'] or 0, t['payout'] or 0
        return Response({'from': services.iso(start), 'to': services.iso(end), 'currency': settings.CURRENCY,
                         'rounds': t['rounds'], 'bets': t['bets'] or 0, 'stake': f'{stake:.2f}', 'payout': f'{payout:.2f}',
                         'ggr': f'{stake - payout:.2f}'})


class StatusView(HostView):
    """GET /host/v1/status/: for monitoring. Alert on running=false or wallet.stuck > 0."""

    def get(self, request):
        latest = Round.objects.order_by('-id').first()
        # The longest a healthy runner can go without opening a round is one full flight.
        cfg = GameSettings.load()
        longest = services.engine.seconds_to(latest.max_multiplier) + cfg.betting_seconds + 30 if latest else 0
        running = bool(latest and (timezone.now() - latest.created_at).total_seconds() < longest)
        return Response({'enabled': cfg.enabled, 'running': running, 'round_id': latest.id if latest else None, 'wallet': wallet.backlog()})


SETTING_FIELDS = ('enabled', 'display_name', 'house_edge_percent', 'min_bet', 'max_bet', 'max_win', 'max_multiplier',
                  'round_stake_limit', 'betting_seconds', 'chat_enabled')


def _settings_json(cfg: GameSettings) -> dict:
    out = {}
    for f in SETTING_FIELDS:
        v = getattr(cfg, f)
        out[f] = f'{v:.2f}' if isinstance(v, Decimal) else v
    out['updated_at'] = services.iso(cfg.updated_at) if cfg.updated_at else None
    return out


class SettingsView(HostView):
    """GET/PUT /host/v1/settings/: the operator settings (house edge, limits, name), so the host's own
    admin panel can change them. PUT takes any of the fields; the house edge applies from the next round."""

    def get(self, request):
        return Response(_settings_json(GameSettings.load()))

    def put(self, request):
        cfg = GameSettings.load()
        data = request.data if isinstance(request.data, dict) else {}
        unknown = sorted(set(data) - set(SETTING_FIELDS))
        if unknown:
            return _bad(f'Unknown fields: {", ".join(unknown)}.')
        try:
            for f in SETTING_FIELDS:
                if f not in data:
                    continue
                field = GameSettings._meta.get_field(f)
                setattr(cfg, f, field.to_python(data[f]))
            cfg.full_clean()
        except ValidationError as e:
            detail = e.message_dict if hasattr(e, 'message_dict') else {'detail': e.messages}
            return Response({'detail': 'Invalid settings.', 'fields': detail}, status=status.HTTP_400_BAD_REQUEST)
        cfg.save()
        return Response(_settings_json(cfg))
