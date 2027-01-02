import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { weekdayIn, withdrawalDaysText } from '@betpro/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { adminUsers, competitions, createDb, events, freeBets, markets, runMigrations, selections, sports, teams, type DbHandle } from '@betpro/db';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/common/password';
import { SettingsService } from '../src/settings/settings.module';
import { BettingService } from '../src/betting/betting.service';
import { PaymentsService } from '../src/payments/payments.service';
import { WalletService } from '../src/wallet/wallet.service';
import { BonusService } from '../src/wallet/bonus.service';
import { SecretsService } from '../src/secrets/secrets.service';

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
  app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, RATE_LIMIT_PER_MINUTE: '100000', LIVE_BET_DELAY_SECONDS: '0.2', PUBLIC_SITE_URL: 'https://bet.example' }));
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
  await handle.sql`truncate app_secrets, payments, withdrawals, chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations, notifications, push_subscriptions, app_settings, agent_competitions, promotion_grants, free_bets, promotions, sync_runs, ticket_selections, tickets, ledger_entries, ledger_transactions, wallet_accounts, agent_commissions, referral_clicks, agents,
    phone_codes, user_sessions, users, admin_audit_log, admin_sessions, admin_users, selections, markets, events, teams, competitions, sports restart identity cascade`;
  await handle.db.insert(adminUsers).values({ email: 'ops@example.com', passwordHash: await hashPassword('ops-pass-123456'), role: 'admin' });
  adminToken = (await req('POST', '/api/admin/auth/login', { body: { email: 'ops@example.com', password: 'ops-pass-123456' } })).json().token;
  await settingsSvc.refresh();
});




/** A stand-in for Dischub's API: records what BetProStar sends and answers like the documentation says. */
class FakeDischub {
  calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  status: 'pending' | 'success' | 'failed' = 'pending';
  amount: string | null = null;
  currency = 'USD';
  createStatus = 201;
  fetch = async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    this.calls.push({ url, headers: init.headers as Record<string, string>, body });
    const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (this.createStatus === 401) return json(401, { message: 'Invalid API key' });
    if (url.endsWith('/api/orders/create/')) {
      const m = body.payment_method;
      return json(201, {
        status: 'success',
        response_code: 201,
        ...(m === 'ecocash' ? { ecocash_status: 'PENDING SUBSCRIBER VALIDATION' } : {}),
        ...(m === 'innbucks' ? { qrcode: 'iVBORw0KGgo=', code: '123456789', innbucks_status: 'Pending' } : {}),
        ...(m === 'zimswitch' ? { zimswitch_status: 'Pending' } : {}),
      });
    }
    if (String(body.order_id).startsWith('BPSTEST') && body.recipient === 'merchant@bet.example') return json(404, { message: 'no order found matching the provided order_id and recipient' });
    // Like Dischub: the status check needs the order id and the merchant email.
    if (!body.order_id || body.recipient !== 'merchant@bet.example') return json(400, { message: 'missing or invalid required keys in request data' });
    const created = this.calls.find((c) => c.url.endsWith('/api/orders/create/') && c.body.order_id === body.order_id);
    return json(200, {
      order_id: body.order_id,
      recipient: 'betprostar',
      sender: created?.body.sender ?? null,
      status: this.status,
      status_reason: this.status === 'failed' ? 'Cancelled by subscriber' : null,
      currency: this.currency,
      amount: this.amount ?? (created ? String(created.body.amount) : '0'),
      timestamp: new Date().toISOString(),
    });
  };
  lastCreate() {
    return [...this.calls].reverse().find((c) => c.url.endsWith('/api/orders/create/'))!;
  }
}

let fake: FakeDischub;
let pay: PaymentsService;
async function dischubKeys(values: Record<string, string | null> = { DISCHUB_API_KEY: 'dk_test_0123456789abcdef', DISCHUB_MERCHANT_EMAIL: 'merchant@bet.example' }) {
  const [a] = await handle.sql`select id from admin_users limit 1`;
  await app.get(SecretsService).setMany(values, Number(a!.id));
}
const startDeposit = (token: string, body: Record<string, unknown>) => req('POST', '/api/v1/payments/deposits', { token, body });
const depositStatus = async (token: string, id: number) => {
  await handle.sql`update payments set last_checked_at = null where id = ${id}`; // skip the 5-second wait between checks
  return (await req('GET', `/api/v1/payments/deposits/${id}`, { token })).json();
};

