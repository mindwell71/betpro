import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ChevronLeft, Ticket } from 'lucide-react';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { TicketCard, type TicketView } from '@/components/ticket-card';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'Customer tickets', robots: PRIVATE_PAGE };

interface CustomerDetail { id: number; name: string | null; maskedPhone: string; countryCode: string; verified: boolean; status: string; joinedAt: string; ticketsAvailable: boolean }

export default async function CustomerTickets({ params }: { params: Promise<{ id: string }> }) {
  const player = await getPlayer();
  if (!player) redirect('/login?next=/agent');
  if (!player.isAgent) redirect('/account');
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const token = (await getToken())!;
  const [r, tix] = await Promise.all([
    apiCall<CustomerDetail>(`/agent/customers/${id}`, { token }),
    apiCall<{ data: TicketView[]; total: number }>(`/agent/customers/${id}/tickets?pageSize=50`, { token }),
  ]);
  if (!r.ok) notFound();
  const tickets = tix.ok ? tix.data.data : [];
  const c = r.data;
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  return (
    <div className="space-y-4 px-4 pt-4 lg:px-0 lg:pt-0">
      <Link href="/agent" className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ChevronLeft className="size-4" /> Agent dashboard</Link>
      <section className="rounded-3xl border border-line bg-white p-4">
        <h1 className="text-xl font-bold">{c.name ?? 'Unnamed player'}</h1>
        <p className="mt-1 text-sm text-muted">
          {c.maskedPhone} · {names.of(c.countryCode) ?? c.countryCode} · joined {new Date(c.joinedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
        </p>
        <p className="mt-2 text-sm">{c.verified ? <span className="font-semibold text-green-700">Account active</span> : <span className="font-semibold text-amber-700">Sign-up not finished</span>}</p>
      </section>
      <section className="space-y-3">
        <h2 className="font-bold">Tickets {tix.ok && <span className="text-sm font-normal text-muted">({tix.data.total})</span>}</h2>
        {tickets.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-3xl border border-line bg-white px-6 py-10 text-center">
            <span className="grid size-12 place-items-center rounded-full bg-brand-50 text-brand-600"><Ticket className="size-6" aria-hidden /></span>
            <p className="font-semibold">No tickets yet</p>
            <p className="max-w-sm text-sm text-muted">Every ticket this customer plays will appear here with its stake, odds and result.</p>
          </div>
        ) : (
          tickets.map((t) => <TicketCard key={t.id} t={t} />)
        )}
      </section>
    </div>
  );
}
