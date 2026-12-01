import { API_URL, forwarded, getToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/** Live chat events for the signed-in player, passed through from the API (the token stays on the server). */
export async function GET(req: Request) {
  const token = await getToken();
  if (!token) return new Response('Not signed in', { status: 401 });
  const upstream = await fetch(`${API_URL}/api/v1/chat/stream`, {
    headers: { ...(await forwarded()), authorization: `Bearer ${token}`, accept: 'text/event-stream' },
    signal: req.signal,
    cache: 'no-store',
  }).catch(() => null);
  if (!upstream || !upstream.ok || !upstream.body) return new Response('Chat is not available right now', { status: upstream?.status === 401 ? 401 : 503 });
  return new Response(upstream.body, {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
  });
}
