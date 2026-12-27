import { createServer, type Server } from 'node:http';
import { createHmac } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { adminUsers, users } from '@betpro/db';
import { hashPassword, PLAYER_SCRYPT_N } from '../apps/api/src/common/password';
import { withDb } from './db';

const ADMIN = 'http://localhost:3101/admin';
const API = 'http://localhost:4100/api';
const PHONE = '+263771239981';
const SECRET = 'whsec_e2e_0123456789abcdef';
let userId = 0;

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');

/** A stand-in for api.hzura.com on port 4198 (the API is pointed at it in playwright.config.ts). */
let server: Server | null = null;
const launches: Record<string, unknown>[] = [];

test.beforeAll(async ({ request }, info) => {
  if (info.project.name !== 'desktop') return;
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const json = (status: number, b: unknown) => {
        res.statusCode = status;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(b));
      };
      if (req.url?.startsWith('/game.html')) {
        res.setHeader('content-type', 'text/html');
        return res.end(`<!doctype html><title>game</title><h1>Fake game: ${new URL(req.url, 'http://x').searchParams.get('mode')}</h1>`);
      }
      if (req.headers.authorization !== 'Bearer hz_e2e_0123456789abcdef') return json(403, { error: 'ip_not_allowed' });
      if (req.url === '/api/v1/casino/providers') return json(200, { data: [{ id: 'pragmatic', name: 'Pragmatic Play', image: '' }, { id: 'spribe', name: 'Spribe', image: '' }] });
      if (req.url?.startsWith('/api/v1/casino/games?')) {
        const q = new URL(req.url, 'http://x').searchParams;
        const all = [
          { id: 'PP-sweetbonanza', name: 'Sweet Bonanza', provider_id: 'pragmatic', provider_name: 'Pragmatic Play', category: 'CASINO/SLOT', images: [], demo_support: true, supported_devices: ['desktop', 'mobile'] },
          { id: 'XX-navigator', name: 'Navigator', provider_id: 'pragmatic', provider_name: 'Pragmatic Play', category: 'CASINO/CRASH', images: [{ type: 'thumbnail', url: 'https://cdn.hzura.test/navigator.png' }], demo_support: true, supported_devices: ['desktop', 'mobile'] },
          { id: 'AVR-aviator', name: 'Aviator', provider_id: 'AVR', provider_name: 'Aviator Studio', category: 'CASINO/CRASH', images: [{ type: 'thumbnail', url: 'https://cdn.hzura.test/aviator.png' }], demo_support: false, supported_devices: ['desktop', 'mobile'] },
          { id: 'SPB-aviator', name: 'Aviator', provider_id: 'spribe', provider_name: 'Spribe', category: 'CASINO/CRASH', images: [{ type: 'thumbnail', url: 'https://cdn.hzura.test/spribe.png' }], demo_support: false, supported_devices: ['desktop', 'mobile'] },
          { id: 'IO-chickenroad', name: 'Chicken Road', provider_id: 'inout', provider_name: 'InOut Games', category: 'CASINO/RUSH', images: [], demo_support: true, supported_devices: ['desktop', 'mobile'] },
          { id: 'SP-mines', name: 'Mines', provider_id: 'spribe', provider_name: 'Spribe', category: 'CASINO/INSTANT', images: [], demo_support: true, supported_devices: ['desktop', 'mobile'] },
        ];
        const games = all.filter((g) => (!q.get('provider') || g.provider_id === q.get('provider')) && (!q.get('search') || g.name.toLowerCase().includes(q.get('search')!.toLowerCase())));
        return json(200, { data: games, pagination: { page: 1, limit: 48, total: games.length, total_pages: 1 } });
      }
      const m = /^\/api\/v1\/casino\/games\/([^/]+)\/launch$/.exec(req.url ?? '');
      if (m) {
        const body = JSON.parse(raw || '{}') as Record<string, unknown>;
        launches.push({ game: m[1], ...body });
        return json(200, { url: `http://localhost:4198/game.html?mode=${body.mode}` });
      }
      json(404, { error: 'not_found' });
    });
  });
  await new Promise<void>((ok) => server!.listen(4198, ok));

  await withDb(async (h) => {
    await h.sql`delete from casino_transactions`;
    await h.sql`delete from admin_users where email = 'casino@betpro.test'`;
    await h.db.insert(adminUsers).values({ email: 'casino@betpro.test', passwordHash: await hashPassword('casino-pass-123'), role: 'owner' });
    const [u] = await h.db
      .insert(users)
      .values({ phone: PHONE, countryCode: 'ZW', fullName: 'Rudo Casino', passwordHash: await hashPassword('casinopass1', PLAYER_SCRYPT_N), status: 'active', phoneVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: users.phone, set: { status: 'active' } })
      .returning();
    userId = u!.id;
  });
  const token = await adminToken(request);
  await request.post(`${API}/admin/players/${userId}/wallet`, { headers: { authorization: `Bearer ${token}` }, data: { type: 'deposit', amountUsd: 10, note: 'cash', requestId: `casino-${Date.now()}` } });
});

