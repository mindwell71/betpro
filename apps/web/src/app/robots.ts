import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

// Built when requested: the site address (PUBLIC_SITE_URL) is only known when the server runs.
export const dynamic = 'force-dynamic';

/** robots.txt: public pages are open to search engines; player areas, the back office and the API are not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin', '/api/', '/account', '/wallet', '/deposit', '/my-bets', '/bonuses', '/notifications', '/chat', '/agent', '/verify', '/reset-password', '/forgot-password', '/push', '/r/'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
