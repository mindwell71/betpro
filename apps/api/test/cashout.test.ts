import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { CashoutService } from '../src/betting/cashout.service';
import { SettingsService } from '../src/settings/settings.module';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let betting: BettingService;
let settingsSvc: SettingsService;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const rid = () => `req-${Date.now()}-${++seq}`;

async function player(phone: string, referralCode?: string) {
  const res = await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode } });
  const token = res.json().token as string;
  const me = (await req('GET', '/api/v1/me', { token })).json();
  return { token, id: me.id as number };
}

async function deposit(userId: number, usd: number) {
  const res = await req('POST', `/api/admin/players/${userId}/wallet`, { token: adminToken, body: { type: 'deposit', amountUsd: usd, note: 'cash at office', requestId: rid() } });
  expect(res.statusCode).toBe(201);
  return res.json();
}

/** A scheduled match tomorrow with 1X2 (2.00 / 3.00 / 4.00) and Over/Under 2.5 (1.80 / 2.00). */
async function match(name = 'A') {
  const db = handle.db;
  let [sport] = await db.select().from(sports);
  if (!sport) [sport] = await db.insert(sports).values({ slug: 'football', name: 'Football', icon: 'football' }).returning();
  const [c] = await db.insert(competitions).values({ sportId: sport!.id, name: 'League' }).returning();
  const [h, a] = await db.insert(teams).values([{ sportId: sport!.id, name: `${name} Home` }, { sportId: sport!.id, name: `${name} Away` }]).returning();
  const [e] = await db
    .insert(events)
    .values({ sportId: sport!.id, competitionId: c!.id, homeTeamId: h!.id, awayTeamId: a!.id, startsAt: new Date(Date.now() + 86_400_000) })
    .returning();
  const [m1] = await db.insert(markets).values({ eventId: e!.id, key: '1x2', name: 'Match result', isMain: true }).returning();
  const [m2] = await db.insert(markets).values({ eventId: e!.id, key: 'over_under_2_5', name: 'Total goals 2.5' }).returning();
  const sel = await db
    .insert(selections)
    .values([
      { marketId: m1!.id, label: '1', name: 'Home', odds: '2.000', sortOrder: 0 },
      { marketId: m1!.id, label: 'X', name: 'Draw', odds: '3.000', sortOrder: 1 },
      { marketId: m1!.id, label: '2', name: 'Away', odds: '4.000', sortOrder: 2 },
      { marketId: m2!.id, label: 'Over', name: 'Over 2.5', odds: '1.800', sortOrder: 0 },
      { marketId: m2!.id, label: 'Under', name: 'Under 2.5', odds: '2.000', sortOrder: 1 },
    ])
    .returning();
  const by = (label: string) => sel.find((s) => s.label === label)!;
  return { eventId: e!.id, home: by('1'), draw: by('X'), away: by('2'), over: by('Over'), under: by('Under') };
}

async function finish(eventId: number, home: number, away: number) {
  await handle.sql`update events set status = 'finished', home_score = ${home}, away_score = ${away}, regulation_home_score = ${home}, regulation_away_score = ${away} where id = ${eventId}`;
  return betting.settlePending();
}

const place = (token: string, legs: { selectionId: number; odds: number }[], stake: number, clientRequestId = rid()) =>
  req('POST', '/api/v1/tickets', { token, body: { selections: legs, stake, clientRequestId } });

beforeAll(async () => {
  handle = createDb(TEST_DB, { max: 3 });
  await runMigrations(handle.db);
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', LIVE_BET_DELAY_SECONDS: '0.2' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  betting = app.get(BettingService);
  settingsSvc = app.get(SettingsService);
  wallet = app.get(WalletService);
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents,
    phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
});


