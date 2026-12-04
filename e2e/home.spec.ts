import { expect, test } from '@playwright/test';
import { clearFixtures, insertSampleFixtures } from './db';

test.describe.configure({ mode: 'serial' });

test.describe('with no fixtures from the data feed', () => {
  test.beforeAll(clearFixtures);

  test('home shows the shell and an honest empty state', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'BetProStar home' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Register' }).first()).toBeVisible();
    await expect(page.getByText('No upcoming matches yet')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Top matches' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Football/ }).first()).toBeVisible();
    if (isMobile) await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
  });
});

test.describe('with fixtures', () => {
  test.beforeAll(async () => {
    await clearFixtures();
    await insertSampleFixtures();
  });

  test('top matches show teams, odds and extra markets', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Top matches' })).toBeVisible();
    const card = page.locator('article', { hasText: 'Sample United' }).first();
    await expect(card).toContainText('Demo City');
    await expect(card.getByRole('button', { name: 'Sample United at 2.30' })).toBeVisible();
    await expect(card).toContainText('+12 more markets');
  });

  test('upcoming tab lists matches and the live tab lists live ones', async ({ page }) => {
    await page.goto('/?tab=upcoming');
    const list = page.getByRole('region', { name: 'Matches', exact: true });
    await expect(list).toContainText('Demo Dunkers');
    await expect(list).not.toContainText('Placeholder FC');

    await list.getByRole('link', { name: 'Live' }).click();
    await expect(page).toHaveURL(/tab=live/);
    await expect(list).toContainText('Placeholder FC');
    await expect(list).toContainText('LIVE');
  });

  test('leagues and countries tabs group competitions', async ({ page }) => {
    await page.goto('/?tab=countries');
    await expect(page.getByRole('heading', { name: 'Sampleland' })).toBeVisible();
    await page.goto('/?tab=leagues');
    await page.getByRole('link', { name: /Sample League/ }).click();
    await expect(page).toHaveURL(/\/sports\/football\?competition=\d+/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Sample League');
  });

  test('bet slip builds an accumulator and computes the return', async ({ page, isMobile }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
    await page.getByRole('button', { name: 'Draw at 4.10' }).first().click();
    await expect(page.getByRole('button', { name: 'Sample United at 2.30' }).first()).toHaveAttribute('aria-pressed', 'true');

    // Replacing a pick on the same event keeps one selection per event.
    await page.getByRole('button', { name: 'Demo City at 2.90' }).first().click();
    await expect(page.getByRole('button', { name: 'Sample United at 2.30' }).first()).toHaveAttribute('aria-pressed', 'false');

    // The 1 / X / 2 labels stay fully visible next to the circled odds.
    const draw = page.getByRole('button', { name: 'Draw at 4.10' }).first();
    await expect(draw.getByText('X', { exact: true })).toBeVisible();
    expect(await draw.getByText('X', { exact: true }).evaluate((el) => el.scrollWidth <= el.clientWidth && el.clientWidth > 0)).toBe(true);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/list-${isMobile ? 'mobile' : 'desktop'}.png` });

    let slip;
    if (isMobile) {
      await expect(page.getByText('2 selections · Total odds 11.89')).toBeVisible();
      await page.getByRole('button', { name: /Open bet slip, 2 selections/ }).click();
      slip = page.getByRole('dialog', { name: 'Bet slip' });
    } else {
      slip = page.locator('aside', { hasText: 'Bet slip' }).last();
    }
    await expect(slip).toContainText('Demo City');
    await expect(slip).toContainText('Multiple (2 legs)');
    await expect(slip).toContainText('11.89');
    await slip.getByPlaceholder('Stake').fill('10');
    // $10 × 11.89 = $118.90 potential win, paid in full
    await expect(slip).toContainText('Potential win$118.90');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/slip-${isMobile ? 'mobile' : 'desktop'}.png` });
    await expect(slip.getByRole('link', { name: 'Log in to place bet' })).toBeVisible();

    // The slip survives a reload (saved in this browser only).
    await page.reload();
    await expect(page.getByRole('button', { name: 'Demo City at 2.90' }).first()).toHaveAttribute('aria-pressed', 'true');
  });

  test('sport pages filter by sport and unknown sports 404', async ({ page }) => {
    await page.goto('/sports/basketball');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Basketball');
    await expect(page.locator('main')).toContainText('Demo Dunkers');
    await expect(page.locator('main')).not.toContainText('Sample United');
    const res = await page.goto('/sports/not-a-sport');
    expect(res?.status()).toBe(404);
  });

  test('layout fits the screen with no horizontal scrolling', async ({ page }) => {
    await page.goto('/');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('mobile menu opens and closes; desktop shows sidebars', async ({ page, isMobile }) => {
    await page.goto('/');
    if (isMobile) {
      // The star logo sits top-left; the menu button is in the bottom bar's left corner.
      const header = page.locator('header').first();
      await expect(header.getByRole('link', { name: 'BetProStar home' })).toBeVisible();
      await expect(header.getByRole('button', { name: 'Open menu' })).toHaveCount(0);
      const menuButton = page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Open menu' });
      const box = (await menuButton.boundingBox())!;
      expect(box.x).toBeLessThan(100);
      expect(box.y).toBeGreaterThan(page.viewportSize()!.height - 150);
      await menuButton.click();
      const menu = page.getByRole('dialog', { name: 'Menu' });
      await expect(menu).toContainText('Responsible gambling');
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    } else {
      await expect(page.getByRole('navigation', { name: 'Sports' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Primary' })).toBeHidden();
    }
  });

  test('security headers are sent', async ({ request }) => {
    const res = await request.get('/');
    expect(res.headers()['x-frame-options']).toBe('DENY');
    expect(res.headers()['x-content-type-options']).toBe('nosniff');
    expect(res.headers()['x-powered-by']).toBeUndefined();
  });
});
