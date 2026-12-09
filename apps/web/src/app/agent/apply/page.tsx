import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Handshake } from 'lucide-react';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { ApplyForm } from './apply-form';

export const metadata = { title: 'Become an agent', robots: { index: false } };

interface Application { id: number; displayName: string; message: string | null; status: 'pending' | 'approved' | 'rejected'; rejectReason: string | null; createdAt: string }

export default async function ApplyPage() {
  const player = await getPlayer();
  if (!player) redirect('/login?next=/agent/apply');
  if (player.isAgent) redirect('/agent');
  const token = (await getToken())!;
  const r = await apiCall<{ application: Application | null; isAgent: boolean }>('/agent/application', { token });
  if (r.ok && r.data.isAgent) redirect('/agent');
  const app = r.ok ? r.data.application : null;
  return (
    <div className="space-y-4 px-4 pt-4 lg:px-0 lg:pt-0">
      <section className="rounded-3xl bg-navy-900 p-5 text-white">
        <Handshake className="size-8 text-green-400" aria-hidden />
        <h1 className="mt-2 text-xl font-bold">Become a BetProStar agent</h1>
        <p className="mt-1 text-sm text-white/80">Invite players with your own link and earn commission on their first deposit and on every ticket they play.</p>
        <ul className="mt-3 space-y-1 text-sm text-white/80">
          <li>1. Send your request below: it is approved at once.</li>
          <li>2. You get your agent dashboard and your own referral link.</li>
          <li>3. Your commission goes into your locked 🔒 agent account straight after each customer&apos;s first deposit and every ticket they place.</li>
          <li>4. Every Wednesday at 12:00 it is released into your wallet automatically.</li>
        </ul>
      </section>
      {app?.status === 'pending' ? (
        <p role="status" className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
          Your request (as <b>{app.displayName}</b>) is waiting for an answer. We will notify you when it is approved.
        </p>
      ) : (
        <section className="rounded-2xl bg-white p-4 ring-1 ring-line">
          {app?.status === 'rejected' && (
            <p className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">
              Your last request was not approved{app.rejectReason ? `: ${app.rejectReason}` : '.'} You can send a new one.
            </p>
          )}
          <h2 className="font-bold">Your request</h2>
          <ApplyForm defaultName={player.fullName ?? ''} />
        </section>
      )}
      <p className="text-center text-sm">
        <Link href="/account" className="font-semibold text-brand-600 underline">Back to my account</Link>
      </p>
    </div>
  );
}
