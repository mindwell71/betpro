import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const PHONE = '+263771239700';
const LOCAL = '0771239700';
const CUSTOMER = '0771239701';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const JPEG = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAoADwDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAYH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnwDXkgAAAAAAAAAAAAAAAAAAAAAA/9k=',
  'base64',
);

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Worker journey covered on desktop');

test.beforeAll(async () => {
  await withDb(async (h) => {
    await h.sql`delete from worker_earnings`;
    await h.sql`delete from workers`;
    await h.sql`delete from app_settings where key = 'worker_plans'`;
    await h.sql`delete from job_application_files where user_id in (select id from users where phone in (${PHONE}, ${'+263771239701'}))`;
    await h.sql`delete from job_applications where user_id in (select id from users where phone in (${PHONE}, ${'+263771239701'}))`;
    await h.sql`delete from admin_sessions where admin_id in (select id from admin_users where email = 'workers-boss@betpro.test')`;
    await h.sql`delete from admin_audit_log where admin_id in (select id from admin_users where email = 'workers-boss@betpro.test')`;
    await h.sql`delete from admin_users where email = 'workers-boss@betpro.test'`;
    await h.sql`select purge_player(id) from users where phone in (${PHONE}, ${'+263771239701'})`;
    await h.db.insert(users).values({ phone: PHONE, countryCode: 'ZW', fullName: 'Tafadzwa Till', passwordHash: await hashPassword('tillpass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
    await h.db.insert(adminUsers).values({ email: 'workers-boss@betpro.test', passwordHash: await hashPassword('boss-pass-12345'), role: 'owner' });
  });
});

async function playerLogin(page: Page, local: string, password: string, next = '/') {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Phone number').fill(local);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

let link = '';

test('a till operator applies, the owner checks the documents and approves, then they get a link and targets', async ({ page, browser }) => {
  await playerLogin(page, LOCAL, 'tillpass12', '/careers');
  await page.waitForURL(/\/careers/);
  const form = page.getByRole('form', { name: 'Job application' });
  await form.getByLabel('Job you are applying for').selectOption('till');
  await expect(form.getByText('once we approve your documents')).toBeVisible();
  await form.getByLabel('Email').fill('tafadzwa@example.com');
  await form.getByLabel('Province').selectOption('Harare');
  await form.getByLabel('Town or city').fill('Budiriro');
  await form.getByLabel('Expected monthly salary').selectOption('200_300');
  await form.getByLabel('Years of experience').selectOption('1_2');
  await form.getByLabel('Do you know about BetProStar?').selectOption('player');
  await form.getByLabel('How many WhatsApp channels or groups do you run?').fill('1');
  await form.getByLabel('Tell us about your experience').fill('Two years as a cashier at a supermarket till in Budiriro.');
  await form.getByLabel('How are you going to support BetProStar?').fill('Sign up customers at my till and help them deposit.');
  await form.getByLabel('Upload CV').setInputFiles({ name: 'cv.pdf', mimeType: 'application/pdf', buffer: PDF });
  await expect(form.getByRole('group', { name: 'CV' }).getByText('cv.pdf')).toBeVisible();
  await form.getByLabel('Upload National ID').setInputFiles({ name: 'id.jpg', mimeType: 'image/jpeg', buffer: JPEG });
  await expect(form.getByRole('group', { name: 'National ID' }).getByText('Sent ✓')).toHaveCount(1);
  await form.getByLabel(/My details and documents are true/).check();
  await form.getByRole('button', { name: 'Send my application' }).click();

  // Waits for the owner's review.
  await expect(page.getByText('Thank you, your application is sent')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('application-status')).toContainText('Till operator');
  await page.goto('/worker');
  await expect(page).toHaveURL(/\/careers/);

  const admin = await browser.newPage();
  await admin.goto(`${ADMIN}/login`);
  await admin.getByLabel('Email').fill('workers-boss@betpro.test');
  await admin.getByLabel('Password').fill('boss-pass-12345');
  await admin.getByRole('button', { name: 'Sign in' }).click();
  await admin.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: /Job applications/ }).click();
  await admin.getByTestId('job-application').filter({ hasText: 'Tafadzwa Till' }).click();
  await expect(admin.getByRole('form', { name: 'Approve' })).toHaveCount(0); // no staff login for workers
  await admin.getByRole('form', { name: 'Approve as worker' }).getByRole('button', { name: 'Approve as worker' }).click();
  await expect(admin.getByText('Approved: they are now a worker')).toBeVisible();
  await admin.close();

  await page.goto('/careers');
  await page.getByRole('link', { name: 'Open your Worker dashboard' }).click();
  await page.waitForURL(/\/worker/);
  await expect(page.getByTestId('worker-position')).toContainText('Till operator');
  await expect(page.getByTestId('worker-target')).toHaveCount(2);
  await expect(page.getByTestId('worker-target').first()).toContainText('Customers who sign up through their link');
  await expect(page.getByTestId('target-next').first()).toContainText('30 more to reach $20.00');
  await expect(page.getByTestId('worker-locked')).toContainText('$0.00');
  await expect(page.getByTestId('worker-locked')).toContainText('Monday');
  link = (await page.locator('code').filter({ hasText: '/r/' }).first().textContent()) ?? '';
  expect(link).toMatch(/\/r\/[A-Z2-9]{9}/);
  // The menu now shows the Worker dashboard.
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Worker dashboard' }).first()).toBeAttached();
});

test('a customer who signs up with the link counts for the worker', async ({ page }) => {
  const code = link.match(/\/r\/([A-Z2-9]{9})/)![1]!;
  await page.goto(`/r/${code}`);
  await page.waitForURL(/\/register/);
  await page.getByLabel('Full name').fill('Chipo Customer');
  await page.getByLabel('Phone number').fill(CUSTOMER);
  await page.getByLabel('Password', { exact: true }).fill('custpass12');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page).toHaveURL(/\/account\?welcome=1/);
  await withDb(async (h) => {
    const [w] = await h.sql`select id from workers order by id desc limit 1`;
    const [u] = await h.sql`select referred_by_worker_id from users where phone = ${'+263771239701'}`;
    expect(Number(u!.referred_by_worker_id)).toBe(Number(w!.id));
  });
  await page.context().clearCookies();
  await playerLogin(page, LOCAL, 'tillpass12', '/worker');
  await page.waitForURL(/\/worker/);
  await expect(page.getByTestId('target-value').first()).toHaveText('1');
});

test('the owner sees workers and can change the targets', async ({ page }) => {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('workers-boss@betpro.test');
  await page.getByLabel('Password').fill('boss-pass-12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Workers' }).click();
  const row = page.getByTestId('worker-row').filter({ hasText: 'Tafadzwa Till' });
  await expect(row).toContainText('Till operator');
  await expect(row).toContainText('1 customers');

  // Add a worker by hand: no application needed.
  await withDb(async (h) => {
    await h.sql`select purge_player(id) from users where phone = '+263771239801'`;
    await h.sql`insert into users (phone, country_code, full_name, password_hash, status, phone_verified_at) values ('+263771239801', 'ZW', 'Chipo Marketer', 'x', 'active', now())`;
  });
  const add = page.getByRole('form', { name: 'Add a worker' });
  await add.getByLabel("Player's phone number").fill('0771 239 801');
  await add.getByLabel('Job').selectOption('marketing');
  await add.getByRole('button', { name: 'Add worker' }).click();
  await expect(add.getByRole('status')).toContainText('Chipo Marketer (+263771239801) is now a marketing worker');
  await expect(page.getByTestId('worker-row').filter({ hasText: 'Chipo Marketer' })).toContainText('Marketing');
  await add.getByLabel("Player's phone number").fill('0779 000 111');
  await add.getByRole('button', { name: 'Add worker' }).click();
  await expect(add.getByRole('alert')).toContainText('Ask them to register on the website first');
  await withDb((h) => h.sql`select purge_player(id) from users where phone = '+263771239801'`);

  const form = page.getByRole('form', { name: 'Worker targets' });
  await form.getByLabel('Target 1 level 1 goal').first().fill('25');
  await form.getByLabel('Target 1 level 1 pay').first().fill('15');
  await form.getByRole('button', { name: 'Save targets' }).click();
  await expect(form.getByText('Saved. The new targets count from now')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('form', { name: 'Worker targets' }).getByLabel('Target 1 level 1 goal').first()).toHaveValue('25');
  await withDb(async (h) => {
    const [s] = await h.sql`select value from app_settings where key = 'worker_plans'`;
    const plans = s!.value as { till: { tiers: { target: number; rewardCents: number }[] }[] };
    expect(plans.till[0]!.tiers[0]).toEqual({ target: 25, rewardCents: 1500 });
  });
});
