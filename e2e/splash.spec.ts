import { expect, test } from '@playwright/test';

test('first open shows the welcome screen, which then gets out of the way for the rest of the visit', async ({ page }) => {
  await page.goto('/');
  const splash = page.getByRole('status', { name: 'Loading BetProStar' });
  await expect(splash).toBeVisible();
  for (const line of ['Welcome to', 'BetProStar', 'Your African giant', 'See the difference', 'Your world of sports and casino betting']) await expect(splash).toContainText(line);

  // Shown long enough to read, then out of the way.
  await page.waitForTimeout(1500);
  await expect(splash).toBeVisible();
  await expect(splash).toBeHidden({ timeout: 6000 });
  // The page underneath is usable.
  await expect(page.getByRole('link', { name: 'BetProStar home' })).toBeVisible();

  // Moving around and reloading during the same visit doesn't show it again.
  await page.reload();
  await expect(splash).toBeHidden();
  await page.goto('/sports');
  await expect(splash).toBeHidden();
});

test.describe('page-change loader', () => {
  // These check what a player sees while a page is still loading: pages loaded ahead would open at once.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bps-preload', 'off'));
  });

  const sportsLink = (page: import('@playwright/test').Page, isMobile: boolean) =>
    isMobile
      ? page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'In-Play' })
      : page.getByRole('navigation', { name: 'Sports' }).getByRole('link', { name: 'Live now' });

  test('a slow page: the button lights up at once and a small spinner shows until the page opens', async ({ page, isMobile }) => {
    await page.goto('/rules');
    await expect(page.getByRole('status', { name: 'Loading BetProStar' })).toBeHidden({ timeout: 5000 });
    // Make the next page's data slow on purpose (2 s).
    await page.route('**/live**', async (route) => {
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue().catch(() => undefined);
    });
    const t0 = Date.now();
    await sportsLink(page, isMobile).click();
    // Straight away the tapped button lights up (phones); the small spinner follows within half a second.
    await expect(page.getByRole('status', { name: 'Loading page' })).toBeVisible({ timeout: 500 });
    if (isMobile) await expect(sportsLink(page, isMobile)).toHaveAttribute('aria-current', 'page', { timeout: 300 });
    expect(Date.now() - t0).toBeLessThan(1500);
    // Then the real page.
    await expect(page.getByRole('heading', { name: 'Live now' })).toBeVisible({ timeout: 6000 });
    await expect(page).toHaveURL(/\/live$/);
    await expect(page.getByRole('status', { name: 'Loading page' })).toBeHidden();
  });

  test('no placeholders: the old page stays until the new one is ready, then it goes straight there', async ({ page }) => {
    await page.goto('/rules');
    await expect(page.getByRole('status', { name: 'Loading BetProStar' })).toBeHidden({ timeout: 5000 });
    await page.route('**/live**', async (route) => {
      await new Promise((r) => setTimeout(r, 2500));
      await route.continue().catch(() => undefined);
    });
    await page.locator('a[href="/live"]').filter({ visible: true }).first().click();
    // No grey placeholders: the current page stays (with the small spinner) until the new one is ready.
    await expect(page.getByRole('status', { name: 'Loading page' })).toBeVisible({ timeout: 500 });
    await expect(page.getByRole('heading', { name: 'Betting rules' })).toBeVisible();
    await expect(page.locator('[data-nav-skeleton], [aria-label="Opening page"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Live now' })).toBeVisible({ timeout: 6000 });
    await expect(page.getByRole('heading', { name: 'Betting rules' })).toBeHidden();
  });

  test('home tabs: the tapped tab turns blue at once', async ({ page }) => {
    await page.goto('/?tab=upcoming');
    await expect(page.getByRole('status', { name: 'Loading BetProStar' })).toBeHidden({ timeout: 5000 });
    await page.route('**/?tab=live**', async (route) => {
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue().catch(() => undefined);
    });
    const tabs = page.getByRole('navigation', { name: 'Match filters' });
    await tabs.getByRole('link', { name: 'Live' }).click();
    await expect(tabs.getByRole('link', { name: 'Live' })).toHaveAttribute('aria-current', 'page', { timeout: 300 });
    // Same page, new tab: the page stays, only the tab (and the small spinner) change.
    await expect(page.locator('[aria-label="Opening page"]')).toHaveCount(0);
    await expect(page).toHaveURL(/tab=live/, { timeout: 6000 });
  });

  test('the spinner never stays longer than 3 seconds', async ({ page, isMobile }) => {
    await page.goto('/rules');
    await expect(page.getByRole('status', { name: 'Loading BetProStar' })).toBeHidden({ timeout: 5000 });
    await page.route('**/live**', async (route) => {
      await new Promise((r) => setTimeout(r, 6000));
      await route.continue().catch(() => undefined);
    });
    const bar = page.getByRole('status', { name: 'Loading page' });
    await sportsLink(page, isMobile).click();
    await expect(bar).toBeVisible();
    const t0 = Date.now();
    await expect(bar).toBeHidden({ timeout: 4000 });
    expect(Date.now() - t0).toBeLessThan(3600);
  });
});

