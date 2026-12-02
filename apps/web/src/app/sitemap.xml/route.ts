import { sitemapIndex, xmlResponse } from '@/lib/sitemaps';

export const dynamic = 'force-dynamic';

/** /sitemap.xml — the sitemap index listing all BetProStar sitemaps. */
export async function GET() {
  return xmlResponse(await sitemapIndex());
}
