import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemorySender, SMS_SENDER } from '../src/sms/sms';
import { hashPassword } from '../src/common/password';
import { SettingsService } from '../src/settings/settings.module';
import { BettingService } from '../src/betting/betting.service';
import { WalletService } from '../src/wallet/wallet.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://betpro:betpro@localhost:5432/betpro_test';
let app: NestFastifyApplication;
let handle: DbHandle;
let sms: MemorySender;
let adminToken: string;
let betting: BettingService;
let wallet: WalletService;
let seq = 0;

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, opts: { token?: string; body?: unknown } = {}) =>
  app.inject({ method, url, payload: opts.body as object, headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {} });
const rid = () => `req-${Date.now()}-${++seq}`;

async function player(phone: string, referralCode?: string) {
  await req('POST', '/api/v1/auth/register', { body: { phone, password: 'goodpass123', acceptTerms: true, fullName: 'Test Player', referralCode } });
  const code = /(\d{6})/.exec(sms.outbox.at(-1)!.text)![1];
  const res = await req('POST', '/api/v1/auth/verify-phone', { body: { phone, code } });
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
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', SMS_PROVIDER: 'memory', SMS_MAX_PER_IP_PER_HOUR: '100000', LIVE_BET_DELAY_SECONDS: '0.2' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  sms = app.get(SMS_SENDER);
  betting = app.get(BettingService);
  wallet = app.get(WalletService);
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

beforeEach(async () => {
  await handle.sql`truncate app_secrets, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents,
    phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  sms.outbox.length = 0;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
  await app.get(SettingsService).refresh(); // settings were reset above; don't wait for the 15 s cache
});


/** A match with all three COMBINED markets: result, total goals 2.5, both teams to score. */
async function fullMatch(name = 'Liverpool') {
  const m = await match(name);
  await handle.sql`update selections set odds = '1.500' where id = ${m.home.id}`;
  await handle.sql`update selections set odds = '4.400' where id = ${m.draw.id}`;
  await handle.sql`update selections set odds = '6.500' where id = ${m.away.id}`;
  await handle.sql`update selections set odds = '1.720' where id = ${m.over.id}`;
  await handle.sql`update selections set odds = '2.100' where id = ${m.under.id}`;
  const [b] = await handle.sql`insert into markets (event_id, key, name) values (${m.eventId}, 'btts', 'Both teams to score') returning id`;
  const [yes, no] = await handle.sql`insert into selections (market_id, label, name, odds, sort_order) values (${b!.id}, 'Yes', 'Yes', '1.850', 0), (${b!.id}, 'No', 'No', '1.950', 1) returning id`;
  return { ...m, yes: yes!.id as number, no: no!.id as number };
}
const quote = async (selectionIds: number[]) => (await req('POST', '/api/v1/betting/combined/quote', { body: { selectionIds } })).json();
const placeCombo = (token: string, body: Record<string, unknown>) => req('POST', '/api/v1/tickets', { token, body: { selections: [], clientRequestId: rid(), ...body } });

describe('COMBINED bets', () => {
  it('quotes one correlation-aware price for picks from the same match', async () => {
    const m = await fullMatch();
    const q = await quote([m.home.id, m.over.id]);
    expect(q).toMatchObject({ ok: true, selections: 2, eventId: m.eventId });
    expect(q.odds).toBeLessThan(1.5 * 1.72); // the picks go together: less than separate bets
    expect(q.odds).toBeGreaterThanOrEqual(1.72);
    expect((await quote([m.home.id, m.over.id, m.yes])).selections).toBe(3);
  });

  it('places a COMBINED selection as ONE unit next to a normal selection, and settles it as one', async () => {
    const [lfc, other] = [await fullMatch('Liverpool'), await match('Other')];
    const p = await player('+263771100001');
    await deposit(p.id, 50);
    const q = await quote([lfc.home.id, lfc.over.id]);
    const r = await placeCombo(p.token, { selections: [{ selectionId: other.home.id, odds: 2 }], combos: [{ selectionIds: [lfc.home.id, lfc.over.id], odds: q.odds }], stake: 10 });
    expect(r.statusCode).toBe(201);
    const t = r.json();
    expect(t.totalOdds).toBeCloseTo(2 * q.odds, 2); // the combo counts once at its own price
    expect(t.selections.filter((l: { comboGroup: number | null }) => l.comboGroup === 1)).toHaveLength(2);
    expect(t.selections[1].comboOdds).toBe(q.odds);

    await finish(other.eventId, 1, 0); // normal selection won
    await finish(lfc.eventId, 2, 1); // Liverpool won with 3 goals: both COMBINED picks won
    const done = (await req('GET', `/api/v1/tickets/${t.id}`, { token: p.token })).json();
    expect(done.status).toBe('won');
    expect(done.grossPayoutCents).toBe(Math.floor(1000 * 2 * q.odds));
  });

  it('a COMBINED selection loses if any of its picks loses', async () => {
    const m = await fullMatch();
    const p = await player('+263771100001');
    await deposit(p.id, 50);
    const q = await quote([m.home.id, m.over.id]);
    const t = (await placeCombo(p.token, { combos: [{ selectionIds: [m.home.id, m.over.id], odds: q.odds }], stake: 10 })).json();
    await finish(m.eventId, 1, 0); // home won, but under 2.5 goals
    expect((await req('GET', `/api/v1/tickets/${t.id}`, { token: p.token })).json().status).toBe('lost');
  });

  it('refuses impossible, duplicate, incompatible and mixed combinations', async () => {
    const [m, other] = [await fullMatch('A'), await fullMatch('B')];
    expect(await quote([m.draw.id, m.over.id, m.no])).toMatchObject({ ok: false, reason: 'combined_impossible' });
    expect(await quote([m.home.id, m.away.id])).toMatchObject({ ok: false, reason: 'combined_same_market' });
    expect(await quote([m.home.id, m.home.id])).toMatchObject({ ok: false, reason: 'combined_duplicate' });
    expect(await quote([m.home.id])).toMatchObject({ ok: false, reason: 'combined_too_few' });
    expect(await quote([m.home.id, other.over.id])).toMatchObject({ ok: false, reason: 'combined_mixed_events' });

    const p = await player('+263771100001');
    await deposit(p.id, 50);
    const q = await quote([m.home.id, m.over.id]);
    // The same match as a normal selection and as COMBINED on one ticket: refused.
    const both = await placeCombo(p.token, { selections: [{ selectionId: m.yes, odds: 1.85 }], combos: [{ selectionIds: [m.home.id, m.over.id], odds: q.odds }], stake: 5 });
    expect(both.json().reason).toBe('same_event');
    const impossible = await placeCombo(p.token, { combos: [{ selectionIds: [m.draw.id, m.over.id, m.no], odds: 9 }], stake: 5 });
    expect(impossible.json().reason).toBe('combined_impossible');
  });

  it('a changed COMBINED price asks the player to review; COMBINED is pre-match only and can be switched off', async () => {
    const m = await fullMatch();
    const p = await player('+263771100001');
    await deposit(p.id, 50);
    const q = await quote([m.home.id, m.over.id]);
    const changed = await placeCombo(p.token, { combos: [{ selectionIds: [m.home.id, m.over.id], odds: q.odds + 0.5 }], stake: 5, acceptHigherOdds: false });
    expect(changed.statusCode).toBe(409);
    expect(changed.json().comboChanges).toEqual([{ index: 0, odds: q.odds }]);

    await handle.sql`update events set status = 'live', provider_status = '1H', elapsed_minutes = 10, home_score = 0, away_score = 0, live_odds_updated_at = now(), starts_at = now() - interval '10 minutes' where id = ${m.eventId}`;
    expect(await quote([m.home.id, m.over.id])).toMatchObject({ ok: false, reason: 'combined_live' });

    await handle.sql`update events set status = 'scheduled', starts_at = now() + interval '1 day' where id = ${m.eventId}`;
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { combinedEnabled: false } });
    expect(await quote([m.home.id, m.over.id])).toMatchObject({ ok: false, reason: 'combined_disabled' });
    expect((await req('GET', '/api/v1/betting/limits')).json().combinedEnabled).toBe(false);
  });

  it('cash out is not offered on COMBINED tickets', async () => {
    const m = await fullMatch();
    const p = await player('+263771100001');
    await deposit(p.id, 50);
    const q = await quote([m.home.id, m.over.id]);
    const t = (await placeCombo(p.token, { combos: [{ selectionIds: [m.home.id, m.over.id], odds: q.odds }], stake: 5 })).json();
    expect((await req('GET', `/api/v1/tickets/${t.id}/cashout`, { token: p.token })).json()).toEqual({ available: false, reason: 'Cash out is not available on COMBINED bets' });
  });
});

describe('ready-made COMBINED tables', () => {
  async function tableMatch() {
    const m = await fullMatch('Bayern');
    const [dc] = await handle.sql`insert into markets (event_id, key, name) values (${m.eventId}, 'double_chance', 'Double chance') returning id`;
    const dcs = await handle.sql`insert into selections (market_id, label, name, odds, sort_order) values (${dc!.id}, '1X', 'Home or draw', '1.120', 0), (${dc!.id}, '12', 'Home or away', '1.250', 1), (${dc!.id}, 'X2', 'Draw or away', '2.550', 2) returning id`;
    const [ou] = await handle.sql`insert into markets (event_id, key, name) values (${m.eventId}, 'over_under_3_5', 'Total goals 3.5') returning id`;
    await handle.sql`insert into selections (market_id, label, name, odds, sort_order) values (${ou!.id}, 'Over', 'Over 3.5', '2.750', 0), (${ou!.id}, 'Under', 'Under 3.5', '1.420', 1)`;
    return { ...m, dc1X: dcs[0]!.id as number };
  }
  const detail = async (id: number) => (await req('GET', `/api/v1/matches/${id}`)).json();

  it('the match page gets the groups, and a cell is placed and settled as ONE COMBINED selection', async () => {
    const m = await tableMatch();
    const d = await detail(m.eventId);
    expect(d.combinedTables.map((t: { title: string }) => t.title)).toEqual(['1X2 & Under/Over', 'Double chance & Under/Over', '1X2 & GG/NG', 'Double chance & GG/NG', 'GG & U/O 2.5']);
    const dcOu = d.combinedTables[1];
    expect(dcOu.rows.map((r: { line: string }) => r.line)).toEqual(['2.5', '2.5', '3.5', '3.5']);
    const cell = dcOu.rows[2].cells[0]; // 1X & Under 3.5
    expect(cell).toMatchObject({ label: '1X & U' });
    expect(cell.legs.map((l: { selectionName: string }) => l.selectionName)).toEqual(['Bayern Home or draw', 'Under 3.5']);
    // The same price the bet slip would get.
    expect((await quote(cell.legs.map((l: { selectionId: number }) => l.selectionId))).odds).toBe(cell.odds);

    const p = await player('+263771300001');
    await deposit(p.id, 20);
    const r = await placeCombo(p.token, { combos: [{ selectionIds: cell.legs.map((l: { selectionId: number }) => l.selectionId), odds: cell.odds }], stake: 5 });
    expect(r.statusCode).toBe(201);
    await finish(m.eventId, 1, 1); // draw, 2 goals: home or draw ✓, under 3.5 ✓
    const t = (await req('GET', `/api/v1/tickets/${r.json().id}`, { token: p.token })).json();
    expect(t.status).toBe('won');
    expect(t.selections.map((s: { marketKey: string; result: string }) => [s.marketKey, s.result])).toEqual([['double_chance', 'won'], ['over_under_3_5', 'won']]);
  });

  it('no tables once the match is live, or with COMBINED switched off', async () => {
    const m = await tableMatch();
    expect((await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { combinedEnabled: false } })).statusCode).toBe(200);
    expect((await detail(m.eventId)).combinedTables).toEqual([]);
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { combinedEnabled: true } });
    await handle.sql`update events set status = 'live', starts_at = now() - interval '10 minutes', provider_status = '1H', elapsed_minutes = 10, home_score = 0, away_score = 0, live_odds_updated_at = now() where id = ${m.eventId}`;
    expect((await detail(m.eventId)).combinedTables).toEqual([]);
  });

  it('only one result pick and one goals pick per COMBINED', async () => {
    const m = await tableMatch();
    expect(await quote([m.home.id, m.dc1X])).toMatchObject({ ok: false, reason: 'combined_same_market' });
  });
});
