import { expect, test } from '@playwright/test';
import { withDb } from './db';

test.describe.configure({ mode: 'serial' });

const clean = () => withDb((h) => h.sql`truncate promotion_grants, promotions restart identity cascade`);
test.beforeAll(clean);
test.afterAll(clean);

test('active promotions become live banners on the home page, and disappear when switched off', async ({ page }) => {
  await withDb(
    (h) => h.sql`insert into promotions (type, name, description, rules, active) values
      ('deposit', 'Welcome bonus 100%', 'Double your first deposit up to $20.', ${JSON.stringify({ reward: 'cash', firstDepositOnly: true, percentBp: 10000, maxBonusCents: 2000, minDepositCents: 100, freeBetMinOddsMilli: 1000, freeBetExpiryDays: 7 })}::jsonb, true),
      ('cashback', 'Weekly cashback', null, ${JSON.stringify({ reward: 'cash', period: 'weekly', percentBp: 1000, minLossCents: 500, maxCashbackCents: 5000, freeBetMinOddsMilli: 1000, freeBetExpiryDays: 7 })}::jsonb, true),
      ('big_friday', 'Hidden offer', null, ${JSON.stringify({ reward: 'cash', minStakeCents: 1000, mode: 'fixed', amountCents: 300, percentBp: 0, maxRewardCents: 300, freeBetMinOddsMilli: 1000, freeBetExpiryDays: 7 })}::jsonb, false)`,
  );
  await page.emulateMedia({ reducedMotion: 'reduce' }); // keep the slides still while checking each one
  await page.goto('/');
  const banner = page.getByRole('region', { name: 'Promotions' });
  await expect(banner).toContainText('Welcome bonus 100%');
  await expect(banner).toContainText('Double your first deposit up to $20.');
  const dots = banner.getByRole('tab');
  await expect(dots).toHaveCount(3); // two active promotions + the welcome banner; the inactive one is not shown
  await dots.nth(1).click();
  await expect(banner).toContainText('Weekly cashback');
  await expect(banner).toContainText('10% of your weekly net losses back'); // the summary when there is no description
  await dots.nth(2).click();
  await expect(banner).toContainText('BET ON THE GAMES YOU LOVE');
  await banner.getByRole('link', { name: /JOIN BETPROSTAR/ }).isVisible();
  await dots.nth(0).click();
  await banner.getByRole('link', { name: /See promotion/ }).click();
  await expect(page).toHaveURL(/\/promotions$/);

  await withDb((h) => h.sql`update promotions set active = false`);
  await page.goto('/');
  await expect(banner.getByRole('tab')).toHaveCount(0);
  await expect(banner).toContainText('BET ON THE GAMES YOU LOVE');
});

test('banners rotate by themselves', async ({ page }) => {
  await withDb((h) => h.sql`update promotions set active = true where name = 'Welcome bonus 100%'`);
  await page.goto('/');
  const banner = page.getByRole('region', { name: 'Promotions' });
  await expect(banner).toContainText('Welcome bonus 100%');
  await expect(banner).toContainText('BET ON THE GAMES YOU LOVE', { timeout: 8000 });
});
