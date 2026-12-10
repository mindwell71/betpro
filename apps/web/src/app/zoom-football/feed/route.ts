import { apiCall, getToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Zoom Football data for the live page, which polls it every few seconds:
 *   ?view=overview            live, next and latest rounds
 *   ?view=league&slug=…       a league's table and rounds
 *   ?view=match&id=…          one match with every market
 *   ?view=bets&page=…         the signed-in player's bets
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const view = q.get('view') ?? 'overview';
  let path: string;
  let token: string | undefined;
  if (view === 'overview') path = '/zoom';
  else if (view === 'league' && /^[a-z0-9-]{2,40}$/.test(q.get('slug') ?? '')) path = `/zoom/leagues/${q.get('slug')}`;
  else if (view === 'match' && /^\d{1,9}$/.test(q.get('id') ?? '')) path = `/zoom/matches/${q.get('id')}`;
  else if (view === 'bets') {
    token = await getToken();
    if (!token) return Response.json({ message: 'Log in to see your bets', reason: 'not_signed_in' }, { status: 401 });
    const page = /^\d{1,4}$/.test(q.get('page') ?? '') ? q.get('page') : '1';
    path = `/zoom/bets?page=${page}&pageSize=20`;
  } else return Response.json({ message: 'Unknown view' }, { status: 400 });
  const r = await apiCall<unknown>(path, { token });
  if (!r.ok) return Response.json({ message: r.message }, { status: r.status || 503 });
  return Response.json(r.data, { headers: { 'cache-control': 'no-store' } });
}
