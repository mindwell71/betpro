from __future__ import annotations

import json
import random
import threading
import time
from datetime import timedelta
from decimal import Decimal as D
from unittest import mock

import requests
from django.core.exceptions import ValidationError
from django.db import IntegrityError, connection, transaction
from django.test import SimpleTestCase, TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import auth, chat, engine, services, signing, wallet
from .models import Bet, ChatMute, GameSettings, PlayerSession, Round, WalletTransaction

ALICE, BOB = auth.Player('p1', 'alice'), auth.Player('p2', 'bob')


class FakeHost:
    """A host wallet that follows the contract, and fails when told to."""

    def __init__(self, **balances):
        self.balances = {k: D(v) for k, v in balances.items()}
        self.done, self.rolled_back = {}, set()
        self.lose_answers = self.down = False
        self.before = lambda name, body: None

    def __call__(self, name, body):
        self.before(name, body)
        if self.down:
            raise wallet.Unknown('down')
        if name != 'balance' and body['transaction_id'] not in self.done:
            amount = D(body['amount'])
            if name == 'debit':
                if body['transaction_id'] in self.rolled_back:
                    raise wallet.Unknown('already rolled back')
                if self.balances[body['player_id']] < amount:
                    raise wallet.Declined(wallet.DECLINES['INSUFFICIENT_FUNDS'])
                self.balances[body['player_id']] -= amount
            elif name == 'credit':
                self.balances[body['player_id']] += amount
            else:
                if body['debit_transaction_id'] in self.done:
                    self.balances[body['player_id']] += self.done[body['debit_transaction_id']]
                self.rolled_back.add(body['debit_transaction_id'])
            self.done[body['transaction_id']] = amount
        if self.lose_answers and name != 'balance':
            raise wallet.Unknown('answer lost')
        return {'status': 'ok', 'balance': str(self.balances[body['player_id']])}


class HostMixin:
    def setUp(self):
        self.host = FakeHost(p1='100', p2='100')
        for target, new in (('game.wallet._call', self.host), ('game.realtime.publish_now', mock.Mock())):
            patcher = mock.patch(target, new)
            patcher.start()
            self.addCleanup(patcher.stop)

    def open(self, crash='3.00'):
        rnd = services.open_round()
        Round.objects.filter(pk=rnd.pk).update(crash_point=D(crash))
        rnd.refresh_from_db()
        return rnd

    def fly(self, rnd):
        return services.start_flight(rnd.id)

    def at(self, rnd, multiplier):
        return rnd.started_at + timedelta(seconds=engine.seconds_to(D(multiplier)) + 0.01)

    def bet(self, player=ALICE, stake='10', **kw):
        return services.place_bet(player=player, stake=stake, **kw)[0]

    def deliver_all(self):
        WalletTransaction.objects.filter(status='pending').exclude(kind='debit').update(next_attempt_at=timezone.now())
        while wallet.deliver():
            pass


class EngineTests(SimpleTestCase):
    def test_original_vector(self):
        # Same seed and round id must give the same crash point as the game this was ported from.
        self.assertEqual(engine.crash_point('a' * 64, 7, D('3'), D('1000')), D('1.34'))

    def test_house_edge_holds_for_any_target(self):
        rnd = random.Random(42)
        crashes = [engine.crash_point(f'{rnd.getrandbits(128):032x}', i, D('3'), D('1000')) for i in range(40000)]
        for target in (D('1.5'), D('2'), D('5')):
            rtp = sum(float(target) for c in crashes if c >= target) / len(crashes)
            self.assertAlmostEqual(rtp, 0.97, delta=0.03, msg=f'target {target}')


