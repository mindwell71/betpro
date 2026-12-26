import sharp from '../apps/api/node_modules/sharp';
import { expect, test, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const PHONE = '+263771239900';
const LOCAL = '0771239900';
const JPEG_B64 = '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAoADwDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAYH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnwDXkgAAAAAAAAAAAAAAAAAAAAAA/9k=';
const jpeg = Buffer.from(JPEG_B64, 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Job journey covered on desktop; the form is checked on phones below');

test.beforeAll(async () => {
  await withDb(async (h) => {
    await h.sql`delete from job_application_files`;
    await h.sql`delete from job_applications`;
    await h.sql`delete from admin_sessions where admin_id in (select id from admin_users where email in ('jobs-boss@betpro.test', 'rudo@betpro.test'))`;
    await h.sql`delete from admin_audit_log where admin_id in (select id from admin_users where email in ('jobs-boss@betpro.test', 'rudo@betpro.test'))`;
    await h.sql`delete from admin_users where email in ('jobs-boss@betpro.test', 'rudo@betpro.test')`;
    await h.sql`delete from users where phone = ${PHONE}`;
    await h.db.insert(users).values({ phone: PHONE, countryCode: 'ZW', fullName: 'Rudo Applicant', passwordHash: await hashPassword('rudopass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
    await h.db.insert(adminUsers).values({ email: 'jobs-boss@betpro.test', passwordHash: await hashPassword('boss-pass-12345'), role: 'owner' });
  });
});

async function adminLogin(page: Page, email: string, password: string) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

let tempPassword = '';

test('a player applies for work with CV, ID and a picture', async ({ page }) => {
  await page.goto('/');
  await page.locator('footer').getByRole('link', { name: 'Work at BetProStar' }).click();
  await expect(page.getByRole('heading', { name: 'Apply for work at BetProStar', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Log in' }).last()).toBeVisible();

  await page.goto('/login?next=/careers');
  await page.getByLabel('Phone number').fill(LOCAL);
  await page.getByLabel('Password', { exact: true }).fill('rudopass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.waitForURL(/\/careers/);

  const form = page.getByRole('form', { name: 'Job application' });
  await form.getByLabel('Job you are applying for').selectOption('support');
  await expect(form.getByLabel('Full name')).toHaveValue('Rudo Applicant');
  await form.getByLabel('Email').fill('rudo@example.com');
  await form.getByLabel('Province').selectOption('Bulawayo');
  await form.getByLabel('Town or city').fill('Nkulumane');
  await form.getByLabel('Expected monthly salary').selectOption('300_500');
  await form.getByLabel('Years of experience').selectOption('3_5');
  await form.getByLabel('Do you know about BetProStar?').selectOption('heard');
  await form.getByLabel('How many WhatsApp channels or groups do you run?').fill('4');
  await form.getByLabel('Followers on them, in total').fill('12000');
  await form.getByLabel('Tell us about your experience').fill('Four years running social media pages for a radio station in Bulawayo.');
  await form.getByLabel('How are you going to support BetProStar?').fill('Post daily odds and promotions on my four WhatsApp channels and recruit agents.');
  await expect(form.getByText('Still needed: CV, National ID.')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Send my application' })).toBeDisabled();

  await form.getByLabel('Upload CV').setInputFiles({ name: 'rudo-cv.pdf', mimeType: 'application/pdf', buffer: PDF });
  await expect(form.getByRole('group', { name: 'CV' }).getByText('rudo-cv.pdf')).toBeVisible();
  await form.getByLabel('Upload National ID').setInputFiles([
    { name: 'id-front.jpg', mimeType: 'image/jpeg', buffer: jpeg },
    { name: 'id-back.jpg', mimeType: 'image/jpeg', buffer: jpeg },
  ]);
  await expect(form.getByRole('group', { name: 'National ID' }).getByText('Sent ✓')).toHaveCount(2);
  // A document that is not a PDF or picture is refused.
  await form.getByLabel('Upload Passport').setInputFiles({ name: 'passport.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not really a pdf') });
  await expect(form.getByRole('group', { name: 'Passport' }).getByRole('alert')).toContainText('Send a PDF, or a JPG, PNG or WebP picture');
  await form.getByLabel('Upload Pictures of you').setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(form.getByRole('group', { name: 'Pictures of you' }).getByText('me.jpg')).toBeVisible();
  // A big phone photo (over 5 MB) is made smaller on the phone, then sent.
  const noise = Buffer.alloc(1800 * 1400 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
  const big = await sharp(noise, { raw: { width: 1800, height: 1400, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
  expect(big.length).toBeGreaterThan(5 * 1024 * 1024);
  await form.getByLabel('Upload Pictures of you').setInputFiles({ name: 'big-photo.png', mimeType: 'image/png', buffer: big });
  await expect(form.getByRole('group', { name: 'Pictures of you' }).getByText('big-photo.png')).toBeVisible();
  await expect(form.getByRole('group', { name: 'Pictures of you' }).getByText('Sent ✓')).toHaveCount(2);

  await form.getByLabel(/My details and documents are true/).check();
  await form.getByRole('button', { name: 'Send my application' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'your application is sent' })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('application-status')).toContainText('Application received');
  await expect(page.getByRole('form', { name: 'Job application' })).toHaveCount(0);
});

test('the owner reviews the documents and approves with chosen sections', async ({ page }) => {
  await adminLogin(page, 'jobs-boss@betpro.test', 'boss-pass-12345');
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: /Job applications/ }).click();
  const card = page.getByTestId('job-application').filter({ hasText: 'Rudo Applicant' });
  await expect(card).toContainText('Customer support (chat & WhatsApp)');
  await expect(card).toContainText('Bulawayo');
  await expect(card).toContainText('$300 – $500 a month');
  await expect(card).toContainText('4 WhatsApp channels');
  await card.click();

  await expect(page.getByRole('heading', { name: 'Rudo Applicant' })).toBeVisible();
  await expect(page.getByText('Have heard about BetProStar', { exact: false }).or(page.getByText('Yes, I have heard about BetProStar'))).toBeVisible();
  await expect(page.getByText('about 12,000 followers')).toBeVisible();
  await expect(page.getByTestId('job-file')).toHaveCount(5);
  const img = page.getByRole('img', { name: 'National ID of Rudo Applicant' }).first();
  await expect(img).toBeVisible();
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  const pdfHref = await page.getByRole('link', { name: /Open PDF/ }).getAttribute('href');
  const pdf = await page.request.get(`http://localhost:3101${pdfHref}`);
  expect(pdf.headers()['content-type']).toBe('application/pdf');

  await page.getByRole('button', { name: 'Shortlist' }).click();
  await expect(page.getByTestId('job-status')).toHaveText('shortlisted');

  const approve = page.getByRole('form', { name: 'Approve' });
  await approve.getByLabel('Staff login email').fill('rudo@betpro.test');
  await approve.getByLabel('Support & chat: view and change').check();
  await approve.getByLabel('Players: view only').check();
  await approve.getByRole('button', { name: 'Approve and create login' }).click();
  await expect(page.getByTestId('job-status')).toHaveText('approved');
  tempPassword = (await page.getByTestId('temp-password').textContent())!.trim();
  expect(tempPassword).toMatch(/^[\w-]{12}$/);

  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: /Staff & roles/ }).click();
  const row = page.getByTestId('staff-row').filter({ hasText: 'rudo@betpro.test' });
  await expect(row).toContainText('Support & chat: manage');
  await expect(row).toContainText('Players: view');
});

test('the new staff member only sees the sections they were given', async ({ page }) => {
  await adminLogin(page, 'rudo@betpro.test', tempPassword);
  const nav = page.getByRole('navigation', { name: 'Admin' });
  await expect(nav.getByRole('link', { name: 'Players' })).toBeVisible();
  await expect(nav.getByRole('link', { name: /Support inbox/ })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Payments' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Betting settings' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: /Job applications/ })).toHaveCount(0);
  await page.goto(`${ADMIN}/payments`);
  await expect(page.getByRole('alert').filter({ hasText: 'You do not have access to this section' })).toBeVisible();
  await page.goto(`${ADMIN}/staff`);
  await expect(page.getByRole('alert').filter({ hasText: 'You do not have access to this section' })).toBeVisible();
  await page.goto(`${ADMIN}/users`);
  await expect(page.getByRole('heading', { name: 'Players' })).toBeVisible();
});

test('the owner chooses what the Dashboard shows a staff member; everything else is hidden', async ({ page, browser }) => {
  await adminLogin(page, 'jobs-boss@betpro.test', 'boss-pass-12345');
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: /Staff & roles/ }).click();
  const row = page.getByTestId('staff-row').filter({ hasText: 'rudo@betpro.test' }).locator('..');
  await row.getByRole('button', { name: 'Change access' }).click();
  const form = page.getByRole('form', { name: 'Access for rudo@betpro.test' });
  await form.getByLabel('Dashboard: view only').check();
  await form.getByLabel("Dashboard shows: Matches & leagues").check();
  await expect(form.getByLabel('Dashboard shows: Player numbers & balances')).not.toBeChecked();
  await form.getByRole('button', { name: 'Save access' }).click();
  await expect(form.getByRole('status')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('staff-row').filter({ hasText: 'rudo@betpro.test' })).toContainText('Dashboard: Matches & leagues');

  const staff = await browser.newPage();
  await adminLogin(staff, 'rudo@betpro.test', tempPassword);
  await staff.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'Dashboard' }).click();
  await expect(staff.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(staff.getByText('Live now')).toBeVisible();
  await expect(staff.getByText('Active leagues')).toBeVisible();
  // Not ticked: player numbers, money, risk, activity.
  await expect(staff.getByRole('region', { name: 'Players' })).toHaveCount(0);
  await expect(staff.getByRole('region', { name: 'Today' })).toHaveCount(0);
  await expect(staff.getByText('Money held for players')).toHaveCount(0);
  await expect(staff.getByText('Recent activity')).toHaveCount(0);
  await expect(staff.getByText('New players (24h)')).toHaveCount(0);
  // Support was given, so its waiting work shows.
  await expect(staff.getByRole('heading', { name: 'Needs attention' })).toBeVisible();
  await staff.close();
});

test('on a phone the menu says "Apply for work at BetProStar"', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto('http://localhost:3100/');
  await page.locator('header').first().getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu.getByRole('link', { name: 'Apply for work at BetProStar' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Become a partner' })).toHaveCount(0);
  await ctx.close();
});
