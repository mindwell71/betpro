"""The game page's API. Players authenticate with their session token."""
from __future__ import annotations

from datetime import timedelta

from django.db import connection
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from . import auth, chat, services, wallet
from .models import Bet, GameSettings, Round


class PlayerThrottle(SimpleRateThrottle):
    def get_cache_key(self, request, view):
        return f'{self.scope}:{request.user.id}' if isinstance(request.user, auth.Player) else None


class BalanceThrottle(PlayerThrottle):
    scope = 'balance'


class PlayThrottle(PlayerThrottle):
    scope = 'play'


def _refused(exc: Exception) -> Response:
    return Response({'detail': str(exc)}, status=status.HTTP_409_CONFLICT)


class SessionView(APIView):
    """POST /api/session/ {code}: swap a launch code for a session token (works once)."""
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        token = auth.exchange_code(str(request.data.get('code') or ''))
        if token is None:
            return Response({'detail': 'This link has expired. Open the game again.'}, status=status.HTTP_401_UNAUTHORIZED)
        return Response({'token': token}, status=status.HTTP_201_CREATED)


class StateView(APIView):
    """GET /api/state/: rules, the current round and its bets, recent crash points,
    the server time and the player's own bets. Never calls the host."""
    permission_classes = [AllowAny]

    def get(self, request):
        rnd = Round.objects.order_by('-id').first()
        bets = list(rnd.bets.filter(status__in=services.VISIBLE).order_by('-stake')) if rnd else []
        player = request.user if isinstance(request.user, auth.Player) else None
        return Response({
            'settings': services.settings_payload(GameSettings.load()),
            'round': services.round_payload(rnd) if rnd else None,
            'server_time': services.iso(timezone.now()),
            'history': services.history(),
            'bets': [services.bet_payload(b) for b in bets],
            'my_bets': [services.bet_payload(b, mine=True) for b in bets if player and b.player_id == player.id],
        })


class BalanceView(APIView):
    throttle_classes = [BalanceThrottle]

    def get(self, request):
        return Response({'balance': wallet.balance(request.user.id)})


class BetView(APIView):
    """POST /api/bets/ {stake, slot, auto_cashout?}"""
    throttle_classes = [PlayThrottle]

    def post(self, request):
        try:
            bet, balance = services.place_bet(player=request.user, stake=request.data.get('stake'), slot=request.data.get('slot', 1),
                                              auto_cashout=request.data.get('auto_cashout'))
        except services.GameError as exc:
            return _refused(exc)
        return Response({'bet': services.bet_payload(bet, mine=True), 'balance': balance}, status=status.HTTP_201_CREATED)


class BetActionView(APIView):
    """POST /api/bets/<id>/cashout/ and /api/bets/<id>/cancel/"""
    throttle_classes = [PlayThrottle]
    action = 'cashout'

    def post(self, request, pk: int):
        now = timezone.now()        # the moment the request arrived decides the multiplier
        fn = services.cash_out if self.action == 'cashout' else services.cancel_bet
        try:
            bet, tx = fn(player_id=request.user.id, bet_id=pk, now=now)
        except services.GameError as exc:
            return _refused(exc)
        # Settled and committed. Try to move the money now; the dispatcher retries if this fails.
        sent = wallet.deliver(tx.pk)
        return Response({'bet': services.bet_payload(bet, mine=True), 'balance': sent[1] if sent else None})


class MyBetsView(APIView):
    def get(self, request):
        bets = Bet.objects.filter(player_id=request.user.id, status__in=(*services.VISIBLE, Bet.Status.REFUNDED)).select_related('round')[:50]
        return Response({'results': [
            {**services.bet_payload(b, mine=True), 'created_at': services.iso(b.created_at),
             'crash_point': str(b.round.crash_point) if b.round.status == Round.Status.CRASHED else None} for b in bets]})


class PreviousRoundView(APIView):
    """GET /api/rounds/previous/: the last finished round and its bets (the Previous tab)."""
    permission_classes = [AllowAny]

    def get(self, request):
        rnd = Round.objects.filter(status=Round.Status.CRASHED).order_by('-id').first()
        if rnd is None:
            return Response({'round': None, 'bets': []})
        bets = rnd.bets.filter(status__in=services.SETTLED).order_by('-payout', '-stake')[:150]
        return Response({'round': {'id': rnd.id, 'crash_point': str(rnd.crash_point)}, 'bets': [services.bet_payload(b) for b in bets]})


class TopWinsView(APIView):
    """GET /api/top/?period=day|month|year&by=win|x: the biggest wins (the Top tab)."""
    permission_classes = [AllowAny]

    def get(self, request):
        days = {'day': 1, 'month': 30, 'year': 365}.get(request.query_params.get('period') or 'day', 1)
        order = '-cashout_multiplier' if request.query_params.get('by') == 'x' else '-payout'
        since = timezone.now() - timedelta(days=days)
        bets = (Bet.objects.filter(status=Bet.Status.CASHED, created_at__gte=since).select_related('round')
                .order_by(order, '-id')[:20])
        return Response({'results': [
            {**services.bet_payload(b), 'created_at': services.iso(b.created_at), 'crash_point': str(b.round.crash_point) if b.round.crash_point else None}
            for b in bets]})


class RoundView(APIView):
    """GET /api/rounds/<id>/: a finished round with its revealed seed, so anyone can check it."""
    permission_classes = [AllowAny]

    def get(self, request, pk: int):
        rnd = Round.objects.filter(pk=pk, status=Round.Status.CRASHED).first()
        if rnd is None:
            return Response({'detail': 'Round not found or still in play.'}, status=status.HTTP_404_NOT_FOUND)
        return Response(services.round_payload(rnd))


class ChatView(APIView):
    throttle_classes = [PlayThrottle]

    def get_permissions(self):
        return [AllowAny()] if self.request.method == 'GET' else [IsAuthenticated()]

    def get(self, request):
        enabled = GameSettings.load().chat_enabled
        return Response({'enabled': enabled, 'messages': chat.recent() if enabled else []})

    def post(self, request):
        try:
            msg = chat.post(player=request.user, body=request.data.get('body'))
        except chat.ChatError as exc:
            return _refused(exc)
        return Response({'message': chat.payload(msg)}, status=status.HTTP_201_CREATED)


class HealthView(APIView):
    """GET /api/health/: is the process up and the database reachable?"""
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get(self, request):
        with connection.cursor() as cur:
            cur.execute('SELECT 1')
        return Response({'status': 'ok'})
