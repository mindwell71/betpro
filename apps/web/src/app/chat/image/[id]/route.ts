import { API_URL, forwarded, getToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/** A chat picture, shown only to members of that chat (checked by the API). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-f0-9]{32}$/.test(id)) return new Response('Not found', { status: 404 });
  const token = await getToken();
  if (!token) return new Response('Not signed in', { status: 401 });
  const res = await fetch(`${API_URL}/api/v1/chat/images/${id}`, { headers: { ...(await forwarded()), authorization: `Bearer ${token}` }, cache: 'no-store' }).catch(() => null);
  if (!res || !res.ok) return new Response('Not found', { status: res?.status === 401 ? 401 : 404 });
  return new Response(res.body, {
    headers: { 'content-type': 'image/webp', 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" },
  });
}
