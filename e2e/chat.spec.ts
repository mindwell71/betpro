import { readFileSync } from 'node:fs';
import { devices, expect, test, type Browser, type Page } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const A = { phone: '+263771239801', local: '0771239801', name: 'Tendai Moyo' };
const B = { phone: '+263771239802', local: '0771239802', name: 'Rudo Banda' };
const PICTURE = readFileSync('apps/web/public/icons/icon-512.png');

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Chat flows covered on desktop; mobile layout checked below');

test.beforeAll(async () => {
  await withDb(async (h) => {
    await h.sql`truncate chat_reports, chat_reads, chat_blocks, chat_messages, chat_images, chat_conversations restart identity cascade`;
    await h.sql`delete from users where phone in (${A.phone}, ${B.phone})`;
    await h.sql`delete from admin_users where email = 'chat@betpro.test'`;
    for (const p of [A, B]) {
      await h.db.insert(users).values({ phone: p.phone, countryCode: 'ZW', fullName: p.name, passwordHash: await hashPassword('chatpass12', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
    }
    await h.db.insert(adminUsers).values({ email: 'chat@betpro.test', passwordHash: await hashPassword('chat-pass-1234'), role: 'admin' });
  });
});

async function login(browser: Browser, p: typeof A): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  // Several players at once on one test machine: no loading pages ahead (this tests chat, not speed).
  await page.addInitScript(() => localStorage.setItem('bps-preload', 'off'));
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(p.local);
  await page.getByLabel('Password', { exact: true }).fill('chatpass12');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
  return page;
}

async function adminLogin(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('chat@betpro.test');
  await page.getByLabel('Password').fill('chat-pass-1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  return page;
}

const log = (page: Page) => page.getByRole('log', { name: 'Messages' });

test('group chat: messages arrive live for everyone online; names never show phone numbers', async ({ browser }) => {
  const a = await login(browser, A);
  const b = await login(browser, B);
  await a.getByRole('link', { name: 'Chat' }).first().click();
  await expect(a.getByRole('heading', { level: 1 }).or(a.getByRole('navigation', { name: 'Chat' }))).toBeVisible();
  await b.goto('/chat');
  await a.getByLabel('Message', { exact: true }).fill('Who is backing Arsenal tonight?');
  await a.getByRole('button', { name: 'Send' }).click();
  await expect(log(a)).toContainText('Who is backing Arsenal tonight?');
  // B sees it without reloading (live connection through the site).
  await expect(log(b)).toContainText('Who is backing Arsenal tonight?');
  await expect(log(b)).toContainText('Tendai M.');
  await expect(log(b)).not.toContainText('263771239801');

  // B elsewhere on the site: the header badge and a pop-up announce A's next message.
  await b.goto('/my-bets');
  await a.getByLabel('Message', { exact: true }).fill('Kick-off in 10 minutes');
  await a.getByRole('button', { name: 'Send' }).click();
  await expect(b.getByRole('link', { name: 'Chat, 1 unread' })).toBeVisible();
  await expect(b.getByRole('status').filter({ hasText: 'Kick-off in 10 minutes' })).toBeVisible();
});

test('reply like WhatsApp: swipe a message right on a phone; everyone sees which message was answered', async ({ browser }) => {
  const a = await login(browser, A);
  await a.goto('/chat');
  await a.getByLabel('Message', { exact: true }).fill('Kick-off moved to 8pm?');
  await a.getByRole('button', { name: 'Send' }).click();
  await expect(log(a)).toContainText('Kick-off moved to 8pm?');

  // B on a phone (touch screen).
  const phone = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
  await phone.addInitScript(() => localStorage.setItem('bps-preload', 'off'));
  await phone.goto('/login');
  await phone.getByLabel('Phone number').fill(B.local);
  await phone.getByLabel('Password', { exact: true }).fill('chatpass12');
  await phone.getByRole('button', { name: 'Log in' }).click();
  await phone.waitForURL((u) => !u.pathname.startsWith('/login'));
  await phone.goto('/chat');
  const bubble = log(phone).getByText('Kick-off moved to 8pm?').last();
  await expect(bubble).toBeVisible();
  const box = (await bubble.boundingBox())!;
  const cdp = await phone.context().newCDPSession(phone);
  const y = box.y + box.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 10, y }] });
  for (let dx = 15; dx <= 110; dx += 15) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 10 + dx, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const bar = phone.getByRole('status', { name: 'Replying to' });
  await expect(bar).toContainText('Replying to Tendai M.');
  await expect(bar).toContainText('Kick-off moved to 8pm?');
  await phone.getByLabel('Message', { exact: true }).fill('Yes, 8pm');
  await phone.getByRole('button', { name: 'Send' }).click();
  await expect(bar).toHaveCount(0);
  const quote = log(phone).getByTestId('chat-quote').last();
  await expect(quote).toContainText('Tendai M.');
  await expect(quote).toContainText('Kick-off moved to 8pm?');

  // A sees the reply with the quote, live; on a computer A replies with the reply button.
  await expect(log(a).getByTestId('chat-quote').last()).toContainText('Kick-off moved to 8pm?');
  await log(a).getByText('Yes, 8pm').hover();
  await a.getByRole('button', { name: "Reply to Rudo B.'s message" }).last().click();
  await expect(a.getByRole('status', { name: 'Replying to' })).toContainText('Replying to Rudo B.');
  await a.getByRole('button', { name: 'Cancel reply' }).click();
  await expect(a.getByRole('status', { name: 'Replying to' })).toHaveCount(0);
  await phone.context().close();
  await a.context().close();
});

