import { expect, test } from '@playwright/test';
import { clearFixtures, insertSampleFixtures } from './db';

test.describe.configure({ mode: 'serial' });

test.describe('with no fixtures from the data feed', () => {
  test.beforeAll(clearFixtures);

  test('home shows the shell and an honest empty state', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'BetProStar home' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Join', exact: true }).first()).toBeVisible();
    await expect(page.getByText('No upcoming matches yet')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Top matches' })).toHaveCount(0);
    if (isMobile) await expect(page.getByRole('navigation', { name: 'Choose a sport' }).getByRole('link', { name: 'Aviator' })).toBeVisible(); // Aviator is still there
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
    // No big Aviator card any more: the row holds matches only.
    await expect(page.getByRole('link', { name: 'Aviator: open the crash game' })).toHaveCount(0);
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

  test('sport, day and sort pickers filter the match list and stay when switching tabs', async ({ page, isMobile }) => {
    await page.goto('/?tab=upcoming');
    const list = page.getByRole('region', { name: 'Matches', exact: true });
    const tabs = page.getByRole('navigation', { name: 'Match filters' });
    await expect(tabs.getByRole('link', { name: 'Top Events' })).toBeVisible();
    await expect(tabs.getByRole('link', { name: 'Upcoming' })).toHaveAttribute('aria-current', 'page');
    await expect(list).toContainText('Sample United');

    await list.getByRole('button', { name: 'Sport: All sports' }).click();
    const sheet = page.getByRole('dialog', { name: 'Sports' });
    await expect(sheet.getByRole('button', { name: /All matches/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet.getByRole('link', { name: /Live now/ })).toBeVisible();
    await expect(sheet.getByRole('link', { name: /Virtual Soccer/ })).toHaveAttribute('href', '/virtual');
    await sheet.getByRole('button', { name: /Basketball/ }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(/sport=basketball/);
    await expect(list).toContainText('Demo Dunkers');
    await expect(list).not.toContainText('Sample United');

    await list.getByLabel('Sort by').selectOption('league');
    await expect(page).toHaveURL(/sort=league/);
    await expect(list).toContainText('Demo Dunkers');

    // Six days from now there is nothing: an honest message, not an empty box.
    await list.getByLabel('Day').selectOption('6');
    await expect(list).toContainText('No matches for this choice');
    if (process.env.SHOT_DIR) {
      await expect(page.getByRole('status', { name: 'Loading BetProStar' })).toBeHidden({ timeout: 5000 });
      await list.getByLabel('Day').selectOption('');
      await expect(list).toContainText('Demo Dunkers');
      await list.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.SHOT_DIR}/filters-${isMobile ? 'mobile' : 'desktop'}.png` });
      await list.getByLabel('Day').selectOption('6');
    }

    // The live tab keeps the sport but has no day picker.
    await tabs.getByRole('link', { name: 'Live' }).click();
    await expect(page).toHaveURL(/tab=live.*sport=basketball/);
    await expect(list.getByLabel('Day')).toHaveCount(0);
    await expect(list.getByRole('button', { name: 'Sport: Basketball' })).toBeVisible();
  });

  test('desktop match table: sport and league headings, price columns, quick market buttons', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop table');
    await page.goto('/?tab=upcoming');
    const list = page.getByRole('region', { name: 'Matches', exact: true });
    const football = list.getByRole('region', { name: 'Football matches' });
    await expect(football).toContainText('Sample League');
    const row = football.locator('article', { hasText: 'Sample United' });
    await expect(row).toContainText(/ID \d+/);
    await expect(row.getByRole('button', { name: 'Sample United at 2.30' })).toBeVisible();
    await expect(row.getByRole('link', { name: /more markets on Sample United/ })).toHaveText('+12');
    // Switch the prices to Over/Under 2.5.
    await list.getByRole('navigation', { name: 'Market shown' }).getByRole('link', { name: 'Over/Under 2.5' }).click();
    await expect(page).toHaveURL(/market=over_under_2_5/);
    await expect(row.getByRole('button', { name: /Over 2\.5 at 1\.90/ })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Sample United at 2.30' })).toHaveCount(0);
    // The league folds away and opens again.
    await football.getByText('Sample League', { exact: true }).first().click();
    await expect(row).toBeHidden();
    await football.getByText('Sample League', { exact: true }).first().click();
    await expect(row).toBeVisible();
    // Search from the top bar.
    await page.getByRole('searchbox', { name: 'Search matches' }).first().fill('demo dunk');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/search\?q=demo/);
    await expect(page.getByRole('heading', { name: /Matches for/ })).toBeVisible();
    await expect(page.locator('main')).toContainText('Sample Shooters');
    await expect(page.locator('main')).not.toContainText('Sample United');
  });

  test('countries fold open with match counts; ticked leagues show their matches together', async ({ page, isMobile }) => {
    await page.goto('/?tab=countries');
    const land = page.getByRole('region', { name: 'Sampleland' });
    const header = land.getByRole('button', { name: /Sampleland/ });
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await expect(land).toContainText('Sample League'); // shown in capitals
    await expect(land).toContainText(/\(\d+\)/); // match counts
    await header.click(); // folds away
    await expect(land.getByRole('link', { name: /Sample League/ })).toHaveCount(0);
    await header.click();
    // Tick the whole country (its leagues), plus Demoland's basketball league.
    await land.getByRole('checkbox', { name: 'Pick every Sampleland league' }).check();
    await expect(land.getByRole('checkbox', { name: 'Pick Sample League' })).toBeChecked();
    await page.getByRole('checkbox', { name: 'Pick Demo Basketball League' }).check();
    const bar = page.getByRole('region', { name: 'Picked leagues' });
    await expect(bar).toContainText('2 leagues');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/countries-${isMobile ? 'mobile' : 'desktop'}.png` });
    await bar.getByRole('link', { name: 'Show matches' }).click();
    await expect(page).toHaveURL(/\/leagues\?ids=\d+,\d+/);
    await expect(page.getByRole('heading', { name: 'Your leagues' })).toBeVisible();
    await expect(page.locator('main')).toContainText('Sample United');
    await expect(page.locator('main')).toContainText('Demo Dunkers');
  });

  test('phones have a search bar on the home page for any match', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'desktop searches from the top bar');
    await page.goto('/');
    await page.getByRole('searchbox', { name: 'Search matches' }).fill('dunkers');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/search\?q=dunkers/);
    await expect(page.locator('main')).toContainText('Demo Dunkers');
  });

  test('leagues tab lists competitions', async ({ page }) => {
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

    // The 1 / X / 2 labels stay fully visible next to the odds.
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

  test('on a big desktop screen the site uses the full width', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop only');
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/');
    const sports = (await page.getByRole('navigation', { name: 'Sports' }).boundingBox())!;
    expect(sports.x).toBeLessThan(20); // the menu starts at the left edge
    // With nothing picked the bet slip is hidden and the matches use the whole width.
    const slip = page.locator('aside', { hasText: 'Bet slip' }).last();
    await expect(slip).toBeHidden();
    const list = (await page.getByRole('region', { name: 'Matches', exact: true }).boundingBox())!;
    expect(list.x + list.width).toBeGreaterThan(1860);
    // The first pick brings the slip in on the right; removing it hides it again.
    await page.getByRole('button', { name: 'Sample United at 2.30' }).first().click();
    await expect(slip).toBeVisible();
    const box = (await slip.boundingBox())!;
    expect(box.x + box.width).toBeGreaterThan(1860);
    await slip.getByRole('button', { name: 'Remove all' }).click();
    await expect(slip).toBeHidden();
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('18px'); // larger text
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });

  test('sports row: Virtual, Zoom Football and Navigator come right after Football; Casino is not in the row', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'The sports row is on phones; the desktop menu lists the games.');
    await page.goto('/');
    const chips = page.getByRole('navigation', { name: 'Choose a sport' });
    const names = await chips.getByRole('link').evaluateAll((els) => els.map((e) => e.lastElementChild?.textContent?.trim()));
    const i = names.indexOf('Football');
    expect(names.slice(i, i + 4)).toEqual(['Football', 'Virtual', 'Zoom Football', 'Navigator']);
    expect(names).not.toContain('Casino');
    for (const [name, heading] of [['Navigator', 'NAVIGATOR']]) {
      await chips.getByRole('link', { name, exact: true }).click();
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      await expect(page.getByText('Launching soon on BetProStar')).toBeVisible();
      await page.goBack();
    }
    // Zoom Football is live: its own page with the leagues.
    await chips.getByRole('link', { name: 'Zoom Football', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'ZOOM FOOTBALL' })).toBeVisible();
    await page.goBack();
    // So is Virtual Soccer.
    await chips.getByRole('link', { name: 'Virtual', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'VIRTUAL SOCCER' })).toBeVisible();
    await page.goBack();
  });

  test('sports row has a small Aviator icon then sports; the bottom bar has Home, All Sports, In-Play, My Bets and Casino', async ({ page, isMobile }) => {
    await page.goto('/');
    // Phones: the swipe row of sports. Desktop: the sports list in the left menu.
    const chips = page.getByRole('navigation', { name: isMobile ? 'Choose a sport' : 'Sports' });
    await expect(chips.getByRole('link', isMobile ? { name: 'Football', exact: true } : { name: /Football/ })).toBeVisible();
    if (isMobile) {
      await expect(chips.getByRole('link', { name: /Live/ })).toHaveCount(0);
      await expect(chips.getByText('Crash games')).toHaveCount(0);
    }
    if (isMobile) {
      // Aviator is the first, small tile of the sports row.
      const first = chips.getByRole('link').first();
      await expect(first).toHaveAccessibleName('Aviator');
      expect((await first.boundingBox())!.height).toBeLessThan(80);
      await first.click();
      await expect(page.getByRole('heading', { name: 'AVIATOR' })).toBeVisible();
      const bar = page.getByRole('navigation', { name: 'Primary' });
      // The bottom bar: Home, All Sports, In-Play, My Bets, Casino. No menu or Aviator.
      await expect(bar.getByRole('button', { name: 'Open menu' })).toHaveCount(0);
      await expect(bar.getByRole('link', { name: 'Aviator' })).toHaveCount(0);
      await bar.getByRole('link', { name: 'In-Play' }).click();
      await expect(page).toHaveURL(/\/live$/);
      await expect(bar.getByRole('link', { name: 'In-Play' })).toHaveAttribute('aria-current', 'page');
      // All Sports opens the Sports sheet; a sport opens its page.
      await bar.getByRole('button', { name: 'All Sports' }).click();
      const sheet = page.getByRole('dialog', { name: 'Sports' });
      await expect(sheet.getByRole('link', { name: /Live now/ })).toBeVisible();
      await sheet.getByRole('button', { name: /Football/ }).click();
      await expect(page).toHaveURL(/\/sports\/football$/);
      await expect(bar.getByRole('button', { name: 'All Sports' })).toHaveAttribute('aria-current', 'page');
      await page.goto('/sports');
      await expect(page.getByRole('heading', { level: 1, name: /Sports/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /All matches/ })).toBeVisible();
      // Upcoming has its own page with the pickers; Home goes back.
      await page.goto('/upcoming');
      await expect(page.getByRole('heading', { name: 'Upcoming matches' })).toBeVisible();
      const up = page.getByRole('region', { name: 'Upcoming matches' });
      await expect(up).toContainText('Sample United');
      await up.getByRole('button', { name: 'Sport: All sports' }).click();
      await page.getByRole('dialog', { name: 'Sports' }).getByRole('button', { name: /Basketball/ }).click();
      await expect(page).toHaveURL(/\/upcoming\?sport=basketball/);
      await expect(up).toContainText('Demo Dunkers');
      await expect(up).not.toContainText('Sample United');
      await bar.getByRole('link', { name: 'Home' }).click();
      await expect(page).toHaveURL(/\/$/);
      await expect(bar.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
      // Every label in the bar is shown whole.
      for (const name of ['Home', 'All Sports', 'In-Play', 'My Bets', 'Casino']) {
        const link = bar.getByRole(name === 'All Sports' ? 'button' : 'link', { name });
        expect(await link.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      }
      await page.goto('/');
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/home-nav-mobile.png` });
    } else {
      await page.getByRole('navigation', { name: 'Games' }).getByRole('link', { name: 'Aviator' }).click();
      await expect(page.getByRole('heading', { name: 'AVIATOR' })).toBeVisible();
    }
  });

  test('the name BetProStar sits on one line at the top left: Bet in blue, ProStar in green', async ({ page }) => {
    await page.goto('/');
    const logo = page.getByRole('link', { name: 'BetProStar home' }).filter({ visible: true }).first();
    await expect(logo).toHaveText('BetProStar');
    const bet = logo.getByText('Bet', { exact: true });
    const pro = logo.getByText('ProStar', { exact: true });
    const [b, p] = [(await bet.boundingBox())!, (await pro.boundingBox())!];
    expect(Math.abs(b.y - p.y)).toBeLessThan(2); // same line, nothing floating
    expect(b.x).toBeLessThan(110); // top left, just after the menu button on phones
    const color = async (l: typeof bet) => l.evaluate((el) => getComputedStyle(el).color);
    expect(await color(bet)).toMatch(/rgb\(\s*(21, 80, 224|47, 107, 255)\)/);
    expect(await color(pro)).toMatch(/rgb\(\s*(21, 128, 61|22, 163, 74)\)/);
  });

  test('mobile menu opens and closes; desktop shows sidebars', async ({ page, isMobile }) => {
    await page.goto('/');
    if (isMobile) {
      // The menu button sits in the top-left corner, then the logo; Home is in the bottom bar's left corner.
      const header = page.locator('header').first();
      await expect(header.getByRole('link', { name: 'BetProStar home' })).toBeVisible();
      const menuButton = header.getByRole('button', { name: 'Open menu' });
      const [mb, lg] = [(await menuButton.boundingBox())!, (await header.getByRole('link', { name: 'BetProStar home' }).boundingBox())!];
      expect(mb.x).toBeLessThan(lg.x);
      expect(mb.x).toBeLessThan(16);
      const bar = page.getByRole('navigation', { name: 'Primary' });
      await expect(bar.getByRole('button', { name: 'Open menu' })).toHaveCount(0);
      expect((await bar.getByRole('link', { name: 'Home' }).boundingBox())!.x).toBeLessThan(80);
      expect(mb.y).toBeLessThan(60); // top of the screen
      await menuButton.click();
      const menu = page.getByRole('dialog', { name: 'Menu' });
      await expect(menu).toContainText('Responsible gambling');
      await expect(menu.getByRole('link', { name: 'Join' })).toHaveAttribute('href', '/register');
      await expect(menu.getByRole('navigation', { name: 'Quick links' }).getByRole('link', { name: 'Virtual' })).toHaveAttribute('href', '/virtual');
      await expect(menu.getByRole('link', { name: 'All games' })).toHaveAttribute('href', '/casino');
      await expect(menu.getByRole('navigation', { name: 'Sports menu' }).getByRole('link', { name: /Football/ })).toBeVisible();
      // The menu covers the screen (not squeezed inside the header).
      expect((await menu.boundingBox())!.height).toBeGreaterThan(page.viewportSize()!.height - 2);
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

test.describe('legal pages', () => {
  test('terms summarise the rules with the right numbers; privacy explains the data', async ({ page }) => {
    await page.goto('/terms');
    await expect(page.getByRole('heading', { level: 1, name: 'Terms and Conditions' })).toBeVisible();
    await expect(page.getByText('Effective 5 December 2026')).toBeVisible();
    const main = page.locator('main');
    await expect(main).toContainText('every option locks from the 75th minute');
    await expect(main).toContainText('40% is taken off the winnings');
    await expect(main).toContainText('Refund = (total odds ÷ 25) ÷ odds of the losing match');
    await expect(main).toContainText('the fee is 0%');
    await page.getByRole('navigation', { name: 'Contents' }).getByRole('link', { name: /One losing match refund/ }).click();
    await expect(page).toHaveURL(/#refund$/);
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
    await expect(page.locator('main')).toContainText('We never sell your personal information');
    await expect(page.locator('main')).toContainText('No advertising cookies');
  });
});

test('Home, Live and Upcoming each have their own banner', async ({ page }) => {
  const seen: string[] = [];
  for (const [path, label, title] of [
    ['/', 'Promotions', 'BET ON THE GAMES YOU LOVE'],
    ['/live', 'Live betting', 'BET WHILE THE MATCH IS ON'],
    ['/upcoming', 'Pre-match betting', 'PLAN YOUR BETS EARLY'],
  ] as const) {
    await page.goto(path);
    const banner = page.getByRole('region', { name: label });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(title);
    seen.push(await banner.evaluate((el) => getComputedStyle(el).backgroundImage));
    const h = (await banner.boundingBox())!.height;
    expect(h).toBeGreaterThan(60); // a compact strip…
    expect(h).toBeLessThan(105); // …never a big block
  }
  expect(new Set(seen).size).toBe(3); // three different colours
});

test.describe('over/under and top matches everywhere', () => {
  test.beforeAll(async () => {
    await clearFixtures();
    await insertSampleFixtures();
  });

  test('over/under lines show as one table: a row per line, under on the left, over on the right', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: '+12 more markets' }).first().click();
    const table = page.getByRole('region', { name: 'Total goals', exact: true });
    await expect(table).toBeVisible();
    // No separate box per line any more.
    await expect(page.getByRole('region', { name: 'Total goals 2.5' })).toHaveCount(0);
    const cells = await table.getByRole('button', { name: / at / }).allInnerTexts(); // odds only, not the ⓘ
    expect(cells.map((c) => c.replace(/\s+/g, ' ').trim())).toEqual([
      'under 1.5 3.40', 'over 1.5 1.30',
      'under 2.5 1.90', 'over 2.5 1.90',
      'under 3.5 1.35', 'over 3.5 3.10',
      'under 4.5 1.13', 'over 4.5 5.80',
    ]);
    // Under sits left of over on the same row.
    const u = (await table.getByRole('button', { name: /^Under 2\.5 at/ }).boundingBox())!;
    const o = (await table.getByRole('button', { name: /^Over 2\.5 at/ }).boundingBox())!;
    expect(Math.abs(u.y - o.y)).toBeLessThan(2);
    expect(u.x).toBeLessThan(o.x);
    await table.getByRole('button', { name: /^Over 3\.5 at/ }).click();
    await expect(table.getByRole('button', { name: /^Over 3\.5 at/ })).toHaveAttribute('aria-pressed', 'true');
  });

  test('the Top matches row is on Home, Live and Upcoming', async ({ page }) => {
    for (const path of ['/', '/live', '/upcoming']) {
      await page.goto(path);
      const row = page.getByRole('region', { name: 'Top matches' });
      await expect(row, path).toBeVisible();
      await expect(row.locator('article').first()).toBeVisible();
    }
  });
});
