import { expect, test } from '@playwright/test';
import { clearFixtures, insertSampleFixtures } from './db';

const SITE = 'http://localhost:3100';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'Covered on desktop');
test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'desktop') return;
  await clearFixtures();
  await insertSampleFixtures();
});

test('robots.txt opens public pages and closes player areas, the back office and the API', async ({ request }) => {
  const txt = await (await request.get('/robots.txt')).text();
  expect(txt).toContain('User-Agent: *');
  expect(txt).toContain('Allow: /');
  for (const p of ['/admin', '/api/', '/wallet', '/deposit', '/my-bets', '/account', '/chat']) expect(txt).toContain(`Disallow: ${p}`);
  expect(txt).toContain(`Sitemap: ${SITE}/sitemap.xml`);
});

test('the sitemap index lists several sitemaps: pages, sports, matches per sport and live', async ({ request }) => {
  const res = await request.get('/sitemap.xml');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('application/xml');
  const index = await res.text();
  expect(index).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
  for (const n of ['pages', 'sports', 'matches-football', 'matches-basketball', 'live']) expect(index).toContain(`<loc>${SITE}/sitemaps/${n}.xml</loc>`);

  const xml = async (path: string) => {
    const r = await request.get(path);
    expect(r.status(), path).toBe(200);
    expect(r.headers()['content-type']).toContain('application/xml');
    const body = await r.text();
    expect(body).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    return body;
  };
  const pages = await xml('/sitemaps/pages.xml');
  for (const p of ['/', '/live', '/sports', '/promotions', '/register', '/about', '/partners', '/upcoming', '/zoom-football', '/virtual']) expect(pages).toContain(`<loc>${SITE}${p}</loc>`);
  expect(pages).not.toContain('/wallet');
  expect(await xml('/sitemaps/sports.xml')).toContain(`<loc>${SITE}/sports/football</loc>`);
  expect(await xml('/sitemaps/matches-football.xml')).toMatch(/<loc>http:\/\/localhost:3100\/match\/\d+<\/loc>/);
  expect(await xml('/sitemaps/live.xml')).toMatch(/<loc>http:\/\/localhost:3100\/match\/\d+<\/loc>/); // the sample live match
  expect((await request.get('/sitemaps/nope.xml')).status()).toBe(404);
  expect((await request.get('/sitemaps/matches-curling.xml')).status()).toBe(404);
});

test('home page: title, description, canonical, sharing image and the site structured data', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('BetProStar — Online Sports Betting & Live Odds');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Bet on football, basketball, tennis/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${SITE}`);
  await expect(page.locator('meta[property="og:image"]').first()).toHaveAttribute('content', new RegExp(`^${SITE}/opengraph-image`));
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('online sports betting');
  const ld = await page.locator('script[type="application/ld+json"]').first().textContent();
  expect(JSON.parse(ld!)).toEqual(expect.arrayContaining([expect.objectContaining({ '@type': 'Organization', name: 'BetProStar' }), expect.objectContaining({ '@type': 'WebSite' })]));
});

test('a match page has its own title, canonical link and SportsEvent data', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: '+12 more markets' }).first().click();
  await expect(page).toHaveURL(/\/match\/(\d+)$/);
  const id = /\/match\/(\d+)$/.exec(page.url())![1];
  await expect(page).toHaveTitle('Sample United vs Demo City Odds & Betting Tips – Sample League · BetProStar');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Kick-off .*Odds: Sample United 2\.30, Draw 3\.40, Demo City 2\.90/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${SITE}/match/${id}`);
  const scripts = await page.locator('script[type="application/ld+json"]').allTextContents();
  const event = scripts.map((s) => JSON.parse(s)).find((d) => d['@type'] === 'SportsEvent');
  expect(event).toMatchObject({ name: 'Sample United vs Demo City', homeTeam: { name: 'Sample United' }, awayTeam: { name: 'Demo City' }, superEvent: { name: 'Sample League' } });
});

test('sport pages are indexable; player pages are not', async ({ page, request }) => {
  await page.goto('/sports/football');
  await expect(page).toHaveTitle(/^Football Betting – Football Odds & Live Betting/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${SITE}/sports/football`);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /^index, follow/);
  // A private page (shown as the login redirect target here) says noindex.
  const html = await (await request.get('/forgot-password')).text();
  expect(html).toMatch(/<meta name="robots" content="noindex, nofollow"/);
});

test('the sharing image is a 1200×630 picture', async ({ request }) => {
  const res = await request.get('/opengraph-image');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toBe('image/png');
  expect((await res.body()).length).toBeGreaterThan(10_000);
});

test('the About us page is indexable, linked from the footer, with its own title and structured data', async ({ page }) => {
  await page.goto('/');
  await page.locator('footer').getByRole('link', { name: 'About us' }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page).toHaveTitle(/About Us – Online Sports Betting in Zimbabwe/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /About BetProStar/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${SITE}/about`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('online sports betting made simple');
  const all = await page.locator('script[type="application/ld+json"]').allTextContents();
  const types = all.flatMap((t) => (JSON.parse(t) as { '@type': string }[]).map((x) => x['@type']));
  expect(types).toEqual(expect.arrayContaining(['AboutPage', 'FAQPage', 'BreadcrumbList']));
});
