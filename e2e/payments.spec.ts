import { weekdayIn, withdrawalDaysText } from '@betpro/shared';
import { createServer, type Server } from 'node:http';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const API = 'http://localhost:4100/api';
const PHONE = '+263771239980';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

test.beforeAll(async ({ request }, info) => {
  if (info.project.name !== 'desktop') return;
  let id = 0;
  await withDb(async (h) => {
    await h.sql`delete from withdrawals`;
    await h.sql`delete from payments where user_id in (select id from users where phone = ${PHONE})`;
    await h.sql`delete from free_bets where user_id in (select id from users where phone = ${PHONE})`;
    await h.sql`delete from admin_users where email = 'pay@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'pay@betpro.test', passwordHash: await hashPassword('pay-pass-12345'), role: 'owner' });
    const [u] = await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Tendai Moyo', passwordHash: await hashPassword('paypass123', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: users.phone, set: { status: 'active' } })
      .returning();
    id = u!.id;
  });
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'pay@betpro.test', password: 'pay-pass-12345' } })).json()).token;
  // Deposits and withdrawals switched on (other test runs may have switched them off).
  await request.patch(`${API}/admin/settings/betting`, { headers: { authorization: `Bearer ${token}` }, data: { reset: ['withdrawalsEnabled', 'withdrawalDays', 'minWithdrawalCents', 'maxWithdrawalCents', 'withdrawalTurnoverBp', 'withdrawalFeeBp', 'withdrawalForfeitsFreeBets'] } });
  await request.post(`${API}/admin/players/${id}/wallet`, { headers: { authorization: `Bearer ${token}` }, data: { type: 'deposit', amountUsd: 20, note: 'cash', requestId: `pay-${Date.now()}` } });
});

async function adminLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('pay@betpro.test');
  await page.getByLabel('Password').fill('pay-pass-12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}
async function playerLogin(page: Page, balance: string | RegExp = 'Balance $20.00') {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('0771239980');
  await page.getByLabel('Password', { exact: true }).fill('paypass123');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: balance }).first()).toBeVisible();
}

/** A stand-in Dischub on port 4199 (the API is pointed at it in playwright.config.ts). */
const dischub = { status: 'pending' as 'pending' | 'success' | 'failed', orders: [] as Record<string, unknown>[] };
let dischubServer: Server | null = null;
test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'desktop') return;
  dischubServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as Record<string, unknown>;
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/orders/create/') {
        dischub.orders.push(body);
        res.statusCode = 201;
        return res.end(JSON.stringify({ status: 'success', response_code: 201, ecocash_status: 'PENDING SUBSCRIBER VALIDATION', ...(body.payment_method === 'innbucks' ? { qrcode: 'iVBORw0KGgo=', code: '987654321' } : {}) }));
      }
      const order = dischub.orders.find((o) => o.order_id === body.order_id);
      if (body.recipient !== 'merchant@betpro.test') { res.statusCode = 400; return res.end(JSON.stringify({ message: 'missing or invalid required keys in request data' })); }
      res.end(JSON.stringify({ order_id: body.order_id, recipient: 'betprostar', status: dischub.status, currency: String(order?.currency ?? 'USD'), amount: String(order?.amount ?? 0), status_reason: null }));
    });
  });
  await new Promise<void>((ok) => dischubServer!.listen(4199, ok));
});
test.afterAll(async () => {
  await new Promise((ok) => (dischubServer ? dischubServer.close(ok) : ok(null)));
});
async function dischubKeys(request: APIRequestContext, on: boolean) {
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'pay@betpro.test', password: 'pay-pass-12345' } })).json()).token;
  const values = on ? { DISCHUB_API_KEY: 'dk_e2e_0123456789abcdef', DISCHUB_MERCHANT_EMAIL: 'merchant@betpro.test' } : { DISCHUB_API_KEY: null, DISCHUB_MERCHANT_EMAIL: null };
  expect((await request.put(`${API}/admin/integrations`, { headers: { authorization: `Bearer ${token}` }, data: { values } })).ok()).toBe(true);
  await request.patch(`${API}/admin/settings/betting`, { headers: { authorization: `Bearer ${token}` }, data: { reset: ['depositEcocash', 'depositInnbucks', 'depositCard', 'minDepositCents', 'maxDepositCents'] } });
}

test('deposit sheet without Dischub keys: cash only, online methods coming soon', async ({ page, request }) => {
  await dischubKeys(request, false);
  await playerLogin(page);
  await page.getByRole('link', { name: 'Deposit' }).first().click();
  await expect(page).toHaveURL(/\/deposit/);
  const methods = page.getByRole('radiogroup', { name: 'Payment method' });
  await expect(methods.getByRole('radio')).toHaveCount(1);
  await expect(methods.getByRole('radio', { name: 'Cash deposit, Via agent' })).toHaveAttribute('aria-checked', 'true');
  for (const name of ['EcoCash', 'InnBucks', 'Visa / Mastercard', 'OneMoney', "O'mari", 'USDT (crypto)']) await expect(methods.getByText(`${name}: coming soon`)).toBeAttached();
  await expect(page.getByText('Online deposits are not available right now. You can still pay with cash.')).toBeVisible();
  await expect(page.getByText(/Paynow|paste/i)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Cash deposit' })).toContainText('+263771239980');
  await expect(page.getByRole('link', { name: 'Message support' })).toBeVisible();
});

test('withdraw: full name, EcoCash number and amount; waits for approval; staff approve or reject', async ({ page, browser }) => {
  await playerLogin(page);
  await page.goto('/deposit');
  await page.getByRole('tab', { name: 'Withdraw' }).click();
  await expect(page.getByRole('heading', { name: 'Withdraw funds' })).toBeVisible();
  await expect(page.getByLabel('Full name')).toHaveValue('Tendai Moyo');
  await expect(page.getByLabel('EcoCash number')).toHaveValue('077 123 9980');
  await page.getByLabel('Amount (USD)').fill('25');
  await expect(page.getByText('This is more than your balance')).toBeVisible();
  // Even after free bets (already used) and with nothing bet: no withdrawal fee, the full amount is sent.
  await withDb((h) => h.sql`insert into free_bets (user_id, amount_cents, status, expires_at, source) select id, 100, 'used', now() + interval '1 day', 'Promotion: deposit free bets' from users where phone = ${PHONE}`);
  await page.goto('/deposit?tab=withdraw');
  await page.getByLabel('Amount (USD)').fill('7.50');
  await expect(page.getByTestId('withdraw-terms')).toHaveCount(0);
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Waiting for approval' })).toContainText('Withdrawals take 2 to 5 minutes once approved.');
  await expect(page.getByText(/Withdrawal fee/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Balance $12.50' })).toBeVisible(); // held until staff decide
  await expect(page.getByRole('region', { name: 'My withdrawals' })).toContainText('Waiting for approval');

  const admin = await browser.newPage();
  await adminLogin(admin);
  // "Withdrawals" sits near the top of the admin menu with the number waiting, beside "Support".
  const menu = admin.getByRole('navigation', { name: 'Admin' });
  await expect(menu.getByRole('link', { name: /^Support/ })).toBeVisible();
  const wLink = menu.getByRole('link', { name: /^Withdrawals/ });
  await expect(wLink).toContainText('1');
  await wLink.click();
  await expect(admin).toHaveURL(`${ADMIN}/withdrawals`);
  await expect(admin.getByRole('heading', { name: 'Withdrawals' })).toBeVisible();
  await expect(admin.getByText('1 waiting for approval, $7.50 in total')).toBeVisible();
  // Transactions: every money movement, newest first, with the player's name and number.
  await admin.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Transactions' }).click();
  await expect(admin.getByRole('heading', { name: 'Transactions' })).toBeVisible();
  const first = admin.getByTestId('tx-row').first();
  await expect(first).toContainText('Withdrawal');
  await expect(first).toContainText('+263771239980');
  await admin.goto(`${ADMIN}/withdrawals`);
  const row = admin.getByRole('row', { name: /Tendai Moyo/ });
  await expect(row).toContainText('0771239980');
  await expect(row).not.toContainText('fee');
  await row.getByRole('button', { name: 'Approve' }).click();
  // EcoCash has no cents: whole dollars are suggested; the rest goes back to the player.
  await expect(row.getByLabel(/Amount sent for withdrawal/)).toHaveValue('7');
  await expect(row.getByTestId('withdrawal-back')).toHaveText("$0.50 goes back to the player's balance.");
  await row.getByLabel(/EcoCash reference/).fill('MP241202.1530.A12345');
  await row.getByRole('button', { name: 'I have sent it' }).click();
  await expect(admin.getByText('0 waiting for approval')).toBeVisible();
  await admin.goto(`${ADMIN}/withdrawals?status=paid`);
  await expect(admin.getByTestId('withdrawal-sent').first()).toContainText('sent $7.00 · $0.50 back to player');

  await page.goto('/deposit?tab=withdraw');
  await expect(page.getByRole('region', { name: 'My withdrawals' })).toContainText('Sent to EcoCash');
  await expect(page.getByRole('region', { name: 'My withdrawals' })).toContainText('$7.00 sent · $0.50 back in balance');
  await expect(page.getByRole('link', { name: 'Balance $13.00' })).toBeVisible();

  // A second request (nothing deposited since the last withdrawal: no fee), rejected: the money comes back.
  await page.getByLabel('Amount (USD)').fill('5');
  await expect(page.getByTestId('withdraw-terms')).toHaveCount(0);
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('link', { name: 'Balance $8.00' })).toBeVisible();
  await admin.goto(`${ADMIN}/payments`);
  const row2 = admin.getByRole('row', { name: /Tendai Moyo/ });
  await row2.getByRole('button', { name: 'Reject' }).click();
  await row2.getByLabel(/Reason for rejecting/).fill('Name does not match EcoCash');
  await row2.getByRole('button', { name: 'Reject & return money' }).click();
  await expect(admin.getByText('0 waiting for approval')).toBeVisible();
  await page.goto('/deposit?tab=withdraw');
  await expect(page.getByRole('link', { name: 'Balance $13.00' })).toBeVisible();
  const mine = page.getByRole('region', { name: 'My withdrawals' });
  await expect(mine).toContainText('Not approved');
  await expect(mine).toContainText('Name does not match EcoCash');

});

test('withdrawal days: on a day that is not ticked, players see which days are open', async ({ page, request }) => {
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'pay@betpro.test', password: 'pay-pass-12345' } })).json()).token;
  const today = weekdayIn('Africa/Harare');
  const open = [(today + 1) % 7, (today + 3) % 7];
  expect((await request.patch(`${API}/admin/settings/betting`, { headers: { authorization: `Bearer ${token}` }, data: { withdrawalDays: open } })).status()).toBe(200);
  await playerLogin(page, /^Balance \$/);
  await page.goto('/deposit?tab=withdraw');
  const closed = page.getByTestId('withdraw-closed-today');
  await expect(closed).toContainText('Withdrawals are closed today');
  await expect(closed).toContainText(withdrawalDaysText(open));
  await expect(page.getByLabel('Amount (USD)')).toHaveCount(0);
  await request.patch(`${API}/admin/settings/betting`, { headers: { authorization: `Bearer ${token}` }, data: { withdrawalDays: [0, 1, 2, 3, 4, 5, 6] } });
});

test('ZiG deposit: pay in ZiG, the USD equivalent at the admin rate is added to the balance', async ({ page, request }) => {
  await dischubKeys(request, true);
  const token = (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'pay@betpro.test', password: 'pay-pass-12345' } })).json()).token;
  const settings = (data: Record<string, unknown>) => request.patch(`${API}/admin/settings/betting`, { headers: { authorization: `Bearer ${token}` }, data });
  dischub.status = 'pending';
  await playerLogin(page, /^Balance \$/);
  // Off: no currency choice.
  await page.goto('/deposit');
  await expect(page.getByLabel('Deposit amount in USD')).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Pay in' })).toHaveCount(0);

  expect((await settings({ zigDepositsEnabled: true, zigPerUsd: 32 })).ok()).toBe(true);
  const before = Number((await page.getByRole('link', { name: /^Balance \$/ }).first().innerText()).replace(/[^\d.]/g, ''));
  await page.goto('/deposit');
  await page.getByRole('radiogroup', { name: 'Pay in' }).getByRole('radio', { name: 'Zimbabwe Gold (ZiG)' }).click();
  await expect(page.getByText('ZiG is changed at ZiG 32 = $1 when the payment arrives.')).toBeVisible();
  await page.getByLabel('Deposit amount in ZiG').fill('320');
  await expect(page.getByTestId('zig-receive')).toHaveText('You receive $10.00');
  await page.getByRole('button', { name: 'Deposit ZiG 320.00' }).click();
  await expect(page.getByText('Approve the ZiG 320.00 EcoCash payment on your phone with your PIN.')).toBeVisible();
  await expect(page.getByText('$10.00 will be added to your balance.')).toBeVisible();
  expect(dischub.orders.at(-1)).toMatchObject({ payment_method: 'ecocash', amount: 320, currency: 'ZWG' });

  dischub.status = 'success';
  await expect(page.getByText('Deposit received')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Your ZiG 320.00 was changed to $10.00 and added to your balance.')).toBeVisible();
  await expect(page.getByRole('link', { name: `Balance $${(before + 10).toFixed(2)}` })).toBeVisible();
  await settings({ reset: ['zigDepositsEnabled', 'zigPerUsdMilli'] });
});

test('EcoCash through Dischub: approve on the phone, then the balance goes up; staff see it in Payments', async ({ page, request }) => {
  await dischubKeys(request, true);
  dischub.status = 'pending';
  await playerLogin(page, /^Balance \$/);
  const before = Number((await page.getByRole('link', { name: /^Balance \$/ }).first().getAttribute('aria-label') ?? (await page.getByRole('link', { name: /^Balance \$/ }).first().innerText())).replace(/[^\d.]/g, ''));
  await page.goto('/deposit');
  const methods = page.getByRole('radiogroup', { name: 'Payment method' });
  for (const name of ['Cash deposit, Via agent', 'EcoCash, Instant', 'InnBucks, Instant', 'Visa / Mastercard, 1–2 min']) await expect(methods.getByRole('radio', { name })).toHaveCount(1);
  await expect(methods.getByRole('radio', { name: /EcoCash/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByLabel('EcoCash number')).toHaveValue('077 123 9980');
  await page.getByLabel('Deposit amount in USD').fill('7');
  await page.getByRole('button', { name: 'Deposit $7.00' }).click();
  await expect(page.getByText('Check your phone')).toBeVisible();
  await expect(page.getByText('Approve the $7.00 EcoCash payment on your phone with your PIN.')).toBeVisible();
  await expect(page.getByTestId('deposit-countdown')).toContainText(/Closes automatically in \d+ s if no PIN is entered/);
  await expect(page.getByRole('button', { name: 'No PIN prompt? Cancel deposit' })).toBeVisible();
  expect(dischub.orders.at(-1)).toMatchObject({ payment_method: 'ecocash', amount: 7, sender: '0771239980', recipient: 'merchant@betpro.test' });

  dischub.status = 'success';
  await expect(page.getByText('Deposit received')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('$7.00 has been added to your balance.')).toBeVisible();
  await expect(page.getByRole('link', { name: `Balance $${(before + 7).toFixed(2)}` })).toBeVisible();

  // No PIN prompt arrived: the player cancels the deposit.
  dischub.status = 'pending';
  await page.goto('/deposit');
  await page.getByLabel('Deposit amount in USD').fill('3');
  await page.getByRole('button', { name: 'Deposit $3.00' }).click();
  await page.getByRole('button', { name: 'No PIN prompt? Cancel deposit' }).click();
  await expect(page.getByText('Payment cancelled')).toBeVisible();
  await expect(page.getByText('You cancelled this deposit. If you already entered your PIN, the money will still be added.')).toBeVisible();

  // InnBucks shows the QR code and the code.
  dischub.status = 'pending';
  await page.goto('/deposit');
  await methods.getByRole('radio', { name: /InnBucks/ }).click();
  await page.getByLabel('Deposit amount in USD').fill('2');
  await page.getByRole('button', { name: 'Deposit $2.00' }).click();
  await expect(page.getByRole('img', { name: 'InnBucks QR code' })).toBeVisible();
  await expect(page.getByText('987654321')).toBeVisible();

  // Card: Dischub's card form is shown inside our page; the player is not sent to another site.
  await page.goto('/deposit');
  await methods.getByRole('radio', { name: /Visa/ }).click();
  await page.getByLabel('Deposit amount in USD').fill('3');
  await page.getByRole('button', { name: 'Deposit $3.00' }).click();
  await expect(page.getByTitle('Card payment')).toHaveAttribute('src', /\/api\/zimswitch\/non\/redirect\/payment\/to\/BPSD\d+T/);
  await expect(page).toHaveURL(/\/deposit/);

  const admin = await page.context().browser()!.newPage();
  await adminLogin(admin);
  await admin.goto(`${ADMIN}/payments?view=deposits`);
  await expect(admin.getByRole('heading', { name: 'Payments' })).toBeVisible();
  const rows = admin.getByRole('row');
  await expect(rows.filter({ hasText: '$7.00' }).first()).toContainText('paid');
  await expect(rows.filter({ hasText: '$2.00' }).first()).toContainText('pending');
  await expect(rows.filter({ hasText: '$3.00' }).first()).toContainText('Card (ZimSwitch)');
  await expect(rows.filter({ hasText: '$2.00' }).first().getByRole('button', { name: 'Check with Dischub' })).toBeVisible();
  await admin.close();
  await dischubKeys(request, false);
});
