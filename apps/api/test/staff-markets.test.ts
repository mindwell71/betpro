import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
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

/** A match tomorrow with Match result and a staff market (corners), which the score can't settle. */
async function match(name: string) {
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
  const [m2] = await db.insert(markets).values({ eventId: e!.id, key: 'af_45', name: 'Corners Over Under' }).returning();
  const sel = await db
    .insert(selections)
    .values([
      { marketId: m1!.id, label: '1', name: 'Home', odds: '2.000', sortOrder: 0 },
      { marketId: m1!.id, label: 'X', name: 'Draw', odds: '3.000', sortOrder: 1 },
      { marketId: m1!.id, label: '2', name: 'Away', odds: '4.000', sortOrder: 2 },
      { marketId: m2!.id, label: 'Over 9.5', name: 'Over 9.5', odds: '1.900', sortOrder: 0 },
      { marketId: m2!.id, label: 'Under 9.5', name: 'Under 9.5', odds: '1.850', sortOrder: 1 },
    ])
    .returning();
  const by = (label: string) => sel.find((s) => s.label === label)!;
  return { eventId: e!.id, cornersId: m2!.id, home: by('1'), over: by('Over 9.5'), under: by('Under 9.5') };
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
  await settingsSvc.refresh();
});

const ticket = async (token: string, id: number) => (await req('GET', `/api/v1/tickets/${id}`, { token })).json();
const enter = (marketId: number, results: { selectionId: number; result: string }[], token = adminToken) =>
  req('POST', `/api/admin/tickets/staff-markets/${marketId}`, { token, body: { results } });