test('the main pages are loaded ahead after opening: a tap opens them at once, even when the server is slow', async ({ page, isMobile }) => {
  // About ten pages are loaded one after another; a small CI machine running other tests needs longer.
  test.setTimeout(90_000);
  // A normal 4G line: on Data Saver or 2G (which a test machine's browser may report) only Home, Live
  // and Upcoming are loaded ahead, so pin the connection type this test is about.
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: false, effectiveType: '4g' }, configurable: true }));
  const loaded = new Set<string>();
  const seen = new Set<string>();
  const tStart = Date.now();
  const name = (r: import('@playwright/test').Request) => `${new URL(r.url()).pathname}${new URL(r.url()).searchParams.get('tab') ? `?tab=${new URL(r.url()).searchParams.get('tab')}` : ''} pf=${r.headers()['next-router-prefetch'] ?? '-'}`;
  page.on('request', (r) => {
    if (r.resourceType() === 'fetch') seen.add(`+${Date.now() - tStart}ms start ${name(r)}`);
  });
  page.on('requestfailed', (r) => {
    if (r.resourceType() === 'fetch') seen.add(`+${Date.now() - tStart}ms FAILED ${name(r)} ${r.failure()?.errorText}`);
  });
  page.on('requestfinished', (r) => {
    if (r.resourceType() === 'fetch') seen.add(`+${Date.now() - tStart}ms done ${name(r)}`);
  });
  page.on('requestfinished', (r) => {
    const u = new URL(r.url());
    if (r.headers()['rsc'] === '1' && !r.headers()['next-router-prefetch']) loaded.add(u.pathname + (u.searchParams.get('tab') ? `?tab=${u.searchParams.get('tab')}` : ''));
  });
  await page.goto('/');
  await expect(page.getByRole('status', { name: 'Loading BetProStar' })).toBeHidden({ timeout: 8000 });
  // Wait until Live, Upcoming and Leagues have been loaded in full in the background.
  try {
    await expect.poll(() => ['/live', '/upcoming', '/?tab=leagues'].filter((p) => !loaded.has(p)).join(' ') || 'all loaded', { timeout: 45_000 }).toBe('all loaded');
  } catch (err) {
    // Say what the browser saw, so a failure on another machine can be understood.
    console.log('PRELOAD-DEBUG', JSON.stringify({ seen: [...seen].slice(0, 120), loaded: [...loaded], env: await page.evaluate(() => ({ ua: navigator.userAgent, visible: document.visibilityState, ready: document.readyState, idle: 'requestIdleCallback' in window, preload: localStorage.getItem('bps-preload') })) }));
    throw err;
  }
  // From now on the server answers slowly (5 s)…
  await page.route(/\/(live|upcoming)(\?|$)|tab=leagues/, async (route) => {
    await new Promise((r) => setTimeout(r, 5000));
    await route.continue().catch(() => undefined);
  });
  // …yet the pages open at once, from what was loaded ahead.
  const live = isMobile ? page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'In-Play' }) : page.getByRole('navigation', { name: 'Sports' }).getByRole('link', { name: 'Live now' });
  let t0 = Date.now();
  await live.click();
  await expect(page.getByRole('heading', { name: 'Live now' })).toBeVisible({ timeout: 2000 });
  expect(Date.now() - t0).toBeLessThan(1500);
  if (isMobile) {
    t0 = Date.now();
    // Home (loaded ahead too) opens at once from the bottom bar.
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Home' }).click();
    await expect(page.getByRole('navigation', { name: 'Match filters' })).toBeVisible({ timeout: 2000 });
    expect(Date.now() - t0).toBeLessThan(1500);
  }
});

test('for visitors the welcome screen stays 10 seconds, the lines appearing one after another', async ({ page }) => {
  test.setTimeout(40_000);
  // A normal visitor's browser (test browsers get a short welcome screen).
  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  const t0 = Date.now();
  await page.goto('/');
  const splash = page.getByRole('status', { name: 'Loading BetProStar' });
  const opacity = (text: string) => splash.getByText(text).evaluate((el) => Number(getComputedStyle(el).opacity));
  // The last line is not there yet at first, then fades in (after about 5 s).
  expect(await opacity('Your world of sports and casino betting')).toBeLessThan(0.5);
  await expect.poll(() => opacity('Your world of sports and casino betting'), { timeout: 8000 }).toBeGreaterThan(0.95);
  await page.waitForTimeout(Math.max(0, 8000 - (Date.now() - t0)));
  await expect(splash).toBeVisible(); // still there after 8 s
  await expect(splash).toBeHidden({ timeout: 5000 }); // gone soon after 10 s
  expect(Date.now() - t0).toBeGreaterThan(9500);
  // Once per visit: the next pages open straight away.
  await page.goto('/live');
  await expect(splash).toBeHidden();
});
