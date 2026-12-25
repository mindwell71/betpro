import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const PHONE = '+263771239500';
const LOCAL = '0771239500';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Promotions flow covered on desktop');

const cleanPromos = () =>
  withDb(async (h) => {
    await h.sql`truncate promotion_grants, promotions, agent_competitions restart identity cascade`;
    await h.sql`delete from free_bets`;
  });

test.beforeAll(async () => {
  await clearFixtures();
  await insertSampleFixtures();
  await cleanPromos();
  await withDb(async (h) => {
    await h.sql`delete from users where phone = ${PHONE}`;
    await h.sql`delete from admin_users where email = 'promo@betpro.test'`;
    await h.db.insert(users).values({ phone: PHONE, countryCode: 'ZW', fullName: 'Tendai Promo', passwordHash: await hashPassword('promopass1', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
    await h.db.insert(adminUsers).values({ email: 'promo@betpro.test', passwordHash: await hashPassword('promo-pass-123'), role: 'admin' });
  });
});
// Leave no active promotion behind for the other test files.
test.afterAll(cleanPromos);

async function adminLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('promo@betpro.test');
  await page.getByLabel('Password').fill('promo-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('staff create a deposit bonus, and a free bet offer that every player can claim', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('link', { name: 'Promotions' }).first().click();
  await page.getByLabel('Name (players see it)').fill('Welcome bonus');
  await page.getByRole('button', { name: 'Create promotion' }).click();
  await expect(page.getByRole('status')).toContainText('Promotion saved');
  const row = page.getByRole('row', { name: /Welcome bonus/ });
  await expect(row).toContainText('100% bonus on your first deposit up to $20.00');
  await expect(row).toContainText('Active');

  // Free bets are not given to chosen players; this offer (same rule for everyone) gives one.
  await page.getByRole('link', { name: 'Free bets' }).first().click();
  await expect(page.getByLabel('Player phone')).toHaveCount(0);
  await withDb(async (h) => {
    const now = Date.now();
    await h.sql`insert into promotions (type, name, active, starts_at, ends_at, rules) values ('offer', 'Free bet Friday', true, ${new Date(now - 60_000).toISOString()}, ${new Date(now + 86_400_000).toISOString()}, ${JSON.stringify({ reward: 'free_bet', amountCents: 500, freeBetMinOddsMilli: 1500, target: 'none', targetValue: 0, useBy: new Date(now + 2 * 86_400_000).toISOString() })}::jsonb)`;
  });
});

test('the player sees promotions and bets with the free bet without paying', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(LOCAL);
  await page.getByLabel('Password', { exact: true }).fill('promopass1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'Balance $0.00' })).toBeVisible();

  await page.goto('/promotions');
  await expect(page.getByRole('heading', { name: 'Welcome bonus' })).toBeVisible();
  await page.getByRole('button', { name: 'Claim' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Claimed' })).toContainText('free bet');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Your free bets' })).toContainText('$5.00');

  await page.goto('/');
  await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
  await slip.getByRole('combobox').selectOption({ label: '$5.00 (total odds 1.50+)' });
  await expect(slip).toContainText('$6.50'); // gross 11.50 − free bet stake 5 = 6.50, all paid
  await slip.getByRole('button', { name: 'Place free bet $5.00' }).click();
  await expect(slip.getByRole('status')).toContainText('Bet placed!');
  await expect(page.getByRole('link', { name: 'Balance $0.00' })).toBeVisible();

  // The player's ticket says it was a free bet.
  await page.goto('/my-bets');
  await expect(page.getByTestId('ticket-free-bet').first()).toHaveText(/Free bet/);
  await expect(page.getByText('Free bet stake').first()).toBeVisible();

  await page.goto('/promotions');
  await expect(page.getByRole('region', { name: 'Your free bets' })).toHaveCount(0);
  await withDb((h) => h.sql`update promotions set active = false where name = 'Free bet Friday'`);
});

test('staff see which tickets were placed with a free bet', async ({ page }) => {
  const id = await withDb(async (h) => (await h.sql`select t.id from tickets t join users u on u.id = t.user_id where u.phone = ${PHONE} and t.free_bet_id is not null order by t.id desc limit 1`)[0]?.id as number);
  expect(id).toBeTruthy();
  await adminLogin(page);
  await page.goto(`${ADMIN}/bets`);
  const row = page.locator('tr', { has: page.getByRole('link', { name: `#${id}`, exact: true }) });
  await expect(row.getByTestId('admin-free-bet')).toHaveText('Free bet');
  await page.goto(`${ADMIN}/bets/${id}`);
  await expect(page.getByText(/Free bet #\d+$/)).toBeVisible();
  await expect(page.getByText('Free bet stake')).toBeVisible();
});

test('staff create an agent competition and see its standings', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('link', { name: 'Agent competitions' }).click();
  await page.getByLabel('Name (agents see it)').fill('December push');
  await page.getByLabel('Starts').fill('2026-12-01T00:00');
  await page.getByLabel('Ends').fill('2026-12-31T23:59');
  for (const [i, [t, r]] of [['5', '10'], ['10', '25'], ['20', '60']].entries()) {
    await page.locator(`input[name="target${i + 1}"]`).fill(t!);
    await page.locator(`input[name="reward${i + 1}"]`).fill(r!);
  }
  await page.getByRole('button', { name: 'Create competition' }).click();
  await expect(page.getByRole('status')).toContainText('Competition created');
  const row = page.getByRole('row', { name: /December push/ });
  await expect(row).toContainText('L3: 20 → $60.00');
  await row.getByRole('link', { name: 'December push' }).click();
  await expect(page.getByRole('heading', { name: 'December push' })).toBeVisible();
});

test('one tap creates the six hard agent competitions', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('link', { name: 'Agent competitions' }).click();
  await page.getByRole('button', { name: 'Create the 6 hard competitions' }).click();
  await expect(page.getByRole('status')).toContainText('6 hard competitions created');
  for (const name of ['Monthly Sign-up Champion', 'First Deposit Rush', 'Big Depositors Club', 'Turnover King', 'Weekly Sprint', 'Quarter Legend']) {
    await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Create the 6 hard competitions' }).click();
  await expect(page.getByRole('status')).toContainText('already running');
  await withDb((h) => h.sql`delete from agent_competitions where name in ('Monthly Sign-up Champion', 'First Deposit Rush', 'Big Depositors Club', 'Turnover King', 'Weekly Sprint', 'Quarter Legend')`);
});

test('staff create a competition on sign-ups who deposit at least a set amount', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('link', { name: 'Agent competitions' }).click();
  await page.getByLabel('Name (agents see it)').fill('Real customers');
  await page.getByLabel('Agents are measured on').selectOption('depositing_signups');
  await page.getByLabel('Each sign-up must deposit at least ($)').fill('15');
  await page.getByLabel('Starts').fill('2026-12-01T00:00');
  await page.getByLabel('Ends').fill('2026-12-31T23:59');
  for (const [i, [t, r]] of [['3', '20'], ['6', '50'], ['10', '100']].entries()) {
    await page.locator(`input[name="target${i + 1}"]`).fill(t!);
    await page.locator(`input[name="reward${i + 1}"]`).fill(r!);
  }
  await page.getByRole('button', { name: 'Create competition' }).click();
  await expect(page.getByRole('status')).toContainText('Competition created');
  const row = page.getByRole('row', { name: /Real customers/ });
  await expect(row).toContainText('Sign-ups who deposited at least $15.00');
  await expect(row).toContainText('L1: 3 → $20.00');
});

test('staff create an offer players claim; the player claims it on the Promotions page', async ({ page, browser }) => {
  const local = (ms: number) => {
    const d = new Date(Date.now() + ms);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  await adminLogin(page);
  await page.goto(`${ADMIN}/promotions`);
  await page.getByLabel('Type').selectOption('offer');
  await page.getByLabel('Name (players see it)').fill('Claim me now');
  await page.getByLabel('Reward amount $').fill('2');
  await page.getByLabel('Claim target').selectOption('none');
  await page.getByLabel('Unused rewards taken back at').fill(local(3 * 86_400_000));
  await page.getByLabel('Claiming starts').fill(local(-3_600_000));
  await page.getByLabel('Claiming ends').fill(local(86_400_000));
  await page.getByRole('button', { name: 'Create promotion' }).click();
  await expect(page.getByRole('status')).toContainText('Promotion saved');
  const row = page.getByRole('row', { name: /Claim me now/ });
  await expect(row).toContainText('Offer (players claim)');
  await expect(row.getByRole('button', { name: 'Give to all it is for' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Take back unused' })).toBeVisible();

  // Anti-fraud page loads with its rules.
  await page.getByRole('link', { name: 'Anti-fraud' }).click();
  await expect(page.getByRole('heading', { name: 'Anti-fraud' })).toBeVisible();
  await page.getByRole('button', { name: 'Save rules' }).click();
  await expect(page.getByRole('status')).toContainText('Anti-fraud settings saved');

  const player = await browser.newPage();
  await player.goto('/login');
  await player.getByLabel('Phone number').fill(LOCAL);
  await player.getByLabel('Password', { exact: true }).fill('promopass1');
  await player.getByRole('button', { name: 'Log in' }).click();
  await expect(player.getByRole('link', { name: /^Balance/ })).toBeVisible();
  await player.goto('/promotions');
  const offers = player.getByRole('region', { name: 'Promotions to claim' });
  await expect(offers.getByRole('heading', { name: 'Claim me now' })).toBeVisible();
  await offers.getByRole('button', { name: 'Claim' }).click();
  await expect(offers.getByRole('status')).toContainText(/Claimed.*bonus account/i);
  await expect(offers.getByRole('button', { name: 'Claim' })).toHaveCount(0);
  await player.reload();
  await expect(player.getByRole('region', { name: 'Promotions to claim' }).getByRole('status')).toContainText('Claimed — the bonus is in your bonus account');
  await player.close();
});

test('staff create a promo code for chosen players (who can use it, minimum deposit); the player types it', async ({ page, browser }) => {
  const local = (ms: number) => {
    const d = new Date(Date.now() + ms);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  await adminLogin(page);
  await page.goto(`${ADMIN}/promotions`);
  await page.getByLabel('Type').selectOption('promo_code');
  await page.getByLabel('Name (players see it)').fill('Zimbabwe welcome code');
  await page.getByLabel('Promo code', { exact: true }).fill('zim5');
  await page.getByLabel('Reward amount $').fill('5');
  await page.getByLabel('Minimum deposit $ (0 = none)').fill('0');
  await page.getByLabel('How many players can use it (0 = no limit)').fill('100');
  await page.getByLabel('Unused rewards taken back at').fill(local(3 * 86_400_000));
  await page.getByLabel('Code works from').fill(local(-3_600_000));
  await page.getByLabel('Code works until').fill(local(86_400_000));
  // Who can use it: players from Zimbabwe who registered in the last 30 days.
  const who = page.getByRole('group', { name: 'Who can use it' });
  await who.getByLabel('New players: registered in the last N days').check();
  await who.getByLabel('Days', { exact: true }).fill('30');
  await who.getByLabel('From these countries').check();
  await who.getByRole('button', { name: 'How many players match now?' }).click();
  await expect(who.getByRole('status')).toContainText('Players who registered in the last 30 days and are from ZW');
  await page.getByRole('button', { name: 'Create promotion' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'saved' })).toContainText('Promo code saved');
  const row = page.getByRole('row', { name: /Zimbabwe welcome code/ });
  await expect(row).toContainText('ZIM5');
  await expect(row).toContainText('Who: Players who registered in the last 30 days and are from ZW');

  const player = await browser.newPage();
  await player.goto('/login');
  await player.getByLabel('Phone number').fill(LOCAL);
  await player.getByLabel('Password', { exact: true }).fill('promopass1');
  await player.getByRole('button', { name: 'Log in' }).click();
  await expect(player.getByRole('link', { name: /^Balance/ })).toBeVisible();
  await player.goto('/promotions');
  // Not listed among the offers: players need the code.
  await expect(player.getByRole('heading', { name: 'Zimbabwe welcome code' })).toHaveCount(0);
  const box = player.getByRole('region', { name: 'Have a promo code?' });
  await box.getByLabel('Promo code').fill('WRONG1');
  await box.getByRole('button', { name: 'Use code' }).click();
  await expect(box.getByRole('alert')).toContainText('This promo code is not valid');
  await box.getByLabel('Promo code').fill('zim5');
  await box.getByRole('button', { name: 'Use code' }).click();
  await expect(box.getByRole('status')).toContainText('Code ZIM5 accepted! $5.00 is in your bonus account.');
  await box.getByLabel('Promo code').fill('ZIM5');
  await box.getByRole('button', { name: 'Use code' }).click();
  await expect(box.getByRole('alert')).toContainText('already claimed');
  await player.close();
  await withDb((h) => h.sql`update promotions set active = false where name = 'Zimbabwe welcome code'`);
});

test('staff edit a deposit bonus: range, biggest bonus, how often, bet through and terms', async ({ page }) => {
  await adminLogin(page);
  await page.getByRole('link', { name: 'Promotions' }).first().click();
  const row = page.getByRole('row', { name: /Welcome bonus/ });
  await row.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit deposit bonus' });
  await expect(dialog.getByLabel('Name (players see it)')).toHaveValue('Welcome bonus');
  await expect(dialog.getByLabel('Level 1 bonus percent')).toHaveValue('100');
  await dialog.getByLabel('Name (players see it)').fill('Deposit bonus');
  await dialog.getByLabel('Level 1 deposit from').fill('3');
  await dialog.getByLabel('Level 1 up to').fill('100000');
  await dialog.getByLabel('Level 1 bonus percent').fill('500');
  await dialog.getByLabel('Level 1 biggest bonus').fill('6');
  await dialog.getByLabel('How often').selectOption({ label: 'Once a day per player' });
  await dialog.getByLabel('Terms (optional)').fill('One bonus a day per player.');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden();
  const edited = page.getByRole('row', { name: /Deposit bonus/ });
  await expect(edited).toContainText('500% bonus on your deposit up to $6.00 (deposits $3.00–$100,000.00), once a day');
  await expect(edited).not.toContainText('Bet 2× the bonus');
  // Players see the terms on the Promotions page.
  await page.goto('http://localhost:3100/promotions');
  const card = page.getByRole('listitem').filter({ hasText: '500% bonus' });
  await card.getByText('Terms', { exact: true }).click();
  await expect(card).toContainText('One bonus a day per player.');

  // Levels: each deposit size gets its own percentage.
  await page.goto('http://localhost:3101/admin/promotions');
  await page.getByRole('row', { name: /Deposit bonus/ }).getByRole('button', { name: 'Edit' }).click();
  const again = page.getByRole('dialog', { name: 'Edit deposit bonus' });
  await expect(again.getByLabel('Level 1 up to')).toHaveValue('100000');
  await again.getByLabel('Level 1 up to').fill('99.99');
  await again.getByRole('button', { name: 'Add level' }).click();
  await expect(again.getByLabel('Level 2 deposit from')).toHaveValue('100');
  await again.getByLabel('Level 2 bonus percent').fill('200');
  await again.getByRole('button', { name: 'Save changes' }).click();
  await expect(again).toBeHidden();
  await expect(page.getByRole('row', { name: /Deposit bonus/ })).toContainText('$3.00–$99.99: 500% (up to $6.00); $100.00 or more: 200%');

  // Free bets instead of bonus money: each level gives a number of free-bet tickets of a set amount.
  await page.getByRole('row', { name: /Deposit bonus/ }).getByRole('button', { name: 'Edit' }).click();
  const fb = page.getByRole('dialog', { name: 'Edit deposit bonus' });
  await fb.getByLabel('Reward paid as').selectOption('free_bet');
  await expect(fb.getByRole('table', { name: 'Free bet levels' })).toBeVisible();
  await fb.getByLabel('Level 1 number of free bets').fill('2');
  await fb.getByLabel('Level 1 each free bet').fill('0.5');
  await fb.getByLabel('Level 2 number of free bets').fill('3');
  await fb.getByLabel('Level 2 each free bet').fill('1');
  await fb.getByRole('button', { name: 'Save changes' }).click();
  await expect(fb).toBeHidden();
  await expect(page.getByRole('row', { name: /Deposit bonus/ })).toContainText('$3.00–$99.99: 2 free bets of $0.50; $100.00 or more: 3 free bets of $1.00');
});

test('staff give Aviator free spins and a bulk bonus to everyone, then take bonus back', async ({ page }) => {
  await withDb(async (h) => {
    await h.sql`delete from free_spins`;
  });
  await adminLogin(page);
  await page.getByRole('link', { name: 'Free spins' }).first().click();
  await expect(page.getByRole('heading', { name: 'Aviator free spins' })).toBeVisible();
  await page.getByLabel('Value of each spin ($)').fill('1');
  await page.getByLabel('Spins per player').fill('5');
  await page.getByLabel('Days to claim and use').fill('7');
  await page.getByRole('button', { name: 'Give free spins' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Giving 5 free spins' })).toBeVisible();
  await expect.poll(() => withDb(async (h) => Number((await h.sql`select count(*) as n from free_spins f join users u on u.id = f.user_id where u.phone = ${PHONE} and f.spins = 5`)[0]!.n))).toBe(1);

  const bonusOf = () => withDb(async (h) => Number((await h.sql`select coalesce(sum(remaining_cents), 0) as c from bonus_grants g join users u on u.id = g.user_id where u.phone = ${PHONE} and g.status = 'active'`)[0]!.c));
  const before = await bonusOf();
  await page.getByRole('link', { name: 'Bulk bonus' }).first().click();
  await expect(page.getByRole('heading', { name: 'Bulk bonus' })).toBeVisible();
  await page.getByLabel('Amount per player ($)').fill('5');
  await page.getByLabel('Name players see').fill('Weekend boost');
  // No Preview needed: the button counts the players and asks before giving.
  page.once('dialog', (d) => {
    expect(d.message()).toContain('will get $5.00 each');
    void d.accept();
  });
  await page.getByRole('button', { name: 'Give bonus' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Giving $5.00 bonus to' })).toBeVisible();
  await expect.poll(bonusOf).toBe(before + 500);

  await page.getByLabel('What').selectOption('take');
  await page.getByLabel('Amount per player ($)').fill('3');
  await page.getByLabel('Reason players see').fill('Correction');
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'will be taken back' })).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Take bonus back' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Taking back up to $3.00' })).toBeVisible();
  await expect.poll(bonusOf).toBe(Math.max(0, before + 500 - 300));
});

test('staff delete a promotion and an agent competition (after confirming)', async ({ page }) => {
  await withDb(async (h) => {
    await h.sql`insert into promotions (type, name, active, rules) values ('deposit', 'Old promo to delete', false, ${JSON.stringify({ reward: 'cash', firstDepositOnly: true, percentBp: 10000, maxBonusCents: 1000 })}::jsonb)`;
    await h.sql`insert into agent_competitions (name, metric, starts_at, ends_at, tiers) values ('Old competition', 'signups', now() - interval '1 day', now() + interval '1 day', ${JSON.stringify([{ target: 1, rewardCents: 100 }])}::jsonb)`;
  });
  await adminLogin(page);
  await page.goto(`${ADMIN}/promotions`);
  const row = page.getByRole('row', { name: /Old promo to delete/ });
  page.once('dialog', (d) => d.dismiss()); // "No" keeps it
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(row).toBeVisible();
  page.once('dialog', (d) => {
    expect(d.message()).toContain('Delete the promotion "Old promo to delete"?');
    void d.accept();
  });
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('row', { name: /Old promo to delete/ })).toHaveCount(0);

  await page.goto(`${ADMIN}/agent-competitions`);
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('row', { name: /Old competition/ }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('row', { name: /Old competition/ })).toHaveCount(0);
});

test('players see a deposit promotion by level as a clear table', async ({ page }) => {
  await withDb(async (h) => {
    await h.sql`insert into promotions (type, name, active, rules) values ('deposit', 'Gold deposit Bonus', true, ${JSON.stringify({
      reward: 'free_bet', percentBp: 10000, maxBonusCents: 0, frequency: 'daily', freeBetMinOddsMilli: 1500, freeBetExpiryDays: 1,
      levels: [
        { fromCents: 100, toCents: 299, freeBets: 1, freeBetCents: 50 },
        { fromCents: 300, toCents: 899, freeBets: 2, freeBetCents: 100 },
        { fromCents: 30000, toCents: 100000, freeBets: 1, freeBetCents: 100 },
      ],
    })}::jsonb)`;
  });
  await page.goto('/promotions');
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Gold deposit Bonus' }) });
  const table = card.getByRole('table', { name: 'What you get for your deposit' });
  await expect(table.getByRole('row', { name: '$1.00 – $2.99 1 free bet of $0.50' })).toBeVisible();
  await expect(table.getByRole('row', { name: '$300.00 – $1,000.00 1 free bet of $1.00' })).toBeVisible();
  await expect(card).toContainText('Once a day');
  await expect(card).toContainText('Minimum odds 1.50');
  await expect(card).toContainText('Free bets are valid for 1 day');
  await withDb(async (h) => {
    await h.sql`delete from promotions where name = 'Gold deposit Bonus'`;
  });
});
