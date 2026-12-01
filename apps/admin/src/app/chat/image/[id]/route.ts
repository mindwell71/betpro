import { API_URL, forwardHeaders } from '@/lib/api';
import { getToken } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-f0-9]{32}$/.test(id)) return new Response('Not found', { status: 404 });
  const token = await getToken();
  if (!token) return new Response('Not signed in', { status: 401 });
  const res = await fetch(`${API_URL}/api/admin/chat/images/${id}`, { headers: { ...(await forwardHeaders()), authorization: `Bearer ${token}` }, cache: 'no-store' }).catch(() => null);
  if (!res || !res.ok) return new Response('Not found', { status: 404 });
  return new Response(res.body, { headers: { 'content-type': 'image/webp', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" } });
}