test.afterAll(async ({ request }) => {
  if (server) await keys(request, false);
  await new Promise((ok) => (server ? server.close(ok) : ok(null)));
});

async function adminToken(request: APIRequestContext) {
  return (await (await request.post(`${API}/admin/auth/login`, { data: { email: 'casino@betpro.test', password: 'casino-pass-123' } })).json()).token as string;
}
async function keys(request: APIRequestContext, on: boolean) {
  const values = on ? { HZURA_API_KEY: 'hz_e2e_0123456789abcdef', HZURA_SIGNING_SECRET: SECRET } : { HZURA_API_KEY: null, HZURA_SIGNING_SECRET: null };
  expect((await request.put(`${API}/admin/integrations`, { headers: { authorization: `Bearer ${await adminToken(request)}` }, data: { values } })).ok()).toBe(true);
}
/** HZURA calling our wallet, signed. */
async function hzura(request: APIRequestContext, body: Record<string, unknown>) {
  const raw = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', SECRET).update(`${ts}.${raw}`).digest('hex');
  return request.post(`${API}/casino/hzura/wallet`, { data: raw, headers: { 'content-type': 'application/json', 'x-hzura-timestamp': ts, 'x-hzura-signature': sig } });
}

test('casino without a HZURA key says coming soon', async ({ page, request }) => {
  await keys(request, false);
  await page.goto('/casino');
  await expect(page.getByRole('heading', { name: 'Casino is coming soon' })).toBeVisible();
});