describe('More markets (corners, cards, scorers…): settled by staff', () => {
  it('in-play staff markets (af_l…) are offered and accepted live; pre-match ones are not', async () => {
    const p = await player('+263771100071');
    const m = await match('Live');
    await deposit(p.id, 20);
    const [lm] = await handle.db.insert(markets).values({ eventId: m.eventId, key: 'af_l22', name: 'Total Corners' }).returning();
    const [lo] = await handle.db
      .insert(selections)
      .values([
        { marketId: lm!.id, label: 'Over 10.5', name: 'Over 10.5', odds: '1.900', sortOrder: 0 },
        { marketId: lm!.id, label: 'Under 10.5', name: 'Under 10.5', odds: '1.800', sortOrder: 1 },
      ])
      .returning();
    await handle.sql`update events set status = 'live', provider_status = '1H', elapsed_minutes = 30, home_score = 0, away_score = 0, starts_at = now() - interval '30 minutes', live_odds_updated_at = now() where id = ${m.eventId}`;
    const keys = (await req('GET', `/api/v1/matches/${m.eventId}`)).json().markets.map((k: { key: string }) => k.key);
    expect(keys).toContain('af_l22');
    expect(keys).not.toContain('af_45');
    expect((await place(p.token, [{ selectionId: lo!.id, odds: 1.9 }], 5)).statusCode).toBe(201);
    expect((await place(p.token, [{ selectionId: m.over.id, odds: 1.9 }], 5)).statusCode).not.toBe(201);
    // After the match, staff settle it like any other staff market.
    await finish(m.eventId, 1, 0);
    const list = (await req('GET', '/api/admin/tickets/staff-markets', { token: adminToken })).json();
    expect(JSON.stringify(list)).toContain('Total Corners');
  });

  it('waits for staff, then pays straight away; the result is entered once, for every option', async () => {
    const m = await match('A');
    const p1 = await player('+263771300001');
    const p2 = await player('+263771300002');
    await deposit(p1.id, 20);
    await deposit(p2.id, 20);
    const t1 = await place(p1.token, [{ selectionId: m.over.id, odds: 1.9 }], 10);
    expect(t1.statusCode).toBe(201);
    const t2 = await place(p2.token, [{ selectionId: m.under.id, odds: 1.85 }], 5);
    expect(t2.statusCode).toBe(201);

    // No live prices to value it by: no cash out.
    const quote = (await req('GET', `/api/v1/tickets/${t1.json().id}/cashout`, { token: p1.token })).json();
    expect(quote).toMatchObject({ available: false, reason: 'Cash out is not available on tickets with More markets picks' });

    // Not finished yet: staff can't enter a result.
    const early = await enter(m.cornersId, [{ selectionId: m.over.id, result: 'won' }, { selectionId: m.under.id, result: 'lost' }]);
    expect(early.statusCode).toBe(409);

    // The score settles the match result, but never the corners.
    await finish(m.eventId, 1, 0);
    expect((await ticket(p1.token, t1.json().id)).status).toBe('open');
    expect((await ticket(p2.token, t2.json().id)).status).toBe('open');

    // Players can't see the list; staff can.
    expect((await req('GET', '/api/admin/tickets/staff-markets', { token: p1.token })).statusCode).toBe(401);
    const list = (await req('GET', '/api/admin/tickets/staff-markets', { token: adminToken })).json();
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({ marketId: m.cornersId, market: 'Corners Over Under', match: 'A Home vs A Away', score: '1-0' });
    expect(list.data[0].selections.map((s: { name: string; pendingBets: number }) => [s.name, s.pendingBets])).toEqual([['Over 9.5', 1], ['Under 9.5', 1]]);

    // Every option must be marked.
    expect((await enter(m.cornersId, [{ selectionId: m.over.id, result: 'won' }])).statusCode).toBe(400);
    expect((await enter(m.cornersId, [{ selectionId: m.over.id, result: 'maybe' }, { selectionId: m.under.id, result: 'lost' }])).statusCode).toBe(400);

    const before = await wallet.balanceCents(p1.id);
    const done = await enter(m.cornersId, [{ selectionId: m.over.id, result: 'won' }, { selectionId: m.under.id, result: 'lost' }]);
    expect(done.statusCode).toBe(200);
    expect(done.json().tickets).toBe(2);
    expect(await ticket(p1.token, t1.json().id)).toMatchObject({ status: 'won' });
    expect(await wallet.balanceCents(p1.id)).toBe(before + 1900);
    expect((await ticket(p2.token, t2.json().id)).status).toBe('lost');

    // Entered once only, and recorded in the audit log.
    expect((await enter(m.cornersId, [{ selectionId: m.over.id, result: 'lost' }, { selectionId: m.under.id, result: 'won' }])).statusCode).toBe(409);
    expect((await req('GET', '/api/admin/tickets/staff-markets', { token: adminToken })).json().data).toHaveLength(0);
    const [audit] = await handle.sql`select action, entity_id from admin_audit_log where action = 'market.staff_result'`;
    expect(audit).toMatchObject({ action: 'market.staff_result', entity_id: String(m.cornersId) });

    // Markets the score settles can't be entered by hand.
    const [oneX2] = await handle.sql`select market_id from selections where id = ${m.home.id}`;
    expect((await enter(oneX2!.market_id, [{ selectionId: m.home.id, result: 'won' }])).statusCode).toBe(400);
  });

  it('"void whole market" returns the stakes; with no verified result a selection stays pending (never voided by default)', async () => {
    const a = await match('B');
    const b = await match('C');
    const p = await player('+263771300003');
    await deposit(p.id, 20);
    const ta = await place(p.token, [{ selectionId: a.over.id, odds: 1.9 }], 4);
    const tb = await place(p.token, [{ selectionId: b.under.id, odds: 1.85 }], 6);
    expect(await wallet.balanceCents(p.id)).toBe(1000);

    await finish(a.eventId, 2, 2);
    const voided = await enter(a.cornersId, [{ selectionId: a.over.id, result: 'void' }, { selectionId: a.under.id, result: 'void' }]);
    expect(voided.statusCode).toBe(200);
    expect(await ticket(p.token, ta.json().id)).toMatchObject({ status: 'void' });
    expect(await wallet.balanceCents(p.id)).toBe(1400);

    // Days later, still no statistics and no staff result: the ticket stays open, waiting for staff.
    await handle.sql`update events set starts_at = now() - interval '5 days' where id = ${b.eventId}`;
    await handle.sql`update ticket_selections set event_starts_at = now() - interval '5 days' where ticket_id = ${tb.json().id}`;
    await finish(b.eventId, 0, 0);
    const t = await ticket(p.token, tb.json().id);
    expect(t.status).toBe('open');
    expect(t.selections[0].result).toBe('pending');
    expect(await wallet.balanceCents(p.id)).toBe(1400);
    const list = (await req('GET', '/api/admin/tickets/staff-markets', { token: adminToken })).json();
    expect(list.data.map((x: { marketId: number }) => x.marketId)).toContain(b.cornersId);
  });
});

