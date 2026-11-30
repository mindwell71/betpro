import { NextResponse, type NextRequest } from 'next/server';
import { apiCall } from '@/lib/auth';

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
  const res = NextResponse.redirect(new URL(valid ? '/register' : '/', req.url), 303);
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
