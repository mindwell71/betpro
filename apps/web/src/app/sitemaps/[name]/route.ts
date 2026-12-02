import { sitemapByName, xmlResponse } from '@/lib/sitemaps';

export const dynamic = 'force-dynamic';

/** /sitemaps/<name>.xml — one of the sitemaps listed in /sitemap.xml. */
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const m = /^([a-z0-9-]{1,60})\.xml$/.exec(name);
  const body = m ? await sitemapByName(m[1]!) : null;
  if (!body) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
  return xmlResponse(body);
}
