import Link from 'next/link';
import { Gift } from 'lucide-react';
import { formatOdds, formatUsd } from '@betpro/shared';
import { apiCall, getToken } from '@/lib/auth';
import type { FreeBet } from '@/components/bet-slip/context';
import { ClaimButton } from './claim-button';
import { PromoCodeForm } from './promo-code-form';

export const metadata = { title: 'Bonuses & Promotions – Deposit Bonus, Free Bets', description: 'BetProStar promotions: 100% deposit bonus, free bets, weekly cashback and more. See the terms and claim yours.', alternates: { canonical: '/promotions' }, openGraph: { url: '/promotions', title: 'Bonuses & Promotions – Deposit Bonus, Free Bets', description: 'BetProStar promotions: 100% deposit bonus, free bets, weekly cashback and more. See the terms and claim yours.' } };

interface Offer {
  id: number; name: string; description: string | null; summary: string; terms?: string | null; reward: 'cash' | 'free_bet'; amountCents: number;
  target: 'none' | 'stakes' | 'deposits' | 'tickets'; targetValue: number; targetText: string; progress: number;
  reached: boolean; claimed: boolean; canClaim: boolean; endsAt: string | null; useBy: string;
}
interface PromotionLevels { rows: { deposit: string; reward: string }[]; notes: string[] }
interface PublicPromotion { id: number; type: string; typeLabel: string; name: string; description: string | null; summary: string; levels?: PromotionLevels | null; terms?: string | null; endsAt: string | null }

export default async function PromotionsPage() {
  const token = await getToken();
  const [promos, freeBets, offerRes] = await Promise.all([
    apiCall<{ data: PublicPromotion[] }>('/promotions'),
    token ? apiCall<{ data: FreeBet[] }>('/free-bets', { token }) : null,
    token ? apiCall<{ data: Offer[] }>('/offers', { token }) : null,
  ]);
  const offers = offerRes?.ok ? offerRes.data.data : [];
  // Signed-in players see offers below with their progress and a Claim button.
  const list = promos.ok ? promos.data.data.filter((p) => !(offerRes?.ok && p.type === 'offer')) : [];
  const mine = freeBets?.ok ? freeBets.data.data : [];
  const date = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Harare' }).format(new Date(iso));
  const dateTime = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' }).format(new Date(iso));
  const progressText = (o: Offer) => (o.target === 'tickets' ? `${Math.min(o.progress, o.targetValue)} of ${o.targetValue} tickets` : `${formatUsd(Math.min(o.progress, o.targetValue))} of ${formatUsd(o.targetValue)}`);
  return (
    <div className="space-y-3 px-4 pt-4 lg:px-0 lg:pt-0">
      <h1 className="text-xl font-bold">Promotions</h1>
      {token ? (
        <PromoCodeForm />
      ) : (
        <p className="rounded-2xl bg-white p-4 text-sm ring-1 ring-line">
          Have a promo code? <Link href="/login?next=/promotions" className="font-semibold text-brand-600 hover:underline">Log in</Link> to use it.
        </p>
      )}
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
      {offers.length > 0 && (
        <section aria-labelledby="offers-title" className="space-y-2.5">
          <h2 id="offers-title" className="font-bold">Promotions to claim</h2>
          <ul className="space-y-2.5">
            {offers.map((o) => (
              <li key={o.id} className="rounded-2xl bg-white p-4 ring-1 ring-line">
                <span className="rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-go-700">{o.reward === 'cash' ? `${formatUsd(o.amountCents)} bonus` : `${formatUsd(o.amountCents)} free bet`}</span>
                <h3 className="mt-1.5 text-lg font-bold">{o.name}</h3>
                {o.description && <p className="text-sm">{o.description}</p>}
                <p className="mt-1 text-sm text-muted">{o.summary}</p>
                <Terms text={o.terms} />
                {o.target !== 'none' && !o.claimed && (
                  <div className="mt-2">
                    <div className="flex justify-between text-xs font-semibold"><span>Your progress</span><span className="tabular-nums">{progressText(o)}</span></div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-brand-50" role="progressbar" aria-label={`Progress for ${o.name}`} aria-valuemin={0} aria-valuemax={o.targetValue} aria-valuenow={Math.min(o.progress, o.targetValue)}>
                      <div className="h-full rounded-full bg-go-600" style={{ width: `${Math.min(100, (o.progress / Math.max(1, o.targetValue)) * 100)}%` }} />
                    </div>
                  </div>
                )}
                <p className="mt-2 text-xs text-muted">
                  {o.endsAt && <>Claim by {dateTime(o.endsAt)} · </>}Use by {dateTime(o.useBy)} — anything unused is taken back then.
                </p>
                {o.claimed ? (
                  <p role="status" className="mt-3 rounded-xl bg-green-50 px-3 py-2 text-center text-sm font-semibold text-green-800">
                    Claimed — {o.reward === 'cash' ? 'the bonus is in your bonus account' : 'your free bet is ready in the bet slip'}
                  </p>
                ) : (
                  <ClaimButton offerId={o.id} canClaim={o.canClaim} label={o.reached ? 'Claim' : 'Reach the target to claim'} />
                )}
              </li>
            ))}
          </ul>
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
              {p.levels ? <Levels levels={p.levels} /> : <p className="mt-1 text-sm text-muted">{p.summary}</p>}
              <Terms text={p.terms} />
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

/** A deposit promotion by level: what you deposit → what you get, then the short rules. */
function Levels({ levels }: { levels: PromotionLevels }) {
  return (
    <div className="mt-2">
      <table className="w-full overflow-hidden rounded-xl text-sm ring-1 ring-line" aria-label="What you get for your deposit">
        <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="px-3 py-2 font-semibold">You deposit</th>
            <th className="px-3 py-2 font-semibold">You get</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {levels.rows.map((r) => (
            <tr key={r.deposit}>
              <td className="whitespace-nowrap px-3 py-2 font-bold text-ink tabular-nums">{r.deposit}</td>
              <td className="px-3 py-2 font-bold text-ink">{r.reward}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="mt-2.5 space-y-1 text-sm font-semibold text-ink">
        {levels.notes.map((n) => (
          <li key={n} className="flex gap-2">
            <span aria-hidden className="text-go-600">✓</span>
            {n}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The promotion's terms, as plain text (folded away until opened). */
function Terms({ text }: { text?: string | null }) {
  if (!text) return null;
  return (
    <details className="mt-2 text-xs text-muted">
      <summary className="cursor-pointer font-semibold text-ink">Terms</summary>
      <p className="mt-1 whitespace-pre-line">{text}</p>
    </details>
  );
}
