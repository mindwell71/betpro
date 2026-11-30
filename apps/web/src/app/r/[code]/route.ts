import { NextResponse, type NextRequest } from 'next/server';
import { apiCall } from '@/lib/auth';

/** Agent referral link: records the click, remembers the agent for 30 days, then opens sign-up. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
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
