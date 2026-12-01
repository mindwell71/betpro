import { CHAT_IMAGE_MAX_BYTES, CHAT_IMAGE_TYPES } from '@betpro/shared';
import { API_URL, forwardHeaders } from '@/lib/api';
import { getToken } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** Staff picture upload to a support chat: POST /chat/upload?c=<conversationId>. */
export async function POST(req: Request) {
  const token = await getToken();
  if (!token) return Response.json({ message: 'Sign in again.' }, { status: 401 });
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return Response.json({ message: 'Not allowed' }, { status: 403 });
  const c = new URL(req.url).searchParams.get('c') ?? '';
  if (!/^\d{1,9}$/.test(c)) return Response.json({ message: 'Unknown chat' }, { status: 400 });
  const type = (req.headers.get('content-type') ?? '').split(';')[0]!.trim();
  if (!(CHAT_IMAGE_TYPES as readonly string[]).includes(type)) return Response.json({ message: 'Send a JPG, PNG or WebP picture' }, { status: 415 });
  const body = await req.arrayBuffer();
  if (body.byteLength === 0 || body.byteLength > CHAT_IMAGE_MAX_BYTES) return Response.json({ message: 'That picture is too large (5 MB maximum)' }, { status: 413 });
  const res = await fetch(`${API_URL}/api/admin/chat/support/${c}/images`, {
    method: 'POST',
    headers: { ...(await forwardHeaders()), authorization: `Bearer ${token}`, 'content-type': type },
    body,
    cache: 'no-store',
  }).catch(() => null);
  if (!res) return Response.json({ message: 'The server is not reachable right now.' }, { status: 503 });
  return new Response(await res.text(), { status: res.status, headers: { 'content-type': 'application/json' } });
}
