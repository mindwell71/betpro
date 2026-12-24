import { JOB_FILE_MAX_BYTES } from '@betpro/shared';
import { API_URL, forwarded, getToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

/** Uploads one job application document (raw bytes): POST /careers/upload?kind=cv|id|passport|photo. */
export async function POST(req: Request) {
  const token = await getToken();
  if (!token) return Response.json({ message: 'Log in to apply.' }, { status: 401 });
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return Response.json({ message: 'Not allowed' }, { status: 403 });
  const kind = new URL(req.url).searchParams.get('kind') ?? '';
  if (!/^(cv|id|passport|photo)$/.test(kind)) return Response.json({ message: 'Unknown document' }, { status: 400 });
  const type = (req.headers.get('content-type') ?? '').split(';')[0]!.trim();
  if (!TYPES.includes(type)) return Response.json({ message: 'Send a PDF, or a JPG, PNG or WebP picture' }, { status: 415 });
  const body = await req.arrayBuffer();
  if (body.byteLength === 0 || body.byteLength > JOB_FILE_MAX_BYTES) return Response.json({ message: 'That file is too large (5 MB maximum)' }, { status: 413 });
  const res = await fetch(`${API_URL}/api/v1/jobs/files?kind=${kind}`, {
    method: 'POST',
    headers: { ...(await forwarded()), authorization: `Bearer ${token}`, 'content-type': type },
    body,
    cache: 'no-store',
  }).catch(() => null);
  if (!res) return Response.json({ message: 'The server is not reachable right now.' }, { status: 503 });
  return new Response(await res.text(), { status: res.status, headers: { 'content-type': 'application/json' } });
}