describe('Dischub deposits', () => {
  beforeEach(async () => {
    fake = new FakeDischub();
    pay = app.get(PaymentsService);
    (pay as unknown as { fetchFn: typeof fetch }).fetchFn = fake.fetch as unknown as typeof fetch;
    await dischubKeys();
  });

  it('EcoCash: the player approves on the phone; credited once, only after Dischub confirms it', async () => {
    const p = await player('+263771400001');
    expect((await req('GET', '/api/v1/payments/options')).json()).toMatchObject({ depositsAvailable: true, methods: ['ecocash', 'innbucks', 'card'] });
    const r = await startDeposit(p.token, { method: 'ecocash', amountUsd: 10, phone: '0771 234 567' });
    expect(r.statusCode).toBe(201);
    const d = r.json();
    expect(d).toMatchObject({ status: 'pending', method: 'ecocash', amountCents: 1000 });
    expect(d.reference).toMatch(/^BPSD\d+T[a-z0-9]+$/);
    expect(d.reference.length).toBeLessThanOrEqual(30);
    // What Dischub received: the documented fields, with the key in X-Api-Key.
    const sent = fake.lastCreate();
    expect(sent.url).toBe('https://dischub.co.zw/api/orders/create/');
    expect(sent.headers['X-Api-Key']).toBe('dk_test_0123456789abcdef');
    expect(sent.body).toEqual({ order_id: d.reference, sender: '0771234567', recipient: 'merchant@bet.example', amount: 10, currency: 'USD', payment_method: 'ecocash', recipient_name: 'BetProStar', payment_details: { ecocash_number: '0771234567' } });

    // Still waiting on the phone: nothing credited.
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'pending' });
    expect(fake.calls.at(-1)!.url).toBe('https://dischub.co.zw/api/payment/status/3/step/');
    expect(fake.calls.at(-1)!.body).toEqual({ order_id: d.reference, recipient: 'merchant@bet.example' });
    expect(await wallet.balanceCents(p.id)).toBe(0);

    fake.status = 'success';
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'paid' });
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    const [n] = await handle.sql`select body from notifications where user_id = ${p.id} and kind = 'deposit'`;
    expect(n!.body).toContain('$10.00 has been added');
    // Checked again (page refresh, worker): never credited twice.
    await pay.check(d.id);
    await pay.checkPending();
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('never credits a different amount, another currency or a failed payment', async () => {
    const p = await player('+263771400002');
    const d = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' })).json();
    fake.status = 'success';
    fake.amount = '50.00';
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'pending' });
    fake.amount = null;
    fake.currency = 'ZWG';
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'pending' });
    fake.currency = 'USD';
    expect(await wallet.balanceCents(p.id)).toBe(0);
    const [row] = await handle.sql`select error from payments where id = ${d.id}`;
    expect(row!.error).toContain('ZWG');

    const d2 = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' })).json();
    fake.status = 'failed';
    expect(await depositStatus(p.token, d2.id)).toMatchObject({ status: 'failed', error: 'Not paid: Cancelled by subscriber' });
    expect(await wallet.balanceCents(p.id)).toBe(0);
  });

  it('staff approve by hand a deposit Dischub showed as failed but the money was taken; never twice', async () => {
    const p = await player('+263771400031');
    const d = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 7, phone: '0771234567' })).json();
    fake.status = 'failed';
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'failed' });
    fake.status = 'pending';
    expect((await req('POST', `/api/admin/payments/deposits/${d.id}/approve`, { token: adminToken, body: {} })).statusCode).toBe(400); // a reference is needed
    const ok = await req('POST', `/api/admin/payments/deposits/${d.id}/approve`, { token: adminToken, body: { note: 'EcoCash MP250101.1234' } });
    expect(ok.statusCode).toBe(200);
    expect(await wallet.balanceCents(p.id)).toBe(700);
    const [row] = await handle.sql`select status, provider_status from payments where id = ${d.id}`;
    expect(row).toMatchObject({ status: 'paid', provider_status: 'approved by staff' });
    const again = await req('POST', `/api/admin/payments/deposits/${d.id}/approve`, { token: adminToken, body: { note: 'EcoCash MP250101.1234' } });
    expect(again.json().reason).toBe('already_paid');
    expect(await wallet.balanceCents(p.id)).toBe(700);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('ZiG: paid in ZiG through Dischub, added to the USD balance at the admin rate', async () => {
    const p = await player('+263771400009');
    // Off by default.
    expect((await req('GET', '/api/v1/payments/options')).json().zig).toMatchObject({ enabled: false, zigPerUsd: 32 });
    expect((await startDeposit(p.token, { method: 'ecocash', amountUsd: 320, phone: '0771234567', currency: 'ZWG' })).json().reason).toBe('zig_disabled');
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { zigDepositsEnabled: true, zigPerUsd: 32 } });
    // Limits in ZiG: $1 minimum = ZiG 32.
    expect((await req('GET', '/api/v1/payments/options')).json().zig).toMatchObject({ enabled: true, zigPerUsd: 32, minDepositCents: 3200 });
    const low = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 20, phone: '0771234567', currency: 'ZWG' })).json();
    expect(low).toMatchObject({ reason: 'amount_too_low', message: 'The minimum deposit is ZiG 32.00' });

    const d = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 330, phone: '0771234567', currency: 'ZWG' })).json();
    expect(d).toMatchObject({ status: 'pending', currency: 'ZWG', chargedCents: 33000, amountCents: 1031, zigPerUsd: 32 });
    // Dischub is asked for ZiG.
    expect(fake.lastCreate().body).toMatchObject({ amount: 330, currency: 'ZWG' });
    // The admin changing the rate later does not change a deposit already started.
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { zigPerUsd: 40 } });
    // Dischub must report the ZiG amount in ZWG; a USD answer is not credited.
    fake.status = 'success';
    fake.currency = 'USD';
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'pending' });
    fake.currency = 'ZWG';
    expect(await depositStatus(p.token, d.id)).toMatchObject({ status: 'paid', amountCents: 1031 });
    expect(await wallet.balanceCents(p.id)).toBe(1031); // ZiG 330 / 32 = $10.31 (rounded down)
    const [n] = await handle.sql`select body from notifications where user_id = ${p.id} and kind = 'deposit'`;
    expect(n!.body).toBe('Your ZiG 330.00 deposit was changed to $10.31 and added to your balance.');
    const [tx] = await handle.sql`select description from ledger_transactions where kind = 'deposit' and reference like ${`%${d.id}%`}`;
    expect(tx!.description).toContain('ZiG 330.00 at ZiG 32 per $1');
    expect(await wallet.ledgerIsBalanced()).toBe(true);
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { zigDepositsEnabled: false, zigPerUsd: 32 } });
  });

  it('InnBucks shows a QR code and a code; card opens the Dischub payment page', async () => {
    const p = await player('+263771400003');
    const ib = (await startDeposit(p.token, { method: 'innbucks', amountUsd: 3 })).json();
    expect(ib).toMatchObject({ status: 'pending', authCode: '123456789', qrCode: 'iVBORw0KGgo=' });
    expect(fake.lastCreate().body).toMatchObject({ payment_method: 'innbucks', sender: '0771400003', amount: 3 });
    const card = (await startDeposit(p.token, { method: 'card', amountUsd: 4 })).json();
    expect(card.redirectUrl).toBe(`https://dischub.co.zw/api/zimswitch/non/redirect/payment/to/${card.reference}`);
    expect(fake.lastCreate().body).toMatchObject({ payment_method: 'zimswitch' });
    fake.status = 'success';
    await pay.checkPending();
    expect(await wallet.balanceCents(p.id)).toBe(700);
  });

  it('a refused API key: players get a plain message, staff see what to fix; nothing is pending', async () => {
    const p = await player('+263771400004');
    fake.createStatus = 401;
    const r = await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ reason: 'payments_misconfigured', message: 'Online deposits are not available right now. Please try again later or contact support.' });
    const list = (await req('GET', '/api/admin/payments/deposits', { token: adminToken })).json();
    expect(list.data[0]).toMatchObject({ status: 'failed', provider: 'Dischub' });
    expect(list.data[0].error).toContain('Dischub refused the API key (401)');
    expect((await req('POST', '/api/admin/payments/test', { token: adminToken })).json()).toMatchObject({ ok: false });
    fake.createStatus = 201;
    expect((await req('POST', '/api/admin/payments/test', { token: adminToken })).json()).toEqual({ ok: true, message: 'Connected: Dischub accepted the API key and the merchant email. Deposits are ready.' });
  });

  it('checks numbers, limits and settings; unpaid deposits expire; staff can check one by hand', async () => {
    const p = await player('+263771400005');
    expect((await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0712345678' })).json().reason).toBe('bad_phone');
    expect((await startDeposit(p.token, { method: 'ecocash', amountUsd: 0.5, phone: '0771234567' })).json().reason).toBe('amount_too_low');
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { depositInnbucks: false } });
    expect((await startDeposit(p.token, { method: 'innbucks', amountUsd: 5 })).json().reason).toBe('method_unavailable');
    const d = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' })).json();
    fake.status = 'success';
    expect((await req('POST', `/api/admin/payments/deposits/${d.id}/check`, { token: adminToken })).json()).toEqual({ status: 'paid' });
    expect(await wallet.balanceCents(p.id)).toBe(500);
    fake.status = 'pending';
    const old = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' })).json();
    // EcoCash unpaid after 60 seconds: closed automatically (worker every 15 s, and the player's page on time).
    await pay.checkPending();
    expect((await handle.sql`select status from payments where id = ${old.id}`)[0]!.status).toBe('pending');
    await handle.sql`update payments set created_at = now() - interval '61 seconds' where id = ${old.id}`;
    await pay.checkPending();
    expect((await handle.sql`select status from payments where id = ${old.id}`)[0]!.status).toBe('expired');
    expect(await wallet.balanceCents(p.id)).toBe(500);
    // The player typed the PIN late: the closed deposit is checked again and still credited, once.
    fake.status = 'success';
    await pay.checkPending();
    expect((await handle.sql`select status from payments where id = ${old.id}`)[0]!.status).toBe('expired'); // checked at most every 2 minutes
    await handle.sql`update payments set last_checked_at = now() - interval '3 minutes' where id = ${old.id}`;
    await pay.checkPending();
    expect((await handle.sql`select status from payments where id = ${old.id}`)[0]!.status).toBe('paid');
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    await handle.sql`update payments set last_checked_at = null where id = ${old.id}`;
    await pay.checkPending();
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    // A closed deposit Dischub reports as failed becomes failed; after 2 hours it is no longer checked.
    fake.status = 'pending';
    const gone = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' })).json();
    const late = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' })).json();
    await handle.sql`update payments set created_at = now() - interval '2 minutes' where id in (${gone.id}, ${late.id})`;
    await pay.checkPending();
    await handle.sql`update payments set created_at = now() - interval '3 hours', last_checked_at = null where id = ${late.id}`;
    await handle.sql`update payments set last_checked_at = null where id = ${gone.id}`;
    fake.status = 'failed';
    await pay.checkPending();
    expect((await handle.sql`select status from payments where id = ${gone.id}`)[0]!.status).toBe('failed');
    expect((await handle.sql`select status from payments where id = ${late.id}`)[0]!.status).toBe('expired');
    // The player's own page closes an EcoCash deposit at 60 s, even before the worker runs.
    fake.status = 'pending';
    const watched = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 2, phone: '0771234567' })).json();
    await handle.sql`update payments set created_at = now() - interval '61 seconds' where id = ${watched.id}`;
    expect((await req('GET', `/api/v1/payments/deposits/${watched.id}`, { token: p.token })).json()).toMatchObject({ status: 'expired' });
    // InnBucks and card get 10 minutes (scan a code / type card details).
    const inn = (await startDeposit(p.token, { method: 'card', amountUsd: 2 })).json();
    await handle.sql`update payments set created_at = now() - interval '5 minutes' where id = ${inn.id}`;
    await pay.checkPending();
    expect((await handle.sql`select status from payments where id = ${inn.id}`)[0]!.status).toBe('pending');
    await handle.sql`update payments set created_at = now() - interval '11 minutes' where id = ${inn.id}`;
    await pay.checkPending();
    expect((await handle.sql`select status from payments where id = ${inn.id}`)[0]!.status).toBe('expired');
    // No PIN prompt: the player cancels. Someone else can't cancel it; a late payment is still added once.
    const before = await wallet.balanceCents(p.id);
    const mine = (await startDeposit(p.token, { method: 'ecocash', amountUsd: 3, phone: '0771234567' })).json();
    const other = await player('+263771400006');
    expect((await req('POST', `/api/v1/payments/deposits/${mine.id}/cancel`, { token: other.token })).statusCode).toBe(404);
    expect((await req('POST', `/api/v1/payments/deposits/${mine.id}/cancel`, { token: p.token })).json()).toMatchObject({ status: 'cancelled' });
    fake.status = 'success';
    await handle.sql`update payments set last_checked_at = now() - interval '3 minutes' where id = ${mine.id}`;
    await pay.checkPending();
    expect((await handle.sql`select status from payments where id = ${mine.id}`)[0]!.status).toBe('paid');
    expect(await wallet.balanceCents(p.id)).toBe(before + 300);
    // No limit on deposits waiting at once.
    fake.status = 'pending';
    for (let i = 0; i < 5; i++) expect((await startDeposit(p.token, { method: 'ecocash', amountUsd: 1, phone: '0771234567' })).statusCode).toBeLessThan(300);
    await dischubKeys({ DISCHUB_API_KEY: null });
    expect((await req('GET', '/api/v1/payments/options')).json()).toMatchObject({ depositsAvailable: false, methods: [] });
    expect((await startDeposit(p.token, { method: 'ecocash', amountUsd: 5, phone: '0771234567' })).json().reason).toBe('payments_not_ready');
  });
});

