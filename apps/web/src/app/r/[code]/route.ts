import { NextResponse, type NextRequest } from 'next/server';
import { apiCall } from '@/lib/auth';

/** The address the visitor used (the proxy passes the host and scheme), or the site address from the settings. */
function publicOrigin(req: NextRequest): string {
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host'))?.split(',')[0]?.trim();
  if (host && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) {
    const fwd = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const proto = fwd === 'http' || fwd === 'https' ? fwd : process.env.PUBLIC_SITE_URL?.startsWith('http://') ? 'http' : 'https';
    return `${proto}://${host}`;
  }
  return process.env.PUBLIC_SITE_URL ?? req.url;
}

/** Agent referral link: records the click, remembers the agent for 30 days, then opens sign-up. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;

  // Arriving on the neutral link domain: forward to the main site, which records the click
  // and remembers the agent (cookies set here would not be readable on the main site).
  const site = process.env.PUBLIC_SITE_URL;
  const linkBase = process.env.REFERRAL_LINK_BASE;
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  if (site && linkBase && host && new URL(linkBase).host === host && new URL(site).host !== host) {
    const target = /^[A-Za-z0-9]{3,20}$/.test(code) ? `/r/${code}` : '/';
    return NextResponse.redirect(new URL(target, site), 302);
  }

  const valid = /^[A-Za-z0-9]{3,20}$/.test(code) && (await apiCall('/referrals/click', { method: 'POST', body: { code } })).ok;
  // Send the visitor on within the domain they came in on (where the cookie below is set). Behind the
  // proxy req.url names the server's internal address (e.g. localhost:3000), which visitors cannot open.
  const res = NextResponse.redirect(new URL(valid ? '/register' : '/', publicOrigin(req)), 303);
  if (valid) {
    res.cookies.set('bp_ref', code.toUpperCase(), {
      httpOnly: true,
      secure: process.env.WEB_COOKIE_SECURE !== 'false',
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 86_400,
    });
  }
  return res;
}
