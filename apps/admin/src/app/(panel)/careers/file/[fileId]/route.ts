import { API_URL, forwardHeaders } from '@/lib/api';
import { getToken } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** Opens a job application document (owner only: the API checks). */
export async function GET(_req: Request, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  if (!/^[a-f0-9]{32}$/.test(fileId)) return new Response('Not found', { status: 404 });
  const token = await getToken();
  if (!token) return new Response('Sign in first', { status: 401 });
  const res = await fetch(`${API_URL}/api/admin/jobs/files/${fileId}`, { headers: { ...(await forwardHeaders()), authorization: `Bearer ${token}` }, cache: 'no-store' }).catch(() => null);
  if (!res) return new Response('The server is not reachable right now.', { status: 503 });
  if (!res.ok) return new Response(res.status === 403 ? 'Only the owner can open this document.' : 'Not found', { status: res.status });
  const out = new Headers();
  for (const h of ['content-type', 'content-disposition', 'content-security-policy', 'x-content-type-options']) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  out.set('cache-control', 'private, no-store');
  return new Response(res.body, { status: 200, headers: out });
}
