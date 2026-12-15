import { getMatches, getSports } from '@/lib/api';
import { SITE_URL } from '@/lib/site';

/**
 * Several sitemaps, listed by a sitemap index at /sitemap.xml:
 *   /sitemaps/pages.xml            main pages
 *   /sitemaps/sports.xml           every sport
 *   /sitemaps/matches-<sport>.xml  upcoming matches of that sport (up to 100 each)
 *   /sitemaps/live.xml             matches being played now
 * Search Console then reports each group separately.
 */
type Entry = { path: string; changefreq: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly'; priority: number };

const PAGES: Entry[] = [
  { path: '/', changefreq: 'hourly', priority: 1 },
  { path: '/live', changefreq: 'always', priority: 0.9 },
  { path: '/sports', changefreq: 'daily', priority: 0.8 },
  { path: '/promotions', changefreq: 'daily', priority: 0.7 },
  { path: '/upcoming', changefreq: 'hourly', priority: 0.8 },
  { path: '/zoom-football', changefreq: 'hourly', priority: 0.7 },
  { path: '/virtual', changefreq: 'hourly', priority: 0.7 },
  { path: '/about', changefreq: 'monthly', priority: 0.6 },
  { path: '/partners', changefreq: 'monthly', priority: 0.5 },
  { path: '/casino', changefreq: 'weekly', priority: 0.5 },
  { path: '/register', changefreq: 'monthly', priority: 0.6 },
  { path: '/rules', changefreq: 'monthly', priority: 0.4 },
  { path: '/responsible-gambling', changefreq: 'monthly', priority: 0.3 },
  { path: '/terms', changefreq: 'monthly', priority: 0.2 },
  { path: '/privacy', changefreq: 'monthly', priority: 0.2 },
];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SLUG = /^[a-z0-9-]{1,40}$/;

export function xmlResponse(body: string) {
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=1800' } });
}

function urlset(entries: Entry[]) {
  const now = new Date().toISOString();
  const urls = entries
    .map((e) => `<url><loc>${esc(SITE_URL + e.path)}</loc><lastmod>${now}</lastmod><changefreq>${e.changefreq}</changefreq><priority>${e.priority.toFixed(1)}</priority></url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** The sitemap index: one line per sitemap. */
export async function sitemapIndex(): Promise<string> {
  const sports = await getSports();
  const names = ['pages', 'sports', ...(sports.ok ? sports.data.filter((s) => SLUG.test(s.slug)).map((s) => `matches-${s.slug}`) : []), 'live'];
  const now = new Date().toISOString();
  const items = names.map((n) => `<sitemap><loc>${esc(`${SITE_URL}/sitemaps/${n}.xml`)}</loc><lastmod>${now}</lastmod></sitemap>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</sitemapindex>\n`;
}

/** One sitemap by name (without .xml), or null if there is no such sitemap. */
export async function sitemapByName(name: string): Promise<string | null> {
  if (name === 'pages') return urlset(PAGES);
  if (name === 'sports') {
    const sports = await getSports();
    return urlset((sports.ok ? sports.data : []).filter((s) => SLUG.test(s.slug)).map((s) => ({ path: `/sports/${s.slug}`, changefreq: 'hourly', priority: 0.8 })));
  }
  if (name === 'live') {
    const live = await getMatches({ status: 'live', limit: 100 });
    return urlset((live.ok ? live.data : []).map((m) => ({ path: `/match/${m.id}`, changefreq: 'always', priority: 0.7 })));
  }
  const m = /^matches-([a-z0-9-]{1,40})$/.exec(name);
  if (m) {
    const sports = await getSports();
    if (sports.ok && !sports.data.some((s) => s.slug === m[1])) return null;
    const matches = await getMatches({ sport: m[1], status: 'upcoming', limit: 100 });
    return urlset((matches.ok ? matches.data : []).map((x) => ({ path: `/match/${x.id}`, changefreq: 'hourly', priority: x.featured ? 0.7 : 0.6 })));
  }
  return null;
}
