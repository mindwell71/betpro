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
  // The page path, so the panel can show staff only the sections they were given.
  const headers = new Headers(req.headers);
  headers.set('x-admin-path', req.nextUrl.pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ['/((?!_next/|icon.svg|robots.txt|favicon.ico).*)'] };
