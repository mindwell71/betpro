import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { MaintenanceService } from '../src/sports-data/maintenance.service';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let adminToken: string;
let betting: BettingService;
let maintenance: MaintenanceService;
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
  maintenance = app.get(MaintenanceService);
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


describe('scheduled clean-up', () => {
  it('marks stale matches postponed and closes their markets; the postponed rule then voids tickets', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json();
    await handle.sql`update events set starts_at = now() - interval '7 hours' where id = ${m.eventId}`;
    await handle.sql`update ticket_selections set event_starts_at = now() - interval '7 hours'`;
    const r = await maintenance.run();
    expect(r.staleMatches).toBe(1);
    const [ev] = await handle.sql`select status from events where id = ${m.eventId}`;
    expect(ev!.status).toBe('postponed');
    expect((await handle.sql`select bool_or(open) as any_open from markets where event_id = ${m.eventId}`)[0]!.any_open).toBe(false);
    await betting.settlePending();
    expect((await req('GET', `/api/v1/tickets/${t.id}`, { token: p.token })).json().status).toBe('void');
  });

  it('freezes live matches with no data for hours: off the site, markets closed', async () => {
    const m = await match();
    await handle.sql`update events set status = 'live', provider_status = '2H', elapsed_minutes = 70, starts_at = now() - interval '5 hours' where id = ${m.eventId}`;
    expect((await req('GET', '/api/v1/matches?status=live')).json().data).toHaveLength(1);
    expect((await maintenance.run()).frozenMatches).toBe(1);
    expect((await req('GET', '/api/v1/matches?status=live')).json().data).toHaveLength(0);
    expect((await req('GET', `/api/v1/matches/${m.eventId}`)).json().locked).toBe(true);
    // Running again changes nothing.
    expect((await maintenance.run()).frozenMatches).toBe(0);
  });

  it('deletes old finished matches, but keeps any match that has tickets', async () => {
    const p = await player('+263771100001');
    const [kept, gone] = [await match('K'), await match('G')];
    await deposit(p.id, 10);
    await place(p.token, [{ selectionId: kept.home.id, odds: 2 }], 5);
    await handle.sql`update events set status = 'finished', starts_at = now() - interval '40 days'`;
    const r = await maintenance.run();
    expect(r.deletedMatches).toBe(1);
    const left = await handle.sql`select id from events`;
    expect(left.map((e) => e.id)).toEqual([kept.eventId]);
    expect((await handle.sql`select count(*)::int as n from markets where event_id = ${gone.eventId}`)[0]!.n).toBe(0);
    expect((await handle.sql`select count(*)::int as n from sync_runs where job = 'cleanup'`)[0]!.n).toBe(1);
  });

  it('a started match with no official result stays pending (never voided by default); staff settle it from official sources', async () => {
    const p = await player('+263771100001');
    const m = await match();
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json();
    await handle.sql`update events set status = 'live', starts_at = now() - interval '4 days' where id = ${m.eventId}`;
    await handle.sql`update ticket_selections set event_starts_at = now() - interval '4 days'`;
    await betting.settlePending();
    const still = (await req('GET', `/api/v1/tickets/${t.id}`, { token: p.token })).json();
    expect(still.status).toBe('open');
    expect(await wallet.balanceCents(p.id)).toBe(500);
    // The stuck match is on the staff list; staff enter the official result for the market.
    const list = (await req('GET', '/api/admin/tickets/staff-markets', { token: adminToken })).json();
    const market = list.data.find((x: { market: string }) => x.market === 'Match result');
    expect(market).toBeTruthy();
    const results = market.selections.map((x: { id: number }) => ({ selectionId: x.id, result: x.id === m.home.id ? 'won' : 'lost' }));
    expect((await req('POST', `/api/admin/tickets/staff-markets/${market.marketId}`, { token: adminToken, body: { results } })).statusCode).toBe(200);
    expect((await req('GET', `/api/v1/tickets/${t.id}`, { token: p.token })).json().status).toBe('won');
    expect(await wallet.balanceCents(p.id)).toBe(1500);
  });

  it('cancels database queries that take too long instead of hanging', async () => {
    const { createDb } = await import('@betpro/db');
    const quick = createDb(TEST_DB, { max: 1, statementTimeoutMs: 200 });
    try {
      await expect(quick.sql`select pg_sleep(2)`).rejects.toThrow(/statement timeout/);
      expect((await quick.sql`select 1 as ok`)[0]!.ok).toBe(1);
    } finally {
      await quick.close();
    }
  });
});
