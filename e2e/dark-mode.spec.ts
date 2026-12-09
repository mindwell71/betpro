import { expect, test, type Page } from '@playwright/test';
import { users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { clearFixtures, insertSampleFixtures, withDb } from './db';

const PHONE = '+263771239555';
const LOCAL = '0771239555';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  await clearFixtures();
  await insertSampleFixtures();
  await withDb(async (h) => {
    await h.sql`delete from users where phone = ${PHONE}`;
    await h.db.insert(users).values({ phone: PHONE, countryCode: 'ZW', fullName: 'Rudo Night', passwordHash: await hashPassword('nightpass1', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() });
  });
});

/** Text whose colour is too close to the background behind it (contrast below 3:1). */
async function faintText(page: Page) {
  return page.evaluate(() => {
    // Any CSS colour (rgb, oklch, color-mix…) → sRGB, by painting one pixel.
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgb = (c: string) => {
      if (!c || c === 'transparent') return null;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return { r: r!, g: g!, b: b!, a: a! / 255 };
    };
    const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bgOf = (el: Element | null): { r: number; g: number; b: number } | 'image' => {
      for (; el; el = el.parentElement) {
        const s = getComputedStyle(el);
        if (s.backgroundImage !== 'none') return 'image';
        const c = rgb(s.backgroundColor);
        if (c && c.a > 0.5) return c;
      }
      return { r: 255, g: 255, b: 255 };
    };
    const bad: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent?.trim();
      const el = n.parentElement;
      // The bottom bar's blue is a separate layer under its links (the notch shape), so it is checked by eye.
      if (!text || !el || el.closest('[aria-hidden="true"], script, style, .splash, option, nav[aria-label="Primary"], [role="status"][aria-label="Loading BetProStar"]')) continue;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (r.width <= 1 || r.height <= 1 || s.visibility === 'hidden' || Number(s.opacity) < 0.3) continue;
      const fg = rgb(s.color);
      const bg = bgOf(el);
      if (!fg || bg === 'image' || fg.a < 0.3) continue;
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      const ratio = (a! + 0.05) / (b! + 0.05);
      if (ratio < 3) bad.push(`${text.slice(0, 40)} (${ratio.toFixed(2)})`);
    }
    return bad;
  });
}

async function noSplash(page: Page) {
  await expect(page.getByRole('status', { name: 'Loading BetProStar' })).toBeHidden({ timeout: 6000 });
}

test('light mode is the default, with a white bottom bar', async ({ page, isMobile }) => {
  await page.goto('/');
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  await noSplash(page);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(243, 245, 251)');
  if (isMobile) {
    const bar = page.getByRole('navigation', { name: 'Primary' });
    expect(await bar.evaluate((n) => getComputedStyle(n.firstElementChild!.firstElementChild!).backgroundColor)).toBe('rgb(255, 255, 255)');
  }
  expect(await faintText(page)).toEqual([]);
});

test('every text on the main pages can be read in dark mode', async ({ page, isMobile }) => {
  await page.context().addCookies([{ name: 'theme', value: 'dark', url: 'http://localhost:3100' }]);
  await page.goto('/');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await noSplash(page);
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe('rgb(7, 12, 24)');
  const shot = async (name: string) => {
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/dark-${name}-${isMobile ? 'mobile' : 'desktop'}.png`, fullPage: name === 'home' });
  };
  expect(await faintText(page)).toEqual([]);
  await shot('home');

  await page.locator('article', { hasText: 'Sample United' }).first().getByRole('link', { name: /all markets/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await faintText(page)).toEqual([]);
  await shot('match');

  for (const path of ['/upcoming', '/live', '/aviator', '/login', '/promotions', '/sports/football']) {
    await page.goto(path);
    expect(await faintText(page), path).toEqual([]);
  }
  await page.goto('/upcoming');
  await shot('upcoming');

  // The bet slip, opened with one pick.
  await page.goto('/');
  await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
  if (isMobile) await page.getByRole('button', { name: /Open bet slip, 1 selections/ }).click();
  const slip = isMobile ? page.getByRole('dialog', { name: 'Bet slip' }) : page.locator('aside', { hasText: 'Bet slip' }).last();
  await expect(slip).toContainText('Sample United');
  expect(await faintText(page)).toEqual([]);
  await shot('slip');
});

test('signed-in pages are readable in dark mode too', async ({ page, isMobile }) => {
  test.skip(isMobile, 'covered on desktop');
  await page.context().addCookies([{ name: 'theme', value: 'dark', url: 'http://localhost:3100' }]);
  await page.goto('/login');
  await page.getByLabel('Phone number').fill(LOCAL);
  await page.getByLabel('Password', { exact: true }).fill('nightpass1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('link', { name: 'My account' }).first()).toBeVisible();
  for (const path of ['/', '/account', '/wallet', '/my-bets', '/deposit', '/deposit?tab=withdraw', '/notifications', '/bonuses']) {
    await page.goto(path);
    await noSplash(page);
    expect(await faintText(page), path).toEqual([]);
  }
  if (process.env.SHOT_DIR) {
    await page.goto('/deposit');
    await page.screenshot({ path: `${process.env.SHOT_DIR}/dark-deposit-desktop.png` });
  }
});

test('players can switch to light mode; the choice is remembered', async ({ page, isMobile }) => {
  await page.context().addCookies([{ name: 'theme', value: 'dark', url: 'http://localhost:3100' }]);
  await page.goto('/');
  await noSplash(page);
  if (isMobile) {
    await page.locator('header').first().getByRole('button', { name: 'Open menu' }).click();
    const sw = page.getByRole('dialog', { name: 'Menu' }).getByRole('switch', { name: 'Dark mode' });
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
  } else {
    await page.getByRole('button', { name: 'Switch to light mode' }).click();
  }
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  await page.reload();
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(243, 245, 251)');
  expect(await faintText(page)).toEqual([]);
  // And back to dark.
  if (!isMobile) {
    await page.getByRole('button', { name: 'Switch to dark mode' }).click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  }
});