const quote = async (token: string, id: number) => (await req('GET', `/api/v1/tickets/${id}/cashout`, { token })).json();
const accept = (token: string, id: number, amountCents: number) => req('POST', `/api/v1/tickets/${id}/cashout`, { token, body: { amountCents } });
const setOdds = (selectionId: number, odds: string) => handle.sql`update selections set odds = ${odds} where id = ${selectionId}`;
const goLive = (eventId: number, extra: { minute?: number; status?: string; home?: number; away?: number; goalSecondsAgo?: number | null; staleSeconds?: number } = {}) =>
  handle.sql`update events set status = 'live', provider_status = ${extra.status ?? '2H'}, elapsed_minutes = ${extra.minute ?? 60},
    home_score = ${extra.home ?? 0}, away_score = ${extra.away ?? 0}, starts_at = now() - interval '60 minutes',
    live_odds_updated_at = now() - make_interval(secs => ${extra.staleSeconds ?? 1}),
    score_changed_at = ${extra.goalSecondsAgo == null ? null : new Date(Date.now() - extra.goalSecondsAgo * 1000).toISOString()} where id = ${eventId}`;

async function ticketOn(selectionId: number, odds: number, stake = 10) {
  const p = await player('+263771100001');
  await deposit(p.id, 50);
  const t = (await place(p.token, [{ selectionId, odds }], stake)).json();
  return { p, t };
}