class BettingTests(HostMixin, TestCase):
    def test_bet_takes_the_stake(self):
        rnd = self.open()
        bet, balance = services.place_bet(player=ALICE, stake='10', auto_cashout='1.5')
        self.assertEqual((bet.status, bet.display_name, bet.target, balance), ('active', 'a***e', D('1.50'), '90.00'))
        rnd.refresh_from_db()
        self.assertEqual((rnd.total_stake, rnd.bet_count), (D('10'), 1))

    def test_rules(self):
        self.open()
        for kw in (dict(stake='0.01'), dict(stake='500'), dict(stake='1.005'), dict(stake='NaN'), dict(stake=None),
                   dict(slot=3), dict(slot='1'), dict(auto_cashout='1.00'), dict(auto_cashout='Infinity')):
            with self.assertRaises(services.GameError, msg=kw):
                self.bet(**kw)
        self.bet()
        with self.assertRaisesMessage(services.GameError, 'already have a bet'):
            self.bet()
        self.bet(slot=2)
        self.assertEqual(self.host.balances['p1'], D('80'))

    def test_round_limit_pause_and_closed_window(self):
        rnd = self.open()
        GameSettings.objects.filter(pk=GameSettings.load().pk).update(round_stake_limit=D('100'), max_bet=D('100'))
        self.bet(stake='95')
        with self.assertRaisesMessage(services.GameError, 'round is full'):
            self.bet(BOB)
        with self.assertRaisesMessage(services.GameError, 'closed'):
            self.bet(BOB, stake='1', now=rnd.betting_ends_at)
        GameSettings.objects.update(enabled=False)
        with self.assertRaisesMessage(services.GameError, 'paused'):
            self.bet(BOB, stake='1')

    def test_declined_debit_frees_the_slot_and_sends_nothing(self):
        rnd = self.open()
        self.host.balances['p1'] = D('5')
        with self.assertRaisesMessage(services.GameError, 'Not enough balance'):
            self.bet()
        rnd.refresh_from_db()
        self.assertEqual((rnd.total_stake, rnd.bet_count), (0, 0))
        self.assertFalse(WalletTransaction.objects.filter(kind='rollback').exists())
        self.assertEqual(self.bet(stake='5').status, 'active')

    def test_lost_debit_answer_is_rolled_back(self):
        self.open()
        self.host.lose_answers = True
        with self.assertRaisesMessage(services.GameError, 'couldn’t be confirmed'):
            self.bet()
        self.assertEqual(self.host.balances['p1'], D('90'))      # the host did take it
        self.host.lose_answers = False
        self.deliver_all()
        self.assertEqual(self.host.balances['p1'], D('100'))

    def test_stake_confirmed_after_take_off_is_returned(self):
        rnd = self.open()
        self.host.before = lambda name, body: name == 'debit' and self.fly(rnd)
        with self.assertRaisesMessage(services.GameError, 'started before'):
            self.bet()
        self.deliver_all()
        self.assertEqual(self.host.balances['p1'], D('100'))
        self.assertEqual(services.crash_round(rnd.id).total_stake, 0)

    def test_sweeper_voids_bets_whose_request_died(self):
        self.open()
        self.host.before = mock.Mock(side_effect=KeyboardInterrupt)     # the worker is killed mid-call
        with self.assertRaises(KeyboardInterrupt):
            self.bet()
        self.host.before = lambda name, body: None
        self.assertEqual(services.sweep_pending(), 0)                   # could still be in progress
        self.assertEqual(services.sweep_pending(timezone.now() + timedelta(minutes=1)), 1)
        self.deliver_all()
        self.assertEqual((Bet.objects.get().status, self.host.balances['p1']), ('refunded', D('100')))
        # The host refuses the lost debit if it turns up after its rollback.
        with self.assertRaises(wallet.Unknown):
            wallet.debit(WalletTransaction.objects.get(kind='debit'))
        self.assertEqual(self.host.balances['p1'], D('100'))

    def test_cancel_refunds_and_frees_the_slot(self):
        rnd = self.open()
        bet = self.bet()
        with self.assertRaisesMessage(services.GameError, 'not found'):
            services.cancel_bet(player_id='p2', bet_id=bet.id)
        services.cancel_bet(player_id='p1', bet_id=bet.id)
        self.deliver_all()
        self.assertEqual(self.host.balances['p1'], D('100'))
        again = self.bet()
        self.fly(rnd)
        with self.assertRaisesMessage(services.GameError, 'no longer'):
            services.cancel_bet(player_id='p1', bet_id=again.id)