describe('EcoCash withdrawals', () => {
  const withdraw = (token: string, body: Record<string, unknown>) => req('POST', '/api/v1/payments/withdrawals', { token, body: { clientRequestId: rid(), ...body } });
  // The fee and free-bet rules are tested below.
  beforeEach(async () => {
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { withdrawalTurnoverPercent: 0, withdrawalForfeitsFreeBets: false } });
  });

  it('withdrawal days: on a day the owner did not tick, requests are refused and the screen says which days are open', async () => {
    const p = await player('+263771500099');
    await deposit(p.id, 20);
    const today = weekdayIn('Africa/Harare');
    const other = [(today + 2) % 7, (today + 4) % 7];
    const set = await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { withdrawalDays: other } });
    expect(set.statusCode, set.body).toBe(200);
    const opts = (await req('GET', '/api/v1/payments/options')).json();
    expect(opts).toMatchObject({ withdrawalOpenToday: false, withdrawalDaysText: withdrawalDaysText(other) });
    const r = await withdraw(p.token, { fullName: 'Tendai Moyo', ecocash: '0771234567', amountUsd: 5 });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ reason: 'withdrawal_day' });
    expect(r.json().message).toContain(withdrawalDaysText(other));
    expect(await wallet.balanceCents(p.id)).toBe(2000);
    // No days at all is refused; today ticked opens it again.
    expect((await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { withdrawalDays: [] } })).statusCode).toBe(400);
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { withdrawalDays: [today] } });
    expect((await req('GET', '/api/v1/payments/options')).json().withdrawalOpenToday).toBe(true);
    expect((await withdraw(p.token, { fullName: 'Tendai Moyo', ecocash: '0771234567', amountUsd: 5 })).statusCode).toBe(201);
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { withdrawalDays: [0, 1, 2, 3, 4, 5, 6] } });
  });

  it('admin transactions: every money movement, newest first, with the player\'s name and phone; filters by type and search', async () => {
    const p = await player('+263771500077');
    await handle.sql`update users set full_name = 'Chipo Dube' where id = ${p.id}`;
    await deposit(p.id, 20);
    await withdraw(p.token, { fullName: 'Chipo Dube', ecocash: '0771500077', amountUsd: 5 });
    const all = (await req('GET', '/api/admin/transactions?search=Chipo', { token: adminToken })).json();
    expect(all.total).toBe(2);
    expect(all.data[0]).toMatchObject({ kind: 'withdrawal', amountCents: -500, player: { id: p.id, name: 'Chipo Dube', phone: '+263771500077' } });
    expect(all.data[1]).toMatchObject({ kind: 'deposit', amountCents: 2000 });
    expect(all).toMatchObject({ inCents: 2000, outCents: 500 });
    const deps = (await req('GET', '/api/admin/transactions?kind=deposit&search=0771500077', { token: adminToken })).json();
    expect(deps.data.map((t: { kind: string }) => t.kind)).toEqual(['deposit']);
    expect((await req('GET', '/api/admin/transactions', { token: p.token })).statusCode).toBe(401);
  });

  it('a new Econet 079 number registers and withdraws to EcoCash', async () => {
    const p = await player('+263791500001');
    expect((await req('GET', '/api/v1/me', { token: p.token })).json().phone).toBe('+263791500001');
    await deposit(p.id, 10);
    const r = await withdraw(p.token, { fullName: 'Tendai Moyo', ecocash: '079 150 0001', amountUsd: 5 });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ ecocashNumber: '+263791500001' });
    // NetOne numbers are still not EcoCash.
    const bad = await withdraw(p.token, { fullName: 'Tendai Moyo', ecocash: '0711234567', amountUsd: 1 });
    expect(bad.json()).toMatchObject({ reason: 'bad_phone', message: 'Enter a valid EcoCash number (077…, 078… or 079…)' });
  });

  it('the amount is held at once; staff approve after sending it, or reject and it comes back', async () => {
    const p = await player('+263771500001');
    await deposit(p.id, 30);
    const r = await withdraw(p.token, { fullName: 'Tendai Moyo', ecocash: '0771 234 567', amountUsd: 12.5 });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ status: 'pending', amountCents: 1250, ecocashNumber: '+263771234567', fullName: 'Tendai Moyo' });
    expect(await wallet.balanceCents(p.id)).toBe(1750); // held: can't be bet

    const list = (await req('GET', '/api/admin/payments/withdrawals?status=pending', { token: adminToken })).json();
    expect(list.pending).toEqual({ count: 1, amountCents: 1250 });
    const approve = await req('POST', `/api/admin/payments/withdrawals/${r.json().id}/approve`, { token: adminToken, body: { note: 'MP241202.1234.A00001' } });
    expect(approve.json()).toMatchObject({ status: 'paid' });
    expect(await wallet.balanceCents(p.id)).toBe(1750);
    expect((await req('POST', `/api/admin/payments/withdrawals/${r.json().id}/reject`, { token: adminToken, body: {} })).json().reason).toBe('already_decided');
    const [n] = await handle.sql`select body from notifications where user_id = ${p.id} and kind = 'withdrawal'`;
    expect(n!.body).toContain('$12.50 has been sent to your EcoCash');

    const r2 = await withdraw(p.token, { fullName: 'Tendai Moyo', ecocash: '0771234567', amountUsd: 5 });
    expect(await wallet.balanceCents(p.id)).toBe(1250);
    await req('POST', `/api/admin/payments/withdrawals/${r2.json().id}/reject`, { token: adminToken, body: { note: 'Name does not match EcoCash' } });
    expect(await wallet.balanceCents(p.id)).toBe(1750); // returned
    const mine = (await req('GET', '/api/v1/payments/withdrawals', { token: p.token })).json();
    expect(mine.map((w: { status: string }) => w.status)).toEqual(['rejected', 'paid']);
    expect(mine[0].note).toBe('Name does not match EcoCash');
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('staff type the amount they sent (EcoCash has no cents); the rest goes straight back to the player', async () => {
    const p = await player('+263771500003');
    await deposit(p.id, 30);
    const r = await withdraw(p.token, { fullName: 'Tendai Moyo', ecocash: '0771234567', amountUsd: 12.75 });
    expect(await wallet.balanceCents(p.id)).toBe(1725);
    const id = r.json().id;
    // More than asked, or nothing, is refused.
    expect((await req('POST', `/api/admin/payments/withdrawals/${id}/approve`, { token: adminToken, body: { sentCents: 1300 } })).json().reason).toBe('bad_sent_amount');
    expect((await req('POST', `/api/admin/payments/withdrawals/${id}/approve`, { token: adminToken, body: { sentCents: 0 } })).statusCode).toBe(400);
    const ok = await req('POST', `/api/admin/payments/withdrawals/${id}/approve`, { token: adminToken, body: { sentCents: 1200, note: 'MP1' } });
    expect(ok.json()).toMatchObject({ status: 'paid', amountCents: 1275, sentCents: 1200 });
    expect(await wallet.balanceCents(p.id)).toBe(1725 + 75); // 75c back
    expect(await wallet.ledgerIsBalanced()).toBe(true);
    const [n] = await handle.sql`select body from notifications where user_id = ${p.id} and kind = 'withdrawal' order by id desc limit 1`;
    expect(n!.body).toBe('$12.00 has been sent to your EcoCash. The other $0.75 is back in your balance.');
    const mine = (await req('GET', '/api/v1/payments/withdrawals', { token: p.token })).json();
    expect(mine[0]).toMatchObject({ status: 'paid', amountCents: 1275, sentCents: 1200 });
    // Reports and the player's totals count what was really sent.
    expect((await req('GET', `/api/admin/players/${p.id}`, { token: adminToken })).json().money.withdrawnCents).toBe(1200);
    const rep = (await req('GET', '/api/admin/analytics?period=today', { token: adminToken })).json();
    expect(rep.money.withdrawalsCents).toBe(1200);
    // Without an amount, the full amount counts as sent (as before).
    const r2 = await withdraw(p.token, { fullName: 'Tendai Moyo', ecocash: '0771234567', amountUsd: 5 });
    expect((await req('POST', `/api/admin/payments/withdrawals/${r2.json().id}/approve`, { token: adminToken, body: {} })).json()).toMatchObject({ sentCents: 500 });
  });

  it('refuses more than the balance, non-EcoCash numbers and amounts outside the limits; a double tap makes one request', async () => {
    const p = await player('+263771500002');
    await deposit(p.id, 10);
    expect((await withdraw(p.token, { fullName: 'Rudo Banda', ecocash: '0771234567', amountUsd: 11 })).json().reason).toBe('insufficient_funds');
    expect((await withdraw(p.token, { fullName: 'Rudo Banda', ecocash: '0712345678', amountUsd: 5 })).json().reason).toBe('bad_phone');
    expect((await withdraw(p.token, { fullName: 'Rudo Banda', ecocash: '0771234567', amountUsd: 0.5 })).json().reason).toBe('amount_too_low');
    expect((await withdraw(p.token, { fullName: 'R', ecocash: '0771234567', amountUsd: 5 })).statusCode).toBe(400);
    const body = { fullName: 'Rudo Banda', ecocash: '0771234567', amountUsd: 4, clientRequestId: 'same-request-1234' };
    const a = (await req('POST', '/api/v1/payments/withdrawals', { token: p.token, body })).json();
    const b = (await req('POST', '/api/v1/payments/withdrawals', { token: p.token, body })).json();
    expect(a.id).toBe(b.id);
    expect(await wallet.balanceCents(p.id)).toBe(600);
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { withdrawalsEnabled: false } });
    expect((await withdraw(p.token, { fullName: 'Rudo Banda', ecocash: '0771234567', amountUsd: 1 })).json().reason).toBe('withdrawals_disabled');
  });
});

