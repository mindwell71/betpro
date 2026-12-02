import Link from 'next/link';
import { Gift } from 'lucide-react';
import { formatOdds, formatUsd } from '@betpro/shared';
import { apiCall, getToken } from '@/lib/auth';
import type { FreeBet } from '@/components/bet-slip/context';

export const metadata = { title: 'Bonuses & Promotions – Deposit Bonus, Free Bets', description: 'BetProStar promotions: 100% deposit bonus, free bets, weekly cashback and more. See the terms and claim yours.', alternates: { canonical: '/promotions' }, openGraph: { url: '/promotions', title: 'Bonuses & Promotions – Deposit Bonus, Free Bets', description: 'BetProStar promotions: 100% deposit bonus, free bets, weekly cashback and more. See the terms and claim yours.' } };

interface PublicPromotion { id: number; type: string; typeLabel: string; name: string; description: string | null; summary: string; endsAt: string | null }

export default async function PromotionsPage() {
  const token = await getToken();
  const [promos, freeBets] = await Promise.all([
    apiCall<{ data: PublicPromotion[] }>('/promotions'),
    token ? apiCall<{ data: FreeBet[] }>('/free-bets', { token }) : null,
  ]);
  const list = promos.ok ? promos.data.data : [];
  const mine = freeBets?.ok ? freeBets.data.data : [];
  const date = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Harare' }).format(new Date(iso));
  return (
    <div className="space-y-3 px-4 pt-4 lg:px-0 lg:pt-0">
      <h1 className="text-xl font-bold">Promotions</h1>
      {mine.length > 0 && (
        <section className="rounded-2xl bg-go-600 p-4 text-white" aria-labelledby="fb-title">
          <h2 id="fb-title" className="flex items-center gap-2 font-bold"><Gift className="size-5" aria-hidden /> Your free bets</h2>
          <ul className="mt-2 space-y-1.5">
            {mine.map((f) => (
              <li key={f.id} className="rounded-xl bg-white/15 px-3 py-2 text-sm">
                <span className="font-bold">{formatUsd(f.amountCents)}</span>
                {f.minOdds > 1 && <> · total odds {formatOdds(f.minOdds)} or more</>} · use by {date(f.expiresAt)}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-white/80">Add selections, then choose the free bet in your bet slip. If it wins you get the winnings; the free bet stake is not paid back.</p>
        </section>
      )}
      {!promos.ok ? (
        <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700">{promos.message}</p>
      ) : list.length === 0 ? (
        <p className="rounded-2xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">No promotions are running right now. Check back soon.</p>
      ) : (
        <ul className="space-y-2.5">
          {list.map((p) => (
            <li key={p.id} className="rounded-2xl bg-white p-4 ring-1 ring-line">
              <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-brand-600">{p.typeLabel}</span>
              <h2 className="mt-1.5 text-lg font-bold">{p.name}</h2>
              {p.description && <p className="text-sm">{p.description}</p>}
              <p className="mt-1 text-sm text-muted">{p.summary}</p>
              {p.endsAt && <p className="mt-1 text-xs text-muted">Ends {date(p.endsAt)}</p>}
            </li>
          ))}
        </ul>
      )}
      {!token && (
        <Link href="/register" className="block rounded-xl bg-go-600 py-3 text-center font-bold text-white">Join BetProStar</Link>
      )}
    </div>
  );
}
