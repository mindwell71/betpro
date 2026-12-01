import { expect, test } from '@playwright/test';

test('first open shows the Bet PROSTAR loader, which then gets out of the way for the rest of the visit', async ({ page }) => {
  await page.goto('/');
  const splash = page.getByRole('status', { name: 'Loading BetProStar' });
  await expect(splash).toBeVisible();
  await expect(splash).toContainText('Bet');
  await expect(splash).toContainText('PROSTAR');
  await expect(splash).toBeHidden({ timeout: 5000 });
  // The page underneath is usable.
  await expect(page.getByRole('link', { name: 'BetProStar home' })).toBeVisible();

  // Moving around and reloading during the same visit doesn't show it again.
  await page.reload();
  await expect(splash).toBeHidden();
  await page.goto('/sports');
  await expect(splash).toBeHidden();
});

test.describe('page-change loader', () => {
  const sportsLink = (page: import('@playwright/test').Page, isMobile: boolean) =>
    isMobile
      ? page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Sports' })
      : page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sports' });

  test('a small spinner shows while the next page loads, then the page opens', async ({ page, isMobile }) => {
    await page.goto('/rules');
    await expect(page.getByRole('status', { name: 'Loading BetProStar' })).toBeHidden({ timeout: 5000 });
    // Make the next page slow on purpose (1.5 s).
    await page.route('**/sports**', async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue().catch(() => undefined);
    });
    const spinner = page.getByRole('status', { name: 'Loading page' });
    await sportsLink(page, isMobile).click();
    await expect(spinner).toBeVisible();
    await expect(page).toHaveURL(/\/sports$/, { timeout: 5000 });
    await expect(spinner).toBeHidden();
  });

  test('the spinner never stays longer than 3 seconds', async ({ page, isMobile }) => {
    await page.goto('/rules');
    await expect(page.getByRole('status', { name: 'Loading BetProStar' })).toBeHidden({ timeout: 5000 });
    await page.route('**/sports**', async (route) => {
      await new Promise((r) => setTimeout(r, 6000));
      await route.continue().catch(() => undefined);
    });
    const spinner = page.getByRole('status', { name: 'Loading page' });
    await sportsLink(page, isMobile).click();
    await expect(spinner).toBeVisible();
    const t0 = Date.now();
    await expect(spinner).toBeHidden({ timeout: 4000 });
    expect(Date.now() - t0).toBeLessThan(3600);
  });
});
