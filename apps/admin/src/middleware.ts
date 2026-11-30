import { NextResponse, type NextRequest } from 'next/server';

/** Cheap first gate: no session cookie → login page. The API still verifies every request. */
export function middleware(req: NextRequest) {
  const hasSession = Boolean(req.cookies.get('bp_admin')?.value);
  const isLogin = req.nextUrl.pathname === '/login';
  if (!hasSession && !isLogin) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/((?!_next/|icon.svg|robots.txt|favicon.ico).*)'] };