class FlightTests(HostMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.rnd = self.open()

    def test_cash_out_pays_by_the_server_clock(self):
        bet = self.bet()
        with self.assertRaisesMessage(services.GameError, 'hasn’t started'):
            services.cash_out(player_id='p1', bet_id=bet.id)
        rnd = self.fly(self.rnd)
        with self.assertRaisesMessage(services.GameError, 'not found'):
            services.cash_out(player_id='p2', bet_id=bet.id, now=self.at(rnd, '2'))
        bet, tx = services.cash_out(player_id='p1', bet_id=bet.id, now=self.at(rnd, '2'))
        self.assertEqual((bet.cashout_multiplier, bet.payout), (D('2.00'), D('20.00')))
        with self.assertRaisesMessage(services.GameError, 'Already cashed out'):
            services.cash_out(player_id='p1', bet_id=bet.id, now=self.at(rnd, '2.5'))
        self.deliver_all()
        self.assertEqual(self.host.balances['p1'], D('110'))

    def test_too_late(self):
        bet = self.bet()
        rnd = self.fly(self.rnd)
        with self.assertRaisesMessage(services.GameError, 'Too late'):
            services.cash_out(player_id='p1', bet_id=bet.id, now=self.at(rnd, '3.00'))

    def test_auto_cashouts_and_losses(self):
        self.bet(auto_cashout='1.5')
        self.bet(slot=2, auto_cashout='3.00')
        self.bet(BOB)
        rnd = self.fly(self.rnd)
        self.assertEqual(services.settle_auto_cashouts(rnd, now=self.at(rnd, '1.4')), 0)
        self.assertEqual(services.settle_auto_cashouts(rnd, now=self.at(rnd, '1.6')), 1)
        rnd = services.crash_round(rnd.id)
        self.deliver_all()
        self.assertEqual(self.host.balances, {'p1': D('125'), 'p2': D('90')})
        self.assertEqual((rnd.bet_count, rnd.total_stake, rnd.total_payout), (3, D('30'), D('45')))

    def test_max_win_cashes_out(self):
        GameSettings.objects.filter(pk=1).update(max_win=D('100'))
        self.bet(stake='50')
        rnd = self.fly(self.rnd)
        self.assertEqual(services.settle_auto_cashouts(rnd, now=self.at(rnd, '2.1')), 1)
        self.assertEqual(Bet.objects.get().payout, D('100'))

    def test_recovery_after_a_crash_of_the_service(self):
        self.bet(auto_cashout='2')
        self.bet(BOB)
        self.fly(self.rnd)
        self.assertEqual(services.recover(), 1)
        self.deliver_all()
        self.assertEqual(self.host.balances, {'p1': D('110'), 'p2': D('100')})
        self.rnd.refresh_from_db()
        self.assertEqual((self.rnd.status, self.rnd.total_stake, self.rnd.total_payout), ('crashed', D('10'), D('20')))
        self.assertEqual(services.recover(), 0)

    def test_a_win_is_sent_until_confirmed_and_paid_once(self):
        bet = self.bet()
        rnd = self.fly(self.rnd)
        _, tx = services.cash_out(player_id='p1', bet_id=bet.id, now=self.at(rnd, '2'))
        self.host.lose_answers = True
        self.assertIsNone(wallet.deliver(tx.pk)[1])
        self.assertIsNone(wallet.deliver(tx.pk))                 # backing off
        self.assertEqual(wallet.backlog()['pending'], 1)
        self.host.lose_answers = False
        self.deliver_all()
        tx.refresh_from_db()
        self.assertEqual((tx.status, tx.attempts, self.host.balances['p1']), ('done', 2, D('110')))

    def test_database_refuses_to_pay_and_refund_the_same_bet(self):
        bet = self.bet()
        wallet.queue(bet, 'credit', D('20'))
        for kind in ('credit', 'rollback'):
            with self.assertRaises(IntegrityError), transaction.atomic():
                wallet.queue(bet, kind, D('10'))


class ConcurrencyTests(HostMixin, TransactionTestCase):
    """Real threads and connections against PostgreSQL."""

    def run_threads(self, *fns):
        errors = []

        def run(fn):
            try:
                fn()
            except services.GameError:
                pass
            except Exception as exc:  # noqa: BLE001
                errors.append(exc)
            finally:
                connection.close()
        threads = [threading.Thread(target=run, args=(fn,)) for fn in fns]
        for t in threads:
            t.start()
        for t in threads:
            t.join(20)
        self.assertEqual(errors, [])

    def test_double_taps(self):
        rnd = self.open()
        self.run_threads(*[lambda: self.bet()] * 6)
        self.assertEqual(self.host.balances['p1'], D('90'))
        bet = Bet.objects.get(status='active')
        rnd = self.fly(rnd)
        self.run_threads(*[lambda: services.cash_out(player_id='p1', bet_id=bet.id, now=self.at(rnd, '2'))] * 6)
        self.deliver_all()
        self.assertEqual(self.host.balances['p1'], D('110'))

    def test_cash_outs_racing_the_crash(self):
        # Every bet is either paid or lost, with no deadlock and matching totals.
        for _ in range(5):
            rnd = self.open()
            bets = Bet.objects.bulk_create([
                Bet(round=rnd, player_id=f'x{i}', display_name='x', stake=D('1'), target=D('1000'), status='active') for i in range(40)])
            rnd = self.fly(rnd)
            now = self.at(rnd, '2')
            chunks = [bets[i::8] for i in range(8)]

            def cash(chunk):
                for b in chunk:
                    try:
                        services.cash_out(player_id=b.player_id, bet_id=b.id, now=now)
                    except services.GameError:
                        pass
            self.run_threads(*[lambda c=c: cash(c) for c in chunks], lambda: (time.sleep(0.02), services.crash_round(rnd.id)))
            rnd.refresh_from_db()
            paid = rnd.bets.filter(status='cashed').count()
            self.assertEqual(paid + rnd.bets.filter(status='lost').count(), 40)
            self.assertEqual(rnd.total_payout, D('2') * paid)
            self.assertEqual(WalletTransaction.objects.filter(bet__round=rnd, kind='credit').count(), paid)

    def test_parallel_dispatchers_send_each_win_once(self):
        rnd = self.open()
        for i in range(20):
            self.host.balances[f'x{i}'] = D('0')
            bet = Bet.objects.create(round=rnd, player_id=f'x{i}', display_name='x', stake=D('1'), target=D('9'), status='cashed')
            WalletTransaction.objects.create(bet=bet, kind='debit', status='done', player_id=bet.player_id, amount=1, currency='USD')
            wallet.queue(bet, 'credit', D('2'))
        sent = []
        self.host.before = lambda name, body: sent.append(body['transaction_id'])

        def drain():
            while wallet.deliver():
                pass
        self.run_threads(*[drain] * 5)
        self.assertEqual((len(sent), len(set(sent))), (20, 20))


class HostCallTests(SimpleTestCase):
    """How raw HTTP answers are read."""

    def answer(self, status, content):
        res = requests.Response()
        res.status_code, res._content = status, content if isinstance(content, bytes) else json.dumps(content).encode()
        return mock.patch('requests.Session.post', return_value=res)

    def test_only_an_explicit_ok_confirms(self):
        with self.answer(200, {'status': 'ok', 'balance': '5'}):
            self.assertEqual(wallet.balance('p1'), '5.00')
        for status, content in ((200, b'<html>login</html>'), (200, {}), (200, []), (302, {'status': 'ok'}), (500, {'status': 'ok'}),
                                (500, {'code': 'INSUFFICIENT_FUNDS'}), (404, {'code': 'NOPE'}), (401, {'code': 'BAD_SIGNATURE'})):
            with self.answer(status, content), self.assertRaises(wallet.Unknown, msg=(status, content)):
                wallet._call('debit', {})
        with self.answer(402, {'code': 'INSUFFICIENT_FUNDS'}), self.assertRaises(wallet.Declined):
            wallet._call('debit', {})
        with mock.patch('requests.Session.post', side_effect=requests.Timeout), self.assertRaises(wallet.Unknown):
            wallet._call('debit', {})


class ApiTests(HostMixin, TestCase):
    def host_call(self, method, path, body=None, **headers):
        raw = json.dumps(body).encode() if body is not None else b''
        signed = {**signing.headers(method, path, raw), **headers}
        extra = {f'HTTP_{k.upper().replace("-", "_")}': v for k, v in signed.items()}
        return APIClient().generic(method, path, raw, content_type='application/json', **extra)

    def launch(self, player_id='p1', username='alice'):
        res = self.host_call('POST', '/host/v1/sessions/', {'player_id': player_id, 'username': username})
        self.assertEqual(res.status_code, 201)
        return res.data['launch_url'].split('#code=')[1]

    def client_for(self, code):
        client = APIClient()
        res = client.post('/api/session/', {'code': code}, format='json')
        client.credentials(HTTP_AUTHORIZATION=f'Bearer {res.data["token"]}')
        return client

    def test_launch_play_and_reconcile(self):
        rnd = self.open()
        client = self.client_for(self.launch())
        self.assertEqual(client.get('/api/balance/').data['balance'], '100.00')
        res = client.post('/api/bets/', {'stake': '10', 'slot': 1}, format='json')
        self.assertEqual((res.status_code, res.data['balance']), (201, '90.00'))
        self.fly(rnd)
        Round.objects.filter(pk=rnd.pk).update(started_at=timezone.now() - timedelta(seconds=5))
        with self.captureOnCommitCallbacks(execute=True):
            res = client.post(f'/api/bets/{res.data["bet"]["id"]}/cashout/')
        self.assertEqual(res.data['bet']['status'], 'cashed')
        self.assertGreater(D(res.data['balance']), D('105'))
        services.crash_round(rnd.id)
        page = self.host_call('GET', '/host/v1/transactions/?after=0&limit=1').data
        self.assertEqual([t['kind'] for t in page['results']], ['debit'])
        rest = self.host_call('GET', f'/host/v1/transactions/?after={page["next_after"]}').data
        self.assertEqual([(t['kind'], t['status']) for t in rest['results']], [('credit', 'done')])
        self.assertEqual(self.host_call('GET', '/host/v1/stats/').data['stake'], '10.00')
        self.assertEqual(self.host_call('GET', '/host/v1/status/').data['wallet'], {'pending': 0, 'stuck': 0, 'oldest_seconds': 0})

    def test_previous_round_and_top_wins(self):
        rnd = self.open()
        client = self.client_for(self.launch())
        res = client.post('/api/bets/', {'stake': '10', 'slot': 1}, format='json')
        self.fly(rnd)
        Round.objects.filter(pk=rnd.pk).update(started_at=timezone.now() - timedelta(seconds=5))
        with self.captureOnCommitCallbacks(execute=True):
            client.post(f'/api/bets/{res.data["bet"]["id"]}/cashout/')
        services.crash_round(rnd.id)
        prev = APIClient().get('/api/rounds/previous/').data
        self.assertEqual(prev['round']['id'], rnd.id)
        self.assertEqual([b['status'] for b in prev['bets']], ['cashed'])
        top = APIClient().get('/api/top/?period=day').data['results']
        self.assertEqual(len(top), 1)
        self.assertGreater(D(top[0]['payout']), D('10'))
        self.assertEqual(APIClient().get('/api/top/?period=month&by=x').status_code, 200)

    def test_host_reads_and_changes_settings(self):
        res = self.host_call('GET', '/host/v1/settings/')
        self.assertEqual((res.status_code, res.data['house_edge_percent']), (200, '3.00'))
        res = self.host_call('PUT', '/host/v1/settings/', {'house_edge_percent': '5.5', 'max_bet': '50', 'display_name': 'Sky Jet'})
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual((res.data['house_edge_percent'], res.data['max_bet'], res.data['display_name']), ('5.50', '50.00', 'Sky Jet'))
        self.assertEqual(GameSettings.load().house_edge_percent, D('5.50'))
        for bad in ({'house_edge_percent': '60'}, {'max_bet': '0.01', 'min_bet': '1'}, {'secret': 1}):
            self.assertEqual(self.host_call('PUT', '/host/v1/settings/', bad).status_code, 400, bad)
        self.assertEqual(GameSettings.load().house_edge_percent, D('5.50'))
        unsigned = APIClient().put('/host/v1/settings/', {'house_edge_percent': '0'}, format='json')
        self.assertEqual(unsigned.status_code, 403)

    def test_signatures(self):
        body = {'player_id': 'p1', 'username': 'alice'}
        old = str(int(time.time()) - 3600)
        raw = json.dumps(body).encode()
        for headers in ({'X-Aviator-Signature': 'bad'}, {'X-Aviator-Signature': 'é'}, {'X-Aviator-Timestamp': 'x'},
                        {'X-Aviator-Timestamp': old, 'X-Aviator-Signature': signing.sign(old, 'POST', '/host/v1/sessions/', raw)}):
            self.assertEqual(self.host_call('POST', '/host/v1/sessions/', body, **headers).status_code, 403, headers)
        # The query is signed too.
        signed = signing.headers('GET', '/host/v1/transactions/?player_id=p1', b'')
        self.assertEqual(self.host_call('GET', '/host/v1/transactions/?player_id=p2', **signed).status_code, 403)

    def test_launch_codes_work_once_and_expire(self):
        code = self.launch()
        self.client_for(code)
        self.assertEqual(APIClient().post('/api/session/', {'code': code}, format='json').status_code, 401)
        code = self.launch()
        PlayerSession.objects.update(code_expires_at=timezone.now())
        self.assertEqual(APIClient().post('/api/session/', {'code': code}, format='json').status_code, 401)

    def test_revoked_sessions_cannot_bet(self):
        self.open()
        client = self.client_for(self.launch())
        self.assertEqual(self.host_call('POST', '/host/v1/sessions/revoke/', {'player_id': 'p1'}).data['revoked'], 1)
        self.assertEqual(client.post('/api/bets/', {'stake': '1'}, format='json').status_code, 401)
        self.assertEqual(APIClient().post('/api/bets/', {'stake': '1'}, format='json').status_code, 401)

    def test_seed_and_crash_point_stay_secret_until_the_crash(self):
        rnd = self.open()
        for status in ('betting', 'flying'):
            body = APIClient().get('/api/state/').content.decode()
            self.assertIn(status, body)
            self.assertNotIn(rnd.server_seed, body)
            self.assertIn('"crash_point":null', body)
            self.assertEqual(APIClient().get(f'/api/rounds/{rnd.id}/').status_code, 404)
            self.fly(rnd)
        services.crash_round(rnd.id)
        data = APIClient().get(f'/api/rounds/{rnd.id}/').data
        self.assertEqual(engine.seed_hash(data['server_seed']), data['seed_hash'])

    def test_bad_bodies(self):
        client = self.client_for(self.launch())
        self.assertEqual(client.post('/api/bets/', [1], format='json').status_code, 400)

    def test_chat(self):
        with self.assertRaisesMessage(chat.ChatError, 'first bet'):
            chat.post(player=ALICE, body='hi')
        self.open()
        self.bet()
        self.assertEqual(chat.post(player=ALICE, body=' hi\x00 all ').body, 'hi all')
        for body, why in (('see www.x.com', 'Links'), ('', 'Type'), ('again', 'Slow down')):
            with self.assertRaisesMessage(chat.ChatError, why):
                chat.post(player=ALICE, body=body)
        ChatMute.objects.create(player_id='p1', until=timezone.now() + timedelta(hours=1))
        with self.assertRaisesMessage(chat.ChatError, 'muted'):
            chat.post(player=ALICE, body='hello')

    def test_settings_are_validated(self):
        for field, value in (('house_edge_percent', D('60')), ('max_bet', D('0.01')), ('betting_seconds', 1)):
            with self.assertRaises(ValidationError):
                GameSettings(**{field: value}).full_clean()