describe('automatic settlement from the final match data', () => {
  const finalDetails = (eventId: number, corners: [string, string], finishedMinutesAgo = 6) =>
    handle.sql`update events set status = 'finished', provider_status = 'FT', home_score = 2, away_score = 1, regulation_home_score = 2, regulation_away_score = 1,
      finished_at = now() - make_interval(mins => ${finishedMinutesAgo}), final_details_at = now(),
      match_stats = ${JSON.stringify([{ type: 'Corner Kicks', home: corners[0], away: corners[1] }])}::jsonb where id = ${eventId}`;

  it('settles 5 minutes after the final whistle, not before', async () => {
    const m = await match('D');
    const p = await player('+263771300011');
    await deposit(p.id, 10);
    const t = await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5);
    await handle.sql`update events set status = 'finished', regulation_home_score = 1, regulation_away_score = 0, finished_at = now() - interval '2 minutes' where id = ${m.eventId}`;
    await betting.settlePending();
    expect((await ticket(p.token, t.json().id)).status).toBe('open');
    await handle.sql`update events set finished_at = now() - interval '5 minutes 5 seconds' where id = ${m.eventId}`;
    await betting.settlePending();
    expect((await ticket(p.token, t.json().id)).status).toBe('won');
    expect(await wallet.balanceCents(p.id)).toBe(1500);
  });

  it('corners are settled from the final statistics; missing figures or no final fetch leave them pending', async () => {
    const m = await match('E');
    const p = await player('+263771300012');
    await deposit(p.id, 20);
    const over = await place(p.token, [{ selectionId: m.over.id, odds: 1.9 }], 10);
    const under = await place(p.token, [{ selectionId: m.under.id, odds: 1.85 }], 4);

    // A figure missing for one team ("–"): unknown, not 0. Nothing settles.
    await finalDetails(m.eventId, ['7', '–']);
    await betting.settlePending();
    expect((await ticket(p.token, over.json().id)).status).toBe('open');

    // Live figures only (the final details were not fetched yet): nothing settles either.
    await finalDetails(m.eventId, ['7', '4']);
    await handle.sql`update events set final_details_at = null where id = ${m.eventId}`;
    await betting.settlePending();
    expect((await ticket(p.token, over.json().id)).status).toBe('open');

    // Final statistics: 7 + 4 = 11 corners → Over 9.5 wins, Under loses.
    await finalDetails(m.eventId, ['7', '4']);
    await betting.settlePending();
    expect((await ticket(p.token, over.json().id)).status).toBe('won');
    expect((await ticket(p.token, under.json().id)).status).toBe('lost');
    expect(await wallet.balanceCents(p.id)).toBe(2000 - 1000 - 400 + 1900);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
    // Settled once only.
    await betting.settlePending();
    expect(await wallet.balanceCents(p.id)).toBe(2500);
  });

  it('correct score (with "Any other") and both-teams-to-score feed markets settle from the score alone, without waiting for statistics', async () => {
    const m = await match('CS');
    const p = await player('+263771300061');
    await deposit(p.id, 10);
    const [cs] = await handle.db.insert(markets).values({ eventId: m.eventId, key: 'af_9001', name: 'Exact Score' }).returning();
    const csSels = await handle.db
      .insert(selections)
      .values([
        { marketId: cs!.id, label: '1:0', name: '1:0', odds: '6.000', sortOrder: 0 },
        { marketId: cs!.id, label: '2:1', name: '2:1', odds: '9.000', sortOrder: 1 },
        { marketId: cs!.id, label: 'other', name: 'Any Other', odds: '4.000', sortOrder: 2 },
      ])
      .returning();
    const [gg] = await handle.db.insert(markets).values({ eventId: m.eventId, key: 'af_9002', name: 'Both Teams Score' }).returning();
    const [ggYes] = await handle.db.insert(selections).values({ marketId: gg!.id, label: 'Yes', name: 'Yes', odds: '1.800', sortOrder: 0 }).returning();
    const exact = await place(p.token, [{ selectionId: csSels[1]!.id, odds: 9 }], 1);
    const other = await place(p.token, [{ selectionId: csSels[2]!.id, odds: 4 }], 1);
    const btts = await place(p.token, [{ selectionId: ggYes!.id, odds: 1.8 }], 1);
    // Final score 2-1; the final statistics have not been fetched (and may never be).
    await finish(m.eventId, 2, 1);
    expect((await ticket(p.token, exact.json().id)).status).toBe('won');
    expect((await ticket(p.token, other.json().id)).status).toBe('lost'); // 2:1 was one of the listed scores
    expect((await ticket(p.token, btts.json().id)).status).toBe('won');
    expect(await wallet.balanceCents(p.id)).toBe(1000 - 300 + 900 + 180);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('staff can enter the result of any market that waits (e.g. no half-time score), once', async () => {
    const m = await match('F');
    const p = await player('+263771300013');
    await deposit(p.id, 10);
    const [ht] = await handle.db.insert(markets).values({ eventId: m.eventId, key: '1h_1x2', name: '1st half result' }).returning();
    const sels = await handle.db
      .insert(selections)
      .values([
        { marketId: ht!.id, label: '1', name: 'Home', odds: '3.000', sortOrder: 0 },
        { marketId: ht!.id, label: 'X', name: 'Draw', odds: '2.000', sortOrder: 1 },
        { marketId: ht!.id, label: '2', name: 'Away', odds: '4.000', sortOrder: 2 },
      ])
      .returning();
    const t = await place(p.token, [{ selectionId: sels[0]!.id, odds: 3 }], 2);
    await finish(m.eventId, 1, 0); // no half-time score in the feed
    expect((await ticket(p.token, t.json().id)).status).toBe('open');
    const list = (await req('GET', '/api/admin/tickets/staff-markets', { token: adminToken })).json();
    expect(list.data.map((x: { market: string }) => x.market)).toContain('1st half result');
    const r = await enter(ht!.id, sels.map((x, i) => ({ selectionId: x.id, result: i === 0 ? 'won' : 'lost' })));
    expect(r.statusCode).toBe(200);
    expect((await ticket(p.token, t.json().id)).status).toBe('won');
    expect(await wallet.balanceCents(p.id)).toBe(1400);
  });
});

describe('settlement history, corrections and half results', () => {
  const review = async (ticketId: number) => (await req('GET', `/api/admin/tickets/${ticketId}/settlement`, { token: adminToken })).json();
  const correct = (tsId: number, result: string, reason: string) => req('POST', `/api/admin/tickets/selections/${tsId}/correct`, { token: adminToken, body: { result, reason } });

  it('records every decision with its data; staff correct a result with a reason and the ticket is recalculated', async () => {
    const m = await match('G');
    const p = await player('+263771300021');
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json();
    await finish(m.eventId, 1, 0);
    expect(await wallet.balanceCents(p.id)).toBe(1500);
    let r = await review(t.id);
    expect(r.selections[0].history).toEqual([expect.objectContaining({ result: 'won', previousResult: null, source: 'score', data: expect.objectContaining({ score: '1-0' }) })]);

    // A reason is required; players can't correct.
    expect((await correct(r.selections[0].id, 'lost', 'no')).statusCode).toBe(400);
    expect((await req('POST', `/api/admin/tickets/selections/${r.selections[0].id}/correct`, { token: p.token, body: { result: 'lost', reason: 'wrong score' } })).statusCode).toBe(401);

    // The player spent part of the winnings: the correction may take the balance below zero.
    await req('POST', `/api/admin/players/${p.id}/wallet`, { token: adminToken, body: { type: 'debit', amountUsd: 12, note: 'cash paid out', requestId: rid() } });
    expect(await wallet.balanceCents(p.id)).toBe(300);
    const c = await correct(r.selections[0].id, 'lost', 'Official score was 0-1');
    expect(c.statusCode).toBe(200);
    expect(c.json()).toMatchObject({ changed: true, status: 'lost' });
    expect(await wallet.balanceCents(p.id)).toBe(-700); // the $10 winnings taken back
    expect((await ticket(p.token, t.id)).status).toBe('lost');
    // Same result again: nothing happens.
    expect((await correct(r.selections[0].id, 'lost', 'Official score was 0-1')).json()).toMatchObject({ changed: false });
    // Corrected back: paid again (a new, versioned payment), never twice.
    expect((await correct(r.selections[0].id, 'won', 'Score confirmed 1-0 after review')).json()).toMatchObject({ changed: true, status: 'won' });
    expect(await wallet.balanceCents(p.id)).toBe(300);
    await betting.settlePending();
    expect(await wallet.balanceCents(p.id)).toBe(300);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
    r = await review(t.id);
    expect(r.ticket.settlementVersion).toBe(2);
    expect(r.selections[0].history.map((h: { source: string; result: string; adminEmail: string | null }) => [h.source, h.result, h.adminEmail])).toEqual([
      ['score', 'won', null],
      ['correction', 'lost', 'ops@example.com'],
      ['correction', 'won', 'ops@example.com'],
    ]);
    const audit = (await req('GET', '/api/admin/audit', { token: adminToken })).json().data;
    expect(audit.filter((a: { action: string }) => a.action === 'settlement.correct')).toHaveLength(3);
  });

  it('an official score corrected by the feed recalculates the tickets settled from it', async () => {
    const m = await match('H');
    const p = await player('+263771300022');
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json();
    await finish(m.eventId, 1, 0);
    expect((await ticket(p.token, t.id)).status).toBe('won');
    await handle.sql`update events set regulation_home_score = 1, regulation_away_score = 1 where id = ${m.eventId}`;
    expect(await betting.recheckEvent(m.eventId)).toBe(1);
    expect((await ticket(p.token, t.id)).status).toBe('lost');
    expect(await wallet.balanceCents(p.id)).toBe(500);
    const h = (await review(t.id)).selections[0].history;
    expect(h.at(-1)).toMatchObject({ source: 'feed_correction', result: 'lost', previousResult: 'won', reason: expect.stringMatching(/Official result corrected \(now 1-1/) });
    // Nothing more to do on a second check.
    expect(await betting.recheckEvent(m.eventId)).toBe(0);
  });

  it('half won / half lost from staff results pay the right amounts', async () => {
    const m = await match('I');
    const p = await player('+263771300023');
    await deposit(p.id, 20);
    const a = (await place(p.token, [{ selectionId: m.over.id, odds: 1.9 }], 10)).json();
    const b = (await place(p.token, [{ selectionId: m.under.id, odds: 1.85 }], 4)).json();
    await finish(m.eventId, 2, 0);
    const r = await enter(m.cornersId, [{ selectionId: m.over.id, result: 'half_won' }, { selectionId: m.under.id, result: 'half_lost' }]);
    expect(r.statusCode).toBe(200);
    expect(await ticket(p.token, a.id)).toMatchObject({ status: 'won', payoutCents: 1450 }); // 10 × (1 + 1.9) / 2
    expect(await ticket(p.token, b.id)).toMatchObject({ status: 'won', payoutCents: 200 }); // half of 4 back
    expect(await wallet.balanceCents(p.id)).toBe(2000 - 1400 + 1450 + 200);
  });
});

describe('deleting players and removing tickets from My bets', () => {
  const ownerToken = async () => {
    await handle.db.insert(adminUsers).values({ email: 'owner@example.com', passwordHash: await hashPassword('owner-pass-123456'), role: 'owner' }).onConflictDoNothing();
    return (await req('POST', '/api/admin/auth/login', { body: { email: 'owner@example.com', password: 'owner-pass-123456' } })).json().token as string;
  };
  const del = (id: number, token: string, body: Record<string, unknown> = { confirm: 'DELETE', reason: 'Asked to close the account' }) => req('POST', `/api/admin/players/${id}/delete`, { token, body });

  it('a player with no history is removed completely; only the owner can delete, with DELETE and a reason', async () => {
    const owner = await ownerToken();
    const p = await player('+263771300031');
    expect((await del(p.id, adminToken)).statusCode).toBe(403); // admins can't, only the owner
    expect((await del(p.id, owner, { confirm: 'yes', reason: 'Asked to close the account' })).statusCode).toBe(400);
    expect((await del(p.id, owner, { confirm: 'DELETE', reason: 'no' })).statusCode).toBe(400);
    const r = await del(p.id, owner);
    expect(r.json()).toMatchObject({ removed: true });
    expect((await handle.sql`select count(*)::int as n from users where id = ${p.id}`)[0]!.n).toBe(0);
    expect((await req('GET', '/api/v1/me', { token: p.token })).statusCode).toBe(401);
    // The number can register again.
    expect((await req('POST', '/api/v1/auth/register', { body: { phone: '+263771300031', password: 'goodpass123', acceptTerms: true, fullName: 'New Player' } })).statusCode).toBe(201);
  });

  it('a player with a balance and an open ticket is deleted completely, with all records; the books stay balanced', async () => {
    const owner = await ownerToken();
    const m = await match('J');
    const keep = await player('+263771300033'); // another player, untouched
    await deposit(keep.id, 7);
    const p = await player('+263771300032');
    await deposit(p.id, 10);
    const t = (await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 5)).json(); // open, $5 left
    const r = await del(p.id, owner);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ removed: true, balanceCents: 500 });

    const n = async (q: Promise<{ n: number }[]>) => (await q)[0]!.n;
    expect(await n(handle.sql`select count(*)::int as n from users where id = ${p.id}`)).toBe(0);
    expect(await n(handle.sql`select count(*)::int as n from tickets where id = ${t.id}`)).toBe(0);
    expect(await n(handle.sql`select count(*)::int as n from wallet_accounts where user_id = ${p.id}`)).toBe(0);
    // Every account still equals its movements, and the whole ledger adds up to zero.
    expect(await n(handle.sql`select count(*)::int as n from wallet_accounts w where w.balance_cents <> coalesce((select sum(amount_cents) from ledger_entries e where e.account_id = w.id), 0)`)).toBe(0);
    expect(await n(handle.sql`select coalesce(sum(balance_cents), 0)::int as n from wallet_accounts`)).toBe(0);
    // The other player is untouched.
    expect(await n(handle.sql`select balance_cents::int as n from wallet_accounts where user_id = ${keep.id} and kind = 'player'`)).toBe(700);

    // Gone from the player list and the player's page; they can't log in; the number can register again.
    const list = (await req('GET', '/api/admin/players?search=771300032', { token: adminToken })).json();
    expect(list.total).toBe(0);
    expect((await req('GET', `/api/admin/players/${p.id}`, { token: adminToken })).statusCode).toBe(404);
    expect((await req('POST', '/api/v1/auth/login', { body: { phone: '+263771300032', password: 'goodpass123' } })).statusCode).toBe(401);
    expect((await req('POST', '/api/v1/auth/register', { body: { phone: '+263771300032', password: 'goodpass123', acceptTerms: true, fullName: 'Again' } })).statusCode).toBe(201);

    // The audit log keeps a short summary for the owner.
    const [a] = await handle.sql`select details from admin_audit_log where action = 'player.delete' and entity_id = ${String(p.id)}`;
    expect(a!.details).toMatchObject({ phone: '+263771300032', balanceCents: 500, depositedCents: 1000, openTickets: 1 });
  });

  it('the dashboard shows registered players, new today and their balances; the list shows each balance', async () => {
    const stats = async () => (await req('GET', '/api/admin/stats', { token: adminToken })).json();
    const before = await stats();
    const a = await player('+263771300041');
    const b = await player('+263771300042');
    await deposit(a.id, 4);
    await handle.sql`update users set created_at = now() - interval '3 days' where id = ${b.id}`;
    const after = await stats();
    expect(after.registeredPlayers - before.registeredPlayers).toBe(2);
    expect(after.newPlayersToday - before.newPlayersToday).toBe(1);
    expect(after.playersBalanceCents - before.playersBalanceCents).toBe(400);
    const row = (await req('GET', '/api/admin/players?search=771300041', { token: adminToken })).json().data[0];
    expect(row).toMatchObject({ id: a.id, balanceCents: 400, bonusCents: 0 });
  });

  it('the players list is ordered by balance, highest first', async () => {
    const low = await player('+263771300051');
    const high = await player('+263771300052');
    const mid = await player('+263771300053');
    await deposit(low.id, 2);
    await deposit(high.id, 900);
    await deposit(mid.id, 50);
    const list = (await req('GET', '/api/admin/players?search=7713000', { token: adminToken })).json().data as { id: number; balanceCents: number }[];
    const ours = list.filter((x) => [low.id, high.id, mid.id].includes(x.id)).map((x) => x.id);
    expect(ours).toEqual([high.id, mid.id, low.id]);
    const balances = list.map((x) => x.balanceCents);
    expect(balances).toEqual([...balances].sort((x, y) => y - x));
  });

  it('players deleted before this change (only anonymised) are removed completely and never listed', async () => {
    const p = await player('+263771300034');
    await deposit(p.id, 3);
    await handle.sql`update users set status = 'deleted', phone = ${`deleted-${p.id}`} where id = ${p.id}`;
    const list = (await req('GET', '/api/admin/players', { token: adminToken })).json();
    expect(list.data.some((x: { id: number }) => x.id === p.id)).toBe(false);
    expect(list.counts.deleted).toBeUndefined();
    await handle.sql`select purge_player(id) from users where status = 'deleted'`;
    expect((await handle.sql`select count(*)::int as n from users where id = ${p.id}`)[0]!.n).toBe(0);
    expect((await handle.sql`select coalesce(sum(balance_cents), 0)::int as n from wallet_accounts`)[0]!.n).toBe(0);
  });

  it('players remove settled tickets from My bets (not open ones); staff still see them', async () => {
    const m = await match('K');
    const n = await match('L');
    const p = await player('+263771300033');
    await deposit(p.id, 10);
    const settled = (await place(p.token, [{ selectionId: m.home.id, odds: 2 }], 2)).json();
    const open = (await place(p.token, [{ selectionId: n.home.id, odds: 2 }], 2)).json();
    await finish(m.eventId, 1, 0);
    expect((await req('POST', `/api/v1/tickets/${open.id}/delete`, { token: p.token })).json()).toMatchObject({ reason: 'open' });
    expect((await req('POST', `/api/v1/tickets/${settled.id}/delete`, { token: p.token })).json()).toMatchObject({ deleted: true });
    const mine = (await req('GET', '/api/v1/tickets', { token: p.token })).json().data.map((x: { id: number }) => x.id);
    expect(mine).toEqual([open.id]);
    const staff = (await req('GET', `/api/admin/tickets?userId=${p.id}`, { token: adminToken })).json().data.map((x: { id: number }) => x.id);
    expect(staff).toContain(settled.id);
    // Someone else's ticket: not found.
    const other = await player('+263771300034');
    expect((await req('POST', `/api/v1/tickets/${open.id}/delete`, { token: other.token })).statusCode).toBe(404);
  });
});
