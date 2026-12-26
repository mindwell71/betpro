import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { DEFAULT_FRAUD_SETTINGS } from '@betpro/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { PromotionsService } from '../src/promotions/promotions.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let promos: PromotionsService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, opts: { token?: string; body?: unknown; ip?: string } = {}) =>
  app.inject({ method, url, payload: opts.body as object, remoteAddress: opts.ip, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const rid = () => `req-${Date.now()}-${++seq}`;

async function player(phone: string, ip?: string) {
  const e164 = `+263${phone.replace(/^0/, '')}`;
  const res = await req('POST', '/api/v1/auth/register', { body: { phone: e164, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player' }, ip });
  const token = res.json().token as string | undefined;
  const [u] = await handle.sql<{ id: number }[]>`select id from users where phone = ${e164}`;
  return { token: token ?? '', id: u!.id, status: res.statusCode };
}
const deposit = (userId: number, usd: number) =>
  req('POST', `/api/admin/players/${userId}/wallet`, { token: adminToken, body: { type: 'deposit', amountUsd: usd, note: 'cash', requestId: rid() } });
const fraudSettings = (patch: Record<string, unknown>) => req('PUT', '/api/admin/fraud/settings', { token: adminToken, body: { ...DEFAULT_FRAUD_SETTINGS, ...patch } });
const withdraw = (token: string, ecocash: string, amountUsd = 2) =>
  req('POST', '/api/v1/payments/withdrawals', { token, body: { clientRequestId: rid(), fullName: 'Test Player', ecocash, amountUsd, acceptTerms: true } });

async function match() {
  const db = handle.db;
  let [sport] = await db.select().from(sports);
  if (!sport) [sport] = await db.insert(sports).values({ slug: 'football', name: 'Football', icon: 'football' }).returning();
  const [c] = await db.insert(competitions).values({ sportId: sport!.id, name: 'League' }).returning();
  const [h, a] = await db.insert(teams).values([{ sportId: sport!.id, name: `H${++seq}` }, { sportId: sport!.id, name: `A${seq}` }]).returning();
  const [e] = await db.insert(events).values({ sportId: sport!.id, competitionId: c!.id, homeTeamId: h!.id, awayTeamId: a!.id, startsAt: new Date(Date.now() + 86_400_000) }).returning();
  const [m] = await db.insert(markets).values({ eventId: e!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
  const [home] = await db.insert(selections).values({ marketId: m!.id, label: '1', name: 'Home', odds: '2.000' }).returning();
  return home!;
}
const bet = (token: string, selectionId: number, stake = 1) => req('POST', '/api/v1/tickets', { token, body: { selections: [{ selectionId, odds: 2 }], stake, clientRequestId: rid() } });

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', LIVE_BET_DELAY_SECONDS: '0' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  promos = app.get(PromotionsService);
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});
beforeEach(async () => {
  await handle.sql`truncate app_secrets, fraud_alerts, bonus_grants, payments, withdrawals, notifications, app_settings, promotion_grants, free_bets, promotions, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts,
    agent_commissions, referral_clicks, agents, user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
  expect((await fraudSettings({})).statusCode).toBe(200);
});

describe('anti-fraud', () => {
  it('freezes a player whose EcoCash number is already used by another account; staff can clear it', async () => {
    const a = await player('0771000001');
    const b = await player('0771000002');
    await deposit(a.id, 10);
    await deposit(b.id, 10);
    expect((await withdraw(a.token, '0771999999')).statusCode).toBe(201);
    const r = await withdraw(b.token, '0771999999');
    expect(r.statusCode).toBe(403);
    expect(r.json().reason).toBe('account_frozen');

    // Frozen: can still log in and see the account, but cannot bet.
    const me = (await req('GET', '/api/v1/me', { token: b.token })).json();
    expect(me.frozen).toBe(true);
    const sel = await match();
    expect((await bet(b.token, sel.id)).json().reason).toBe('account_frozen');

    const alerts = (await req('GET', '/api/admin/fraud/alerts?status=open', { token: adminToken })).json();
    type A = { userId: number; rule: string };
    const shared = alerts.data.filter((x: A) => x.rule === 'sharedWithdrawalNumber');
    expect(shared).toHaveLength(2); // b frozen, a flagged
    const mine = shared.find((x: A) => x.userId === b.id);
    expect(mine).toMatchObject({ action: 'freeze', frozen: true });
    expect(shared.find((x: A) => x.userId === a.id)).toMatchObject({ action: 'flag', frozen: false });
    // Both also withdrew without betting their deposit: flagged only.
    expect(alerts.data.filter((x: A) => x.rule === 'quickWithdrawal').map((x: { action: string }) => x.action)).toEqual(['flag', 'flag']);

    expect((await req('POST', `/api/admin/fraud/alerts/${mine.id}/clear`, { token: adminToken, body: {} })).statusCode).toBe(200);
    expect((await req('GET', '/api/v1/me', { token: b.token })).json().frozen).toBe(false);
    expect((await bet(b.token, sel.id)).statusCode).toBe(201);
  });

  it('casino and Zoom bets count as staked: no "withdrew without betting" alert after playing the deposit in the casino', async () => {
    const c = await player('0771000009');
    await deposit(c.id, 10);
    // $11 staked in casino games, $1 of it refunded, since the deposit: $10 counts, the whole deposit (the default rule).
    await handle.sql`insert into casino_transactions (provider, txn_id, user_id, operation, amount_cents, currency, status, created_at) values
      ('hzura', 'FQ1', ${c.id}, 'debit', 1100, 'USD', 'applied', now()), ('hzura', 'FQ2', ${c.id}, 'rollback', 100, 'USD', 'applied', now())`;
    expect((await withdraw(c.token, '0771999990')).statusCode).toBe(201);
    const alerts = (await req('GET', '/api/admin/fraud/alerts?status=open', { token: adminToken })).json();
    expect(alerts.data.filter((x: { rule: string; userId: number }) => x.rule === 'quickWithdrawal' && x.userId === c.id)).toHaveLength(0);
  });

  it('confirming fraud suspends the account and signs the player out', async () => {
    const a = await player('0771000003');
    await handle.sql`update users set frozen_at = now() where id = ${a.id}`;
    await handle.sql`insert into fraud_alerts (user_id, rule, action, details, reference) values (${a.id}, 'betVelocity', 'freeze', 'test', 'test-ref')`;
    const [alert] = await handle.sql<{ id: number }[]>`select id from fraud_alerts`;
    await req('POST', `/api/admin/fraud/alerts/${alert!.id}/confirm`, { token: adminToken, body: { note: 'bot' } });
    expect((await req('GET', '/api/v1/me', { token: a.token })).statusCode).toBe(401);
    const [u] = await handle.sql`select status from users where id = ${a.id}`;
    expect(u!.status).toBe('suspended');
  });

  it('freezes a player placing too many tickets per minute', async () => {
    await fraudSettings({ betVelocity: { action: 'freeze', maxTicketsPerMinute: 3 } });
    const a = await player('0771000004');
    await deposit(a.id, 20);
    const sel = await match();
    for (let i = 0; i < 3; i++) expect((await bet(a.token, sel.id)).statusCode).toBe(201);
    expect((await bet(a.token, sel.id)).json().reason).toBe('account_frozen');
    const [u] = await handle.sql`select frozen_at from users where id = ${a.id}`;
    expect(u!.frozen_at).not.toBeNull();
  });

  it('many sign-ups from one network: flagged by default, suspended when staff choose', async () => {
    for (let i = 0; i < 6; i++) expect((await player(`077200000${i}`, '10.0.0.7')).status).toBe(201);
    const flagged = (await req('GET', '/api/admin/fraud/alerts', { token: adminToken })).json();
    expect(flagged.data.every((x: { action: string }) => x.action === 'flag')).toBe(true);
    expect(flagged.data.length).toBeGreaterThan(0);

    await fraudSettings({ multiAccount: { action: 'suspend', maxAccountsPerIp: 2, windowHours: 24 } });
    const r = await player('0772000009', '10.0.0.8');
    expect(r.status).toBe(201);
    await player('0772000010', '10.0.0.8');
    const third = await player('0772000011', '10.0.0.8');
    expect(third.status).toBe(403);
    const [u] = await handle.sql`select status from users where id = ${third.id}`;
    expect(u!.status).toBe('suspended');
  });

  it('staff can freeze and unfreeze by hand (audited)', async () => {
    const a = await player('0771000005');
    await req('POST', `/api/admin/fraud/players/${a.id}/freeze`, { token: adminToken, body: { frozen: true, reason: 'Checking documents' } });
    const p = (await req('GET', `/api/admin/players/${a.id}`, { token: adminToken })).json();
    expect(p).toMatchObject({ frozenReason: 'Checking documents' });
    expect(p.frozenAt).toBeTruthy();
    await req('POST', `/api/admin/fraud/players/${a.id}/freeze`, { token: adminToken, body: { frozen: false } });
    expect((await req('GET', `/api/admin/players/${a.id}`, { token: adminToken })).json().frozenAt).toBeNull();
    const audit = await handle.sql`select action from admin_audit_log where action like 'player.%freeze' order by id`;
    expect(audit.map((r) => r.action)).toEqual(['player.freeze', 'player.unfreeze']);
  });
});

describe('claimable offers', () => {
  const offer = (rules: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    req('POST', '/api/admin/promotions', {
      token: adminToken,
      body: {
        type: 'offer',
        name: 'Weekend offer',
        active: true,
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 86_400_000).toISOString(),
        rules: { reward: 'cash', amountCents: 300, target: 'stakes', targetValue: 500, useBy: new Date(Date.now() + 2 * 86_400_000).toISOString(), ...rules },
        ...extra,
      },
    });

  it('players see progress and claim once the stake target is reached; the reward is taken back at the use-by time', async () => {
    const o = (await offer({})).json();
    expect(o.id).toBeTruthy();
    const a = await player('0773000001');
    await deposit(a.id, 20);
    let list = (await req('GET', '/api/v1/offers', { token: a.token })).json().data;
    expect(list[0]).toMatchObject({ id: o.id, progress: 0, reached: false, canClaim: false, targetText: 'Bet $5.00 in total' });
    expect((await req('POST', `/api/v1/offers/${o.id}/claim`, { token: a.token })).json().reason).toBe('target_not_reached');

    const sel = await match();
    await bet(a.token, sel.id, 5);
    list = (await req('GET', '/api/v1/offers', { token: a.token })).json().data;
    expect(list[0]).toMatchObject({ progress: 500, reached: true, canClaim: true });
    const c = await req('POST', `/api/v1/offers/${o.id}/claim`, { token: a.token });
    expect(c.statusCode).toBe(200);
    expect(c.json()).toMatchObject({ claimed: true, reward: 'cash', amountCents: 300 });
    expect((await req('POST', `/api/v1/offers/${o.id}/claim`, { token: a.token })).json().reason).toBe('already_claimed');
    expect((await req('GET', '/api/v1/offers', { token: a.token })).json().data[0]).toMatchObject({ claimed: true, canClaim: false });

    const [g] = await handle.sql`select remaining_cents, expires_at from bonus_grants where user_id = ${a.id}`;
    expect(Number(g!.remaining_cents)).toBe(300);
    expect(new Date(g!.expires_at).toISOString()).toBe(o.rules.useBy);
  });

  it('cannot be claimed before the start, after the end, or while frozen', async () => {
    const future = (await offer({ target: 'none', targetValue: 0 }, { startsAt: new Date(Date.now() + 3_600_000).toISOString() })).json();
    const a = await player('0773000002');
    expect((await req('GET', '/api/v1/offers', { token: a.token })).json().data).toHaveLength(0);
    expect((await req('POST', `/api/v1/offers/${future.id}/claim`, { token: a.token })).json().reason).toBe('offer_not_started');

    const now = (await offer({ target: 'none', targetValue: 0 })).json();
    await handle.sql`update users set frozen_at = now() where id = ${a.id}`;
    expect((await req('POST', `/api/v1/offers/${now.id}/claim`, { token: a.token })).json().reason).toBe('account_frozen');
    await handle.sql`update users set frozen_at = null where id = ${a.id}`;
    await handle.sql`update promotions set ends_at = now() - interval '1 minute' where id = ${now.id}`;
    expect((await req('POST', `/api/v1/offers/${now.id}/claim`, { token: a.token })).json().reason).toBe('offer_ended');
  });

  it('promo abuse: a second account on the same network is refused when the rule is set to freeze', async () => {
    await fraudSettings({ promoAbuse: { action: 'freeze' } });
    const o = (await offer({ target: 'none', targetValue: 0 })).json();
    const a = await player('0773000003');
    const b = await player('0773000004');
    expect((await req('POST', `/api/v1/offers/${o.id}/claim`, { token: a.token, ip: '10.1.1.1' })).statusCode).toBe(200);
    const r = await req('POST', `/api/v1/offers/${o.id}/claim`, { token: b.token, ip: '10.1.1.1' });
    expect(r.statusCode).toBe(403);
    expect(r.json().reason).toBe('claim_blocked');
  });

  it('admin gives an offer to all players and takes back what was not used', async () => {
    const o = (await offer({ reward: 'free_bet', amountCents: 200, freeBetMinOddsMilli: 1500 })).json();
    const a = await player('0773000005');
    const b = await player('0773000006');
    const frozen = await player('0773000007');
    await handle.sql`update users set frozen_at = now() where id = ${frozen.id}`;

    const give = await req('POST', `/api/admin/promotions/${o.id}/give-all`, { token: adminToken });
    expect(give.json()).toEqual({ players: 2 });
    expect(await promos.lastGiveAll).toBe(2);
    const fbs = await handle.sql`select user_id, status, expires_at from free_bets order by user_id`;
    expect(fbs.map((f) => f.user_id)).toEqual([a.id, b.id]);
    expect(new Date(fbs[0]!.expires_at).toISOString()).toBe(o.rules.useBy);
    // Running it again gives nothing twice.
    await req('POST', `/api/admin/promotions/${o.id}/give-all`, { token: adminToken });
    expect(await promos.lastGiveAll).toBe(0);

    // Player a uses theirs; the take-back only removes b's unused free bet.
    await handle.sql`update free_bets set status = 'used' where user_id = ${a.id}`;
    const back = (await req('POST', `/api/admin/promotions/${o.id}/take-back`, { token: adminToken })).json();
    expect(back).toMatchObject({ freeBets: 1, freeBetCents: 200 });
    const after = await handle.sql`select user_id, status from free_bets order by user_id`;
    expect(after.map((f) => f.status)).toEqual(['used', 'expired']);
  });

  it('take back removes the unused part of cash bonuses', async () => {
    const o = (await offer({ target: 'none', targetValue: 0 })).json();
    const a = await player('0773000008');
    await req('POST', `/api/v1/offers/${o.id}/claim`, { token: a.token });
    const back = (await req('POST', `/api/admin/promotions/${o.id}/take-back`, { token: adminToken })).json();
    expect(back).toMatchObject({ bonuses: 1, bonusCents: 300 });
    const w = (await req('GET', `/api/admin/players/${a.id}/wallet`, { token: adminToken })).json();
    expect(w.bonusBalanceCents ?? 0).toBe(0);
  });
});

describe('who can get it, and promo codes', () => {
  const now = () => Date.now();
  const offerBody = (rules: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    type: 'offer',
    name: 'Targeted offer',
    active: true,
    startsAt: new Date(now() - 60_000).toISOString(),
    endsAt: new Date(now() + 86_400_000).toISOString(),
    rules: { reward: 'cash', amountCents: 200, target: 'none', targetValue: 0, useBy: new Date(now() + 2 * 86_400_000).toISOString(), ...rules },
    ...extra,
  });
  const create = async (rules: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const r = await req('POST', '/api/admin/promotions', { token: adminToken, body: offerBody(rules, extra) });
    expect(r.statusCode, JSON.stringify(r.json())).toBe(201);
    return r.json() as { id: number };
  };
  const redeem = (token: string, code: string) => req('POST', '/api/v1/offers/redeem-code', { token, body: { code } });

  it('an offer for players who deposited and played tickets is only seen and claimed by them', async () => {
    const o = await create({ audience: [{ kind: 'deposited', minCents: 1000, days: 30 }, { kind: 'tickets', min: 2 }] });
    const a = await player('0774000001');
    const b = await player('0774000002');
    await deposit(a.id, 20);
    const sel = await match();
    await bet(a.token, sel.id, 1);
    await bet(a.token, sel.id, 1);
    await deposit(b.id, 5); // too little, and no tickets
    expect((await req('GET', '/api/v1/offers', { token: a.token })).json().data.map((x: { id: number }) => x.id)).toContain(o.id);
    expect((await req('GET', '/api/v1/offers', { token: b.token })).json().data).toEqual([]);
    const no = await req('POST', `/api/v1/offers/${o.id}/claim`, { token: b.token });
    expect(no.statusCode).toBe(403);
    expect(no.json()).toMatchObject({ reason: 'not_eligible' });
    expect(no.json().message).toMatch(/deposited at least \$10\.00 in the last 30 days and played at least 2 tickets/);
    expect((await req('POST', `/api/v1/offers/${o.id}/claim`, { token: a.token })).json()).toMatchObject({ claimed: true });
  });

  it('"give to all" gives only to the players the offer is for', async () => {
    const fresh = await player('0774000011');
    const old = await player('0774000012');
    await handle.sql`update users set created_at = now() - interval '40 days' where id = ${old.id}`;
    const o = await create({ audience: [{ kind: 'registered_within', days: 7 }, { kind: 'no_deposit' }] });
    const size = (await req('POST', '/api/admin/promotions/audience-size', { token: adminToken, body: { audience: [{ kind: 'registered_within', days: 7 }, { kind: 'no_deposit' }] } })).json();
    expect(size.forWho).toBe('Players who registered in the last 7 days and have never deposited');
    expect(size.players).toBeGreaterThanOrEqual(1);
    await req('POST', `/api/admin/promotions/${o.id}/give-all`, { token: adminToken });
    await promos.lastGiveAll;
    const got = (await handle.sql`select user_id from promotion_grants where promotion_id = ${o.id}`).map((r) => Number(r.user_id));
    expect(got).toContain(fresh.id);
    expect(got).not.toContain(old.id);
  });

  it('a deposit bonus only for agent customers skips other players', async () => {
    await req('POST', '/api/admin/promotions', { token: adminToken, body: { type: 'deposit', name: 'Agent welcome', active: true, rules: { reward: 'cash', firstDepositOnly: false, percentBp: 5000, maxBonusCents: 1000, audience: [{ kind: 'agent_customer' }] } } });
    const plain = await player('0774000021');
    await deposit(plain.id, 10);
    expect((await handle.sql`select count(*)::int as n from promotion_grants where user_id = ${plain.id}`)[0]!.n).toBe(0);
    const agentP = await player('0774000022');
    const agent = (await req('POST', '/api/admin/agents', { token: adminToken, body: { phone: '+263774000022', displayName: 'Agent' } })).json();
    const e164 = '+263774000023';
    const res = await req('POST', '/api/v1/auth/register', { body: { phone: e164, password: 'goodpass123', acceptTerms: true, fullName: 'Agent Customer', referralCode: agent.code } });
    expect(res.statusCode).toBe(201);
    const [c] = await handle.sql`select id from users where phone = ${e164}`;
    await deposit(Number(c!.id), 10);
    expect((await handle.sql`select amount_cents from promotion_grants where user_id = ${c!.id}`).map((r) => Number(r.amount_cents))).toEqual([500]);
    expect(agentP.id).toBeTruthy();
  });

  it('promo code: hidden from lists, needs the minimum deposit, one use per player, limited uses, only for who it is for', async () => {
    await create({ code: 'win10', target: 'deposits', targetValue: 500, maxClaims: 2, audience: [{ kind: 'country', codes: ['ZW'] }] }, { name: 'Code WIN10' });
    expect((await req('POST', '/api/admin/promotions', { token: adminToken, body: offerBody({ code: 'WIN10' }) })).json()).toMatchObject({ reason: 'code_taken' });
    const list = (await req('GET', '/api/v1/promotions')).json().data;
    expect(list.map((p: { name: string }) => p.name)).not.toContain('Code WIN10');

    const a = await player('0774000031');
    expect((await req('GET', '/api/v1/offers', { token: a.token })).json().data).toEqual([]);
    expect((await redeem(a.token, 'nope99')).json()).toMatchObject({ reason: 'invalid_code' });
    const early = await redeem(a.token, 'win10');
    expect(early.json()).toMatchObject({ reason: 'target_not_reached' });
    expect(early.json().message).toMatch(/Deposit \$5\.00 in total to use this promo code/);
    await deposit(a.id, 5);
    const ok = await redeem(a.token, ' Win10 ');
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ claimed: true, code: 'WIN10', amountCents: 200 });
    expect((await redeem(a.token, 'WIN10')).json()).toMatchObject({ reason: 'already_claimed' });
    // Once used, the player sees it among their offers.
    expect((await req('GET', '/api/v1/offers', { token: a.token })).json().data[0]).toMatchObject({ code: 'WIN10', claimed: true });

    const b = await player('0774000032');
    await deposit(b.id, 5);
    expect((await redeem(b.token, 'WIN10')).json()).toMatchObject({ claimed: true });
    const c = await player('0774000033');
    await deposit(c.id, 5);
    expect((await redeem(c.token, 'WIN10')).json()).toMatchObject({ reason: 'used_up' });

    // Not for players from other countries.
    await create({ code: 'KENYA5', audience: [{ kind: 'country', codes: ['KE'] }] });
    expect((await redeem(a.token, 'KENYA5')).json()).toMatchObject({ reason: 'not_eligible' });
    // A promo-code offer cannot be claimed by its number.
    const hidden = await create({ code: 'NOID1' });
    expect((await req('POST', `/api/v1/offers/${hidden.id}/claim`, { token: a.token })).statusCode).toBe(404);
  });

  it('wrong promo codes are limited to 10 an hour per player', async () => {
    await player('0774000040'); // ids restart each test: keep this player apart from earlier ones
    const a = await player('0774000041');
    for (let i = 0; i < 10; i++) expect((await redeem(a.token, `BAD${i}X`)).json().reason).toBe('invalid_code');
    expect((await redeem(a.token, 'BAD99X')).statusCode).toBe(429);
  });

  it('refuses conditions that contradict each other', async () => {
    const r = await req('POST', '/api/admin/promotions', { token: adminToken, body: offerBody({ audience: [{ kind: 'no_deposit' }, { kind: 'deposited', minCents: 100 }] }) });
    expect(r.statusCode).toBe(400);
  });
});