describe('cash out', () => {
  it('offers the value at current odds minus 10%, pays it into the wallet, and the ticket is closed', async () => {
    const m = await match();
    const { p, t } = await ticketOn(m.home.id, 2);
    expect(t.potentialPayoutCents).toBe(2000); // $10 at 2.00 = $20, paid in full
    expect(await quote(p.token, t.id)).toEqual({ available: true, amountCents: 900 }); // 2000 × ½ × 90%
    const listed = (await req('GET', '/api/v1/tickets', { token: p.token })).json().data[0];
    expect(listed.cashout).toEqual({ available: true, amountCents: 900 });

    const before = await wallet.balanceCents(p.id);
    const r = await accept(p.token, t.id, 900);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ amountCents: 900 });
    expect((await wallet.balanceCents(p.id)) - before).toBe(900);
    const done = (await req('GET', `/api/v1/tickets/${t.id}`, { token: p.token })).json();
    expect(done).toMatchObject({ status: 'cashed_out', payoutCents: 900 });
    expect(done.cashout).toBeUndefined();
    expect((await accept(p.token, t.id, 900)).json().reason).toBe('cashout_unavailable');

    // The match ends later: nothing more is paid.
    await finish(m.eventId, 1, 0);
    expect((await wallet.balanceCents(p.id)) - before).toBe(900);
    // It stays cashed out and out of the open list, but still shows how the match finished.
    const after = (await req('GET', `/api/v1/tickets/${t.id}`, { token: p.token })).json();
    expect(after).toMatchObject({ status: 'cashed_out', payoutCents: 900 });
    expect(after.selections[0].result).toBe('won');
    expect((await req('GET', '/api/v1/tickets?status=open', { token: p.token })).json().data).toHaveLength(0);
    expect((await req('GET', '/api/v1/tickets?status=cashed_out', { token: p.token })).json().data.map((x: { id: number }) => x.id)).toEqual([t.id]);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
    const titles = (await req('GET', '/api/v1/notifications', { token: p.token })).json().data.map((n: { title: string }) => n.title);
    expect(titles).toContain(`Ticket #${t.id} cashed out`);
  });

  it('never pays more than the player accepted, and refuses when the offer went down', async () => {
    const m = await match();
    const { p, t } = await ticketOn(m.home.id, 2);
    await setOdds(m.home.id, '3.000'); // the selection drifted: offer falls to 2000 × ⅔ ÷ 2 × 90% = 600
    const worse = await accept(p.token, t.id, 900);
    expect(worse.statusCode).toBe(409);
    expect(worse.json()).toMatchObject({ reason: 'cashout_changed', amountCents: 600 });
    await setOdds(m.home.id, '1.500'); // shortened: offer would be 1200, but the player accepted 900
    const before = await wallet.balanceCents(p.id);
    expect((await accept(p.token, t.id, 900)).json().amountCents).toBe(900);
    expect((await wallet.balanceCents(p.id)) - before).toBe(900);
  });

  it('is refused whenever anything is not normal in a live game', async () => {
    const m = await match();
    const { p, t } = await ticketOn(m.home.id, 2);
    const cases: [Parameters<typeof goLive>[1], string][] = [
      [{ home: 1, goalSecondsAgo: 10 }, 'goal just scored'],
      [{ minute: 88 }, 'late in the match'],
      [{ status: 'ET', minute: 95 }, 'extra time'],
      [{ staleSeconds: 120 }, 'stale feed'],
    ];
    for (const [state, why] of cases) {
      await goLive(m.eventId, state);
      expect(await quote(p.token, t.id), why).toEqual({ available: false, reason: 'Cash out is paused for a moment' });
    }
    await goLive(m.eventId, {});
    await handle.sql`update selections set open = false where id = ${m.home.id}`;
    expect((await quote(p.token, t.id)).available).toBe(false); // suspended
    await handle.sql`update selections set open = true where id = ${m.home.id}`;
    expect((await quote(p.token, t.id)).available).toBe(true); // normal live play
  });

  it('a lost selection means no cash out; a selection already decided as won counts as certain', async () => {
    const [a, b] = [await match('A'), await match('B')];
    const p = await player('+263771100001');
    await deposit(p.id, 50);
    const t = (await place(p.token, [{ selectionId: a.over.id, odds: 1.8 }, { selectionId: b.home.id, odds: 2 }], 10)).json();
    // Match A has 3 goals: "Over 2.5" is already won, so only match B's price matters.
    await goLive(a.eventId, { home: 2, away: 1, goalSecondsAgo: 300 });
    const q = await quote(p.token, t.id);
    expect(q.available).toBe(true);
    expect(q.amountCents).toBe(Math.floor(t.potentialPayoutCents * 0.5 * 0.9));
    // Match A goes the other way for an Under selection on another ticket.
    const t2 = (await place(p.token, [{ selectionId: a.under.id, odds: 2 }], 5, )).json();
    expect(t2.reason).toBe('odds_changed'); // decided markets can't even be bet on
    // Match B's selection loses while A is still being played: no cash out (the ticket is settled as lost).
    await finish(b.eventId, 0, 1);
    expect(await quote(p.token, t.id)).toEqual({ available: false, reason: 'This ticket is already settled' });
    expect((await req('GET', `/api/v1/tickets/${t.id}`, { token: p.token })).json().status).toBe('lost');
  });

  it('free bets cannot be cashed out, and staff can switch cash out off', async () => {
    const m = await match();
    const { p, t } = await ticketOn(m.home.id, 2);
    settingsSvc['overrides'] = { cashoutEnabled: false };
    expect(await quote(p.token, t.id)).toEqual({ available: false, reason: 'Cash out is not available right now' });
    settingsSvc['overrides'] = {};
    await handle.sql`update tickets set free_bet_id = 1 where id = ${t.id}`;
    expect(await quote(p.token, t.id)).toEqual({ available: false, reason: 'Cash out is not available on free bets' });
    const other = await player('+263771100002');
    expect((await req('GET', `/api/v1/tickets/${t.id}/cashout`, { token: other.token })).statusCode).toBe(404);
  });

  it('analytics count cash outs as money paid to players', async () => {
    const m = await match();
    const { p, t } = await ticketOn(m.home.id, 2);
    await accept(p.token, t.id, 900);
    const a = (await req('GET', '/api/admin/analytics?period=today', { token: adminToken })).json();
    expect(a.sportsbook).toMatchObject({ stakesCents: 1000, cashoutsCents: 900, paidToPlayersCents: 900 });
    expect(a.profit.sportsbookProfitCents).toBe(100);
  });
});
