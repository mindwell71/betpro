import type { MetadataRoute } from 'next';
import { getMatches, getSports } from '@/lib/api';
import { SITE_URL } from '@/lib/site';

// Rebuilt at most every 30 minutes (matches change during the day).
export const revalidate = 1800;
export const dynamic = 'force-dynamic';

/** sitemap.xml: the public pages, every sport and the upcoming matches, so search engines find them. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const page = (path: string, changeFrequency: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly', priority: number) => ({ url: `${SITE_URL}${path}`, lastModified: now, changeFrequency, priority });
  const out: MetadataRoute.Sitemap = [
    page('/', 'hourly', 1),
    page('/live', 'always', 0.9),
    page('/sports', 'daily', 0.8),
    page('/promotions', 'daily', 0.7),
    page('/casino', 'weekly', 0.5),
    page('/register', 'monthly', 0.6),
    page('/rules', 'monthly', 0.4),
    page('/responsible-gambling', 'monthly', 0.3),
    page('/terms', 'monthly', 0.2),
    page('/privacy', 'monthly', 0.2),
  ];
  const [sports, matches] = await Promise.all([getSports(), getMatches({ status: 'upcoming', limit: 100 })]);
  if (sports.ok) for (const s of sports.data) out.push(page(`/sports/${s.slug}`, 'hourly', 0.8));
  if (matches.ok) for (const m of matches.data) out.push({ url: `${SITE_URL}/match/${m.id}`, lastModified: now, changeFrequency: 'hourly', priority: m.featured ? 0.7 : 0.6 });
  return out;
}