test('private chat started from the group, with a picture marked up with an arrow', async ({ browser }) => {
  const a = await login(browser, A);
  const b = await login(browser, B);
  await b.goto('/chat');
  await log(b).getByRole('button', { name: /Options for Tendai M\./ }).first().click();
  await b.getByRole('button', { name: 'Message privately' }).click();
  await expect(b).toHaveURL(/\/chat\/messages\/\d+$/);
  await expect(b.getByRole('heading', { name: 'Tendai M.' })).toBeVisible();

  await b.getByLabel('Choose a picture').setInputFiles({ name: 'ticket.png', mimeType: 'image/png', buffer: PICTURE });
  const editor = b.getByRole('dialog', { name: 'Edit picture' });
  await expect(editor).toBeVisible();
  const canvas = editor.locator('canvas');
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await b.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.8);
  await b.mouse.down();
  await b.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4, { steps: 8 });
  await b.mouse.up();
  await editor.getByRole('button', { name: 'Highlight' }).click();
  await b.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await b.mouse.down();
  await b.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.3, { steps: 8 });
  await b.mouse.up();
  await expect(editor.getByRole('button', { name: 'Undo' })).toBeEnabled();
  await editor.getByRole('button', { name: 'Send' }).click();
  await expect(editor).toHaveCount(0);
  const img = log(b).getByRole('img', { name: 'Picture' });
  await expect(img).toBeVisible();
  expect(await img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);

  // A gets a badge for the private message and can open it.
  await a.goto('/chat/messages');
  await expect(a.getByRole('list', { name: 'Private chats' })).toContainText('Rudo B.');
  await a.getByRole('link', { name: /Rudo B\./ }).click();
  await expect(log(a).getByRole('img', { name: 'Picture' })).toBeVisible();
});

test('support: player sends a question, staff reply from the inbox, the player sees it live', async ({ browser }) => {
  const a = await login(browser, A);
  await a.getByRole('link', { name: 'Support' }).last().click();
  await expect(a).toHaveURL(/\/chat\/support$/);
  await a.getByLabel('Message', { exact: true }).fill('My deposit is not showing');
  await a.getByRole('button', { name: 'Send' }).click();
  await expect(log(a)).toContainText('My deposit is not showing');

  const admin = await adminLogin(browser);
  await expect(admin.getByRole('link', { name: /^Support/ }).first()).toContainText('1');
  await admin.getByRole('link', { name: /^Support/ }).first().click();
  await admin.getByRole('link', { name: /Tendai Moyo/ }).click();
  await expect(admin.getByRole('log', { name: 'Conversation' })).toContainText('My deposit is not showing');
  await admin.getByLabel('Reply').fill('We are checking it now. Please send a screenshot.');
  await admin.getByRole('button', { name: 'Send' }).click();
  await expect(admin.getByRole('log', { name: 'Conversation' })).toContainText('We are checking it now');
  await expect(log(a)).toContainText('We are checking it now. Please send a screenshot.');
  await expect(log(a)).toContainText('BetProStar Support');
});

test('moderation: a reported group message is removed for everyone, live', async ({ browser }) => {
  const a = await login(browser, A);
  const b = await login(browser, B);
  await a.goto('/chat');
  await a.getByLabel('Message', { exact: true }).fill('Buy my sure-win tips, WhatsApp me');
  await a.getByRole('button', { name: 'Send' }).click();
  await expect(log(a)).toContainText('Buy my sure-win tips');
  await b.goto('/chat');
  // Wait until B sees the new message, so the report is about that message and not an earlier one.
  await expect(log(b)).toContainText('Buy my sure-win tips');
  await log(b).getByRole('button', { name: /Options for Tendai M\./ }).last().click();
  await b.getByRole('button', { name: 'Report this message' }).click();
  await expect(b.getByRole('status').filter({ hasText: 'Our team will look at this message' })).toBeVisible();

  const admin = await adminLogin(browser);
  await admin.goto(`${ADMIN}/chat-moderation`);
  const row = admin.getByRole('row', { name: /Buy my sure-win tips/ });
  await row.getByRole('button', { name: 'Remove message' }).click();
  await expect(admin.getByText('No open reports.')).toBeVisible();
  await expect(log(a)).toContainText('Message removed by BetProStar');
  await expect(log(a)).not.toContainText('Buy my sure-win tips');
});