test('casino lobby: search, providers, real money with the balance (no demo); staff see it', async ({ page, request }) => {
  await keys(request, true);
  await page.goto('/casino');
  await expect(page.getByRole('heading', { name: 'Casino', exact: true })).toBeVisible();
  // Chicken Road games first, then crash & flying games (Aviator before Navigator), then fast games, then all the rest.
  const chicken = page.getByRole('list', { name: 'Chicken Road games' });
  await expect(chicken.getByTestId('casino-game')).toHaveCount(1);
  await expect(chicken).toContainText('Chicken Road');
  const order = await page.getByRole('heading', { level: 2 }).allInnerTexts();
  expect(order.slice(0, 3).map((t) => t.replace(/^\W+/, ''))).toEqual(['Chicken Road games', 'Crash & flying games', 'Fast games']);
  const crash = page.getByRole('list', { name: 'Crash & flying games' });
  await expect(crash.getByTestId('casino-game')).toHaveCount(2);
  await expect(crash.getByTestId('casino-game').first()).toContainText('Aviator');
  await expect(crash.getByTestId('casino-game').nth(1)).toContainText('Navigator');
  const fast = page.getByRole('list', { name: 'Fast games' });
  await expect(fast.getByTestId('casino-game')).toHaveCount(1);
  await expect(fast).toContainText('Mines');
  const grid = page.getByRole('list', { name: 'Casino games' });
  await expect(grid.getByTestId('casino-game')).toHaveCount(1);
  await expect(grid).toContainText('Sweet Bonanza');
  // The category tabs show one collection each.
  await page.getByRole('navigation', { name: 'Game categories' }).getByRole('link', { name: 'Crash & flying' }).click();
  await expect(grid.getByTestId('casino-game')).toHaveCount(2);
  await expect(grid.getByTestId('casino-game').first()).toContainText('Aviator');
  await page.getByRole('navigation', { name: 'Game categories' }).getByRole('link', { name: 'Fast games' }).click();
  await expect(grid.getByTestId('casino-game')).toHaveCount(1);
  await expect(grid).toContainText('Mines');
  // Searching from a category tab looks through every game; results come as you type.
  await page.getByPlaceholder('Search games').fill('sweet');
  await expect(page).toHaveURL(/q=sweet/);
  await expect(page.getByRole('status').filter({ hasText: 'Results for “sweet”' })).toBeVisible();
  await expect(grid.getByTestId('casino-game')).toHaveCount(1);
  await expect(grid).toContainText('Sweet Bonanza');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(page).not.toHaveURL(/q=/);
  await page.getByRole('navigation', { name: 'Game categories' }).getByRole('link', { name: 'Chicken Road' }).click();
  await expect(grid.getByTestId('casino-game')).toHaveCount(1);
  await expect(grid).toContainText('Chicken Road');
  const tabs = page.getByRole('navigation', { name: 'Game categories' });
  for (const name of ['Slots', 'Live casino', 'Game shows', 'Roulette', 'Blackjack', 'Baccarat', 'Poker & cards', 'Table games', 'Jackpots', 'Megaways', 'Fishing games', 'Bingo & lottery']) await expect(tabs.getByRole('link', { name })).toBeVisible();
  await page.goto('/casino');
  await expect(grid).toContainText('Pragmatic Play · slot');

  // Provider filter and search.
  await page.getByLabel('Game provider').selectOption('spribe');
  await expect(page).toHaveURL(/provider=spribe/);
  // Spribe's Aviator is hidden: only their other games show.
  await expect(grid.getByTestId('casino-game')).toHaveCount(1);
  await expect(grid).toContainText('Mines');
  await expect(grid).not.toContainText('Aviator');

  // The Aviator button shows Aviator Studio's Aviator picture and opens the game.
  // 1×1 red pixel: stands in for the Aviator picture HZURA's CDN serves.
  await page.route('https://cdn.hzura.test/**', (r) => r.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64') }));
  await page.goto('/aviator');
  await expect(page.getByRole('img', { name: 'Aviator by Aviator Studio' })).toHaveAttribute('src', 'https://cdn.hzura.test/aviator.png');
  await expect(page.getByRole('link', { name: 'Play Aviator' })).toHaveAttribute('href', '/casino/play/AVR-aviator?name=Aviator');
  await expect(page.getByRole('link', { name: 'Try the demo' })).toHaveCount(0);
  await expect(page.getByTestId('aviator-game-image').first()).toHaveAttribute('src', 'https://cdn.hzura.test/aviator.png');
  // Navigator: the game's picture on its button and page, with Play only.
  await page.goto('/navigator');
  await expect(page.getByRole('img', { name: 'Navigator by Pragmatic Play' })).toHaveAttribute('src', 'https://cdn.hzura.test/navigator.png');
  await expect(page.getByRole('link', { name: 'Play Navigator' })).toHaveAttribute('href', '/casino/play/XX-navigator?name=Navigator');
  await expect(page.getByRole('link', { name: 'Try the demo' })).toHaveCount(0);
  await expect(page.getByTestId('navigator-game-image').first()).toHaveAttribute('src', 'https://cdn.hzura.test/navigator.png');
  await page.goto('/casino');
  await page.getByPlaceholder('Search games').fill('swe');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/q=swe/);
  await expect(grid.getByTestId('casino-game')).toHaveCount(1);

  // No demo anywhere: every game is played for real money, and a logged-out visitor is asked to log in.
  await expect(page.getByRole('link', { name: /^Demo / })).toHaveCount(0);
  await expect(page.getByText('Demo', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Play Sweet Bonanza' }).click();
  await expect(page.getByRole('heading', { name: 'Sweet Bonanza' })).toBeVisible();
  await expect(page.getByText('Log in to play for real money')).toBeVisible();
  await expect(page.getByText(/Try the demo/)).toHaveCount(0);
  await expect(page.getByText('Real money', { exact: true })).toHaveCount(0);
  // The game fills the screen: the site's header, menus and floating buttons are hidden.
  const screen = page.getByTestId('game-screen');
  const area = await screen.boundingBox();
  const view = page.viewportSize()!;
  expect(area).toMatchObject({ x: 0, y: 0, width: view.width, height: view.height });
  await expect(page.locator('header').first()).toBeHidden();
  await expect(page.getByRole('link', { name: 'Open full screen' })).toHaveCount(0);
  expect(await page.evaluate(() => document.elementFromPoint(window.innerWidth / 2, window.innerHeight - 5)?.closest('[data-testid="game-screen"]') !== null)).toBe(true);
  await expect(page.getByRole('button', { name: /^(Full screen|Exit full screen)$/ })).toBeVisible();
  // Closing goes back to the lobby and the site shows again.
  await page.getByRole('button', { name: 'Close game' }).click();
  await expect(page).toHaveURL(/\/casino$/);
  await expect(page.locator('header').first()).toBeVisible();
  await page.goBack();
  await expect(screen).toBeVisible();

  // Real money needs a login.
  await page.goto('/casino/play/PP-sweetbonanza?name=Sweet%20Bonanza');
  await expect(page.getByText('Log in to play for real money')).toBeVisible();
  await page.getByRole('link', { name: 'Log in' }).last().click();
  await page.getByLabel('Phone number').fill('0771239981');
  await page.getByLabel('Password', { exact: true }).fill('casinopass1');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/casino\/play\/PP-sweetbonanza/);
  await expect(page.frameLocator('iframe[title="Sweet Bonanza"]').getByRole('heading', { name: 'Fake game: real' })).toBeVisible();
  expect(launches.at(-1)).toMatchObject({ game: 'PP-sweetbonanza', player_id: `bps-${userId}`, mode: 'real', currency: 'USD' });

  // The game bets $2 and wins $5: the player's balance follows.
  const pid = `bps-${userId}`;
  expect((await (await hzura(request, { operation: 'DEBIT', player_id: pid, currency: 'USD', transaction_id: 'E1', amount: '2.00', reason: 'BET', round_id: 'ER1', game_id: 'PP-sweetbonanza' })).json()).balance).toBe('8.00');
  expect((await (await hzura(request, { operation: 'CREDIT', player_id: pid, currency: 'USD', transaction_id: 'E2', amount: '5.00', reason: 'WIN', round_id: 'ER1', game_id: 'PP-sweetbonanza', round_completed: true })).json()).balance).toBe('13.00');
  await page.goto('/wallet');
  await expect(page.locator('main')).toContainText('Casino win');
  await expect(page.locator('main')).toContainText('Casino bet');
  // My bets → Casino: the round with its stake, win and result.
  await page.goto('/my-bets');
  await page.getByRole('navigation', { name: 'Filter bets' }).getByRole('link', { name: 'Casino' }).click();
  const round = page.getByRole('list', { name: 'Casino bets' }).getByTestId('casino-bet').first();
  await expect(round).toContainText('Sweetbonanza');
  await expect(round).toContainText('Stake $2.00');
  await expect(round).toContainText('Won $5.00');
  await expect(round).toContainText('+$3.00');
  // The lobby shows the real win in its winners strip, with the number masked.
  await page.goto('/casino');
  await expect(page.getByLabel('Recent winners')).toContainText('WON 5.00 USD');
  await expect(page.getByLabel('Recent winners')).toContainText('263***981');

  // Staff: casino report and the HZURA box in Keys & integrations.
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill('casino@betpro.test');
  await page.getByLabel('Password').fill('casino-pass-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.goto(`${ADMIN}/casino`);
  await expect(page.getByText('Connected: real money and demo (USD)')).toBeVisible();
  await expect(page.getByTestId('casino-profit')).toHaveText('−$3.00');
  await expect(page.getByTestId('casino-tile-Playing now')).toHaveText('1');
  await expect(page.getByRole('table', { name: 'Top games' })).toContainText('Sweetbonanza');
  await expect(page.getByRole('table', { name: 'Biggest wins' })).toContainText('$5.00');
  await page.getByRole('navigation', { name: 'Period' }).getByRole('link', { name: 'All time' }).click();
  await expect(page.getByTestId('casino-profit')).toHaveText('−$3.00');
  await expect(page.getByTestId('casino-wallet-url')).toContainText('/api/casino/hzura/wallet');
  await expect(page.getByRole('table', { name: 'Latest casino movements' }).getByRole('row').filter({ hasText: 'Win' }).first()).toContainText('$5.00');
  await page.goto(`${ADMIN}/integrations`);
  const box = page.getByRole('region', { name: 'Casino games: HZURA' });
  await expect(box.getByText('Working')).toBeVisible();
  await box.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText('Connected: 2 game providers available.')).toBeVisible();
});