describe('withdrawal fee and free bets', () => {
  const withdraw = (token: string, amountUsd: number, extra: Record<string, unknown> = {}) =>
    req('POST', '/api/v1/payments/withdrawals', { token, body: { clientRequestId: rid(), fullName: 'Tendai Moyo', ecocash: '0771234567', amountUsd, ...extra } });
  const check = async (token: string) => (await req('GET', '/api/v1/payments/withdrawal-check', { token })).json();
  /** A free bet received (e.g. from a deposit promotion), already used so only the fee rule shows. */
  const gotFreeBet = (userId: number) => handle.db.insert(freeBets).values({ userId, amountCents: 100, status: 'used', expiresAt: new Date(Date.now() + 86_400_000), source: 'Promotion: deposit free bets' });

  it('no free bets received: no fee, whatever was bet', async () => {
    const p = await player('+263771700006');
    await deposit(p.id, 20);
    expect(await check(p.token)).toMatchObject({ depositsCents: 2000, stakedCents: 0, neededCents: 0, feePercent: 0, freeBets: 0 });
    const w = await withdraw(p.token, 20);
    expect(w.statusCode).toBe(201);
    expect(w.json()).toMatchObject({ amountCents: 2000, feeCents: 0 });
  });

  it('never a withdrawal fee: not after free bets, not with nothing bet, not even with an old fee setting saved', async () => {
    const p = await player('+263771700001');
    await deposit(p.id, 20);
    await gotFreeBet(p.id);
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { withdrawalFeePercent: 25 } });
    await handle.sql`update app_settings set value = jsonb_set(value, '{withdrawalFeeBp}', '2500') where key = 'betting'`;
    expect(await check(p.token)).toMatchObject({ depositsCents: 2000, stakedCents: 0, neededCents: 0, leftToBetCents: 0, feePercent: 0, availableCents: 2000 });
    const w = await withdraw(p.token, 10);
    expect(w.statusCode, w.body).toBe(201);
    expect(w.json()).toMatchObject({ amountCents: 1000, feeCents: 0, status: 'pending' });
    expect(await wallet.balanceCents(p.id)).toBe(1000);
    const list = (await req('GET', '/api/admin/payments/withdrawals?status=pending', { token: adminToken })).json();
    expect(list.pending).toEqual({ count: 1, amountCents: 1000 }); // staff send the full $10
    await req('POST', `/api/admin/payments/withdrawals/${w.json().id}/reject`, { token: adminToken, body: { note: 'test' } });
    expect(await wallet.balanceCents(p.id)).toBe(2000);
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('withdrawing cancels unused free bets and takes back free-bet winnings (always: it cannot be switched off)', async () => {
    await req('PATCH', '/api/admin/settings/betting', { token: adminToken, body: { withdrawalForfeitsFreeBets: false } });
    const p = await player('+263771700004');
    const fb = async (cents: number) => (await handle.db.insert(freeBets).values({ userId: p.id, amountCents: cents, expiresAt: new Date(Date.now() + 86_400_000), source: 'Promotion: test' }).returning({ id: freeBets.id }))[0]!.id;
    const used = await fb(500);
    const m = await match();
    const t = await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: [{ selectionId: m.home.id, odds: 2 }], stake: 5, freeBetId: used, clientRequestId: rid() } });
    expect(t.statusCode).toBe(201);
    await finish(m.eventId, 1, 0);
    expect(await wallet.balanceCents(p.id)).toBe(500); // free-bet winnings
    const unused = await fb(300);
    await deposit(p.id, 10);
    // Bet half of the deposit so only the free-bet rule applies.
    const m2 = await match('B');
    await place(p.token, [{ selectionId: m2.home.id, odds: 2 }], 5);
    expect(await check(p.token)).toMatchObject({ feePercent: 0, freeBets: 1, freeBetsCents: 300, freeBetWinningsCents: 500, availableCents: 500 });
    expect((await withdraw(p.token, 6, { acceptTerms: true })).json()).toMatchObject({ reason: 'insufficient_funds' });
    // No question first: it all happens with the request, and the player is notified.
    const w = await withdraw(p.token, 5);
    expect(w.json()).toMatchObject({ amountCents: 500, feeCents: 0, forfeitedCents: 500 });
    const notes = await handle.sql`select title from notifications where user_id = ${p.id} and kind = 'bonus' order by id`;
    expect(notes.map((n) => n.title)).toEqual(['Free bets cancelled', 'Bonus money taken back']);
    expect(await wallet.balanceCents(p.id)).toBe(0);
    const [left] = await handle.sql`select status from free_bets where id = ${unused}`;
    expect(left!.status).toBe('cancelled');
    // Never taken twice.
    expect(await check(p.token)).toMatchObject({ freeBets: 0, freeBetWinningsCents: 0 });
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('withdrawing within 10 hours of a bonus takes back the bonus, bonus-ticket winnings and open bonus tickets, then notifies', async () => {
    const p = await player('+263771700006');
    const give = (cents: number) => handle.db.transaction((tx) => app.get(BonusService).credit(tx, { userId: p.id, amountCents: cents, source: 'Promotion: test', reference: `test:${rid()}`, expiresAt: new Date(Date.now() + 86_400_000) }));
    const bonusTicket = async (tag: string, stake: number) => {
      const ms = [await match(`${tag}A`), await match(`${tag}B`), await match(`${tag}C`)];
      const t = await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: ms.map((m) => ({ selectionId: m.home.id, odds: 2 })), stake, clientRequestId: rid(), useBonus: true } });
      expect(t.statusCode, t.body).toBe(201);
      return { ms, id: t.json().id as number };
    };
    await give(1000);
    const won = await bonusTicket('W', 10);
    for (const m of won.ms) await finish(m.eventId, 1, 0);
    const winnings = await wallet.balanceCents(p.id);
    expect(winnings).toBeGreaterThan(0);
    await give(300);
    const open = await bonusTicket('O', 3); // still open when the player withdraws
    await give(400); // unused bonus money
    // A used free bet on a ticket that is still open.
    const [fb] = await handle.db.insert(freeBets).values({ userId: p.id, amountCents: 200, expiresAt: new Date(Date.now() + 86_400_000), source: 'Promotion: test' }).returning({ id: freeBets.id });
    const fm = await match('FO');
    const ft = await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: [{ selectionId: fm.home.id, odds: 2 }], stake: 2, freeBetId: fb!.id, clientRequestId: rid() } });
    expect(ft.statusCode, ft.body).toBe(201);
    await deposit(p.id, 10);
    expect(await check(p.token)).toMatchObject({ bonusCents: 400, freeBetWinningsCents: winnings, availableCents: 1000 });

    const w = await withdraw(p.token, 5);
    expect(w.statusCode, w.body).toBe(201);
    expect(await wallet.balanceCents(p.id)).toBe(500); // $10 deposit − $5; bonus winnings taken back
    expect(await wallet.bonusBalanceCents(p.id)).toBe(0);
    const [t] = await handle.sql`select status, payout_cents, void_reason from tickets where id = ${open.id}`;
    expect(t).toMatchObject({ status: 'void', payout_cents: '0' });
    expect(t!.void_reason).toContain('withdrawal');
    // The cancelled ticket can no longer pay out.
    for (const m of open.ms) await finish(m.eventId, 1, 0);
    expect(await wallet.balanceCents(p.id)).toBe(500);
    const [note] = await handle.sql`select title, body from notifications where user_id = ${p.id} and kind = 'bonus'`;
    expect(note).toMatchObject({ title: 'Bonus money taken back' });
    expect(note!.body).toContain('2 open tickets paid with a free bet or bonus money were cancelled');
    const [usedFb] = await handle.sql`select status from free_bets where id = ${fb!.id}`;
    expect(usedFb!.status).toBe('cancelled');
    // "Cancelled free bets" in the player's bets list.
    const cancelled = (await req('GET', '/api/v1/tickets?status=cancelled_free', { token: p.token })).json();
    expect(cancelled.data.map((x: { id: number }) => x.id).sort()).toEqual([open.id, ft.json().id].sort());
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });

  it('more than 10 hours after the bonus, bonus-ticket winnings stay withdrawable (the bonus balance is still taken back)', async () => {
    const p = await player('+263771700007');
    await handle.db.transaction((tx) => app.get(BonusService).credit(tx, { userId: p.id, amountCents: 1000, source: 'Promotion: test', reference: `test:${rid()}`, expiresAt: new Date(Date.now() + 86_400_000) }));
    const ms = [await match('LA'), await match('LB'), await match('LC')];
    expect((await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: ms.map((m) => ({ selectionId: m.home.id, odds: 2 })), stake: 10, clientRequestId: rid(), useBonus: true } })).statusCode).toBe(201);
    for (const m of ms) await finish(m.eventId, 1, 0);
    const winnings = await wallet.balanceCents(p.id);
    await handle.sql`update bonus_grants set created_at = now() - interval '11 hours' where user_id = ${p.id}`;
    expect(await check(p.token)).toMatchObject({ freeBetWinningsCents: 0, availableCents: winnings });
    expect((await withdraw(p.token, 5)).statusCode).toBe(201);
    expect(await wallet.balanceCents(p.id)).toBe(winnings - 500);
  });

  it('free-bet winnings already lost are only taken back up to the balance', async () => {
    const p = await player('+263771700005');
    const [row] = await handle.db.insert(freeBets).values({ userId: p.id, amountCents: 500, expiresAt: new Date(Date.now() + 86_400_000), source: 'Promotion: test' }).returning({ id: freeBets.id });
    const m = await match();
    const t = await req('POST', '/api/v1/tickets', { token: p.token, body: { selections: [{ selectionId: m.home.id, odds: 2 }], stake: 5, freeBetId: row!.id, clientRequestId: rid() } });
    expect(t.statusCode).toBe(201);
    await finish(m.eventId, 1, 0); // +$5
    const m2 = await match('B');
    expect((await place(p.token, [{ selectionId: m2.home.id, odds: 2 }], 4)).statusCode).toBe(201);
    await finish(m2.eventId, 0, 1); // lost $4: $1 left
    expect(await wallet.balanceCents(p.id)).toBe(100);
    expect(await check(p.token)).toMatchObject({ freeBetWinningsCents: 100, availableCents: 0 });
    expect(await wallet.ledgerIsBalanced()).toBe(true);
  });
});
