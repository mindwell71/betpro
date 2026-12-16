import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Gift, Plane, Ticket } from 'lucide-react';
import { expiryText, formatUsd } from '@betpro/shared';
import { apiCall, getPlayer, getToken } from '@/lib/auth';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'My bonuses', robots: PRIVATE_PAGE };

interface Overview {
  balanceCents: number;
  bonuses: { id: number; amountCents: number; remainingCents: number; source: string; expiresAt: string }[];
  rules: { enabled: boolean; minSelections: number; maxSelections?: number; minSelectionOdds: number; minTotalOdds: number; maxWinCents: number; expiryHours: number };
  wagering: { id: number; source: string; bonusCents: number; winningsCents: number; requiredCents: number; wageredCents: number; expiresAt: string }[];
  freeSpins: { id: number; game: string; spins: number; spinsLeft: number; spinValueCents: number; maxWinCents: number; status: 'available' | 'used' | 'expired' | 'cancelled'; source: string; expiresAt: string }[];
  casinoConnected: boolean;
}

const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' }).format(new Date(iso));
const SPIN_STATUS = { available: 'Waiting', used: 'Used', expired: 'Expired', cancelled: 'Cancelled' } as const;

export default async function BonusesPage() {
  if (!(await getPlayer())) redirect('/login?next=/bonuses');
  const r = await apiCall<Overview>('/bonuses', { token: await getToken() });
  if (!r.ok) return <p role="alert" className="m-4 rounded-2xl bg-red-50 p-4 text-sm text-red-700">{r.message}</p>;
  const o = r.data;
  const available = o.freeSpins.filter((f) => f.status === 'available');
  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pt-4 lg:px-0">
      <h1 className="text-2xl font-black">My bonuses</h1>

      <section aria-label="Bonus account" className="rounded-3xl bg-gradient-to-br from-violet-600 to-indigo-800 p-5 text-white shadow">
        <p className="flex items-center gap-2 text-sm font-semibold text-white/80"><Gift className="size-4" aria-hidden /> Bonus account</p>
        <p className="mt-1 text-4xl font-black tabular-nums">{formatUsd(o.balanceCents)}</p>
        <p className="mt-1 text-sm text-white/80">Use it on bonus tickets. Winnings go to your main balance.</p>
        {o.balanceCents > 0 && o.rules.enabled && (
          <Link href="/" className="mt-4 inline-block rounded-full bg-white px-5 py-2 text-sm font-bold text-violet-800">Place a bonus ticket</Link>
        )}
      </section>

      {o.wagering.map((w) => {
        const pct = Math.min(100, Math.round((w.wageredCents / w.requiredCents) * 100));
        return (
          <section key={w.id} aria-label="Bonus wagering" className="rounded-2xl bg-white p-4 ring-1 ring-line">
            <p className="font-bold">{w.source}</p>
            <p className="mt-1 text-sm text-muted">
              Bet {formatUsd(w.requiredCents - w.wageredCents)} more to unlock {formatUsd(w.bonusCents + w.winningsCents)}
              {w.winningsCents > 0 ? ` (bonus ${formatUsd(w.bonusCents)} + locked winnings ${formatUsd(w.winningsCents)})` : ''}. Expires {when(w.expiresAt)}.
            </p>
            <div className="mt-3 h-3 overflow-hidden rounded-full bg-violet-100" role="progressbar" aria-label="Wagering progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-violet-600" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1 text-xs text-muted">Wagered {formatUsd(w.wageredCents)} of {formatUsd(w.requiredCents)}. Requesting a withdrawal before this is complete cancels the bonus and its winnings.</p>
          </section>
        );
      })}

      {o.bonuses.length > 0 && (
        <section aria-label="Bonuses">
          <h2 className="mb-2 text-sm font-bold text-muted">Your bonuses</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-white ring-1 ring-line">
            {o.bonuses.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{b.source}</p>
                  <p className="text-xs text-muted">Expires {when(b.expiresAt)}</p>
                </div>
                <p className="shrink-0 text-right font-bold tabular-nums">
                  {formatUsd(b.remainingCents)}
                  {b.remainingCents !== b.amountCents && <span className="block text-xs font-normal text-muted">of {formatUsd(b.amountCents)}</span>}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Bonus ticket rules" className="rounded-2xl bg-white p-4 ring-1 ring-line">
        <h2 className="flex items-center gap-2 font-bold"><Ticket className="size-4 text-violet-700" aria-hidden /> Bonus ticket rules</h2>
        {o.rules.enabled ? (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
            <li>At least {o.rules.minSelections}{o.rules.maxSelections ? ` and at most ${o.rules.maxSelections}` : ''} selections, each at odds of {o.rules.minSelectionOdds.toFixed(2)} or more.</li>
            <li>Total odds of at least {o.rules.minTotalOdds.toFixed(2)}.</li>
            <li>The bonus stake is not paid back; the winnings go to your main balance{o.rules.maxWinCents > 0 ? ` (up to ${formatUsd(o.rules.maxWinCents)} per ticket)` : ''}.</li>
            <li>Bonus money expires {expiryText(o.rules.expiryHours)} after you receive it if you don&apos;t use it. No cash out on bonus tickets.</li>
            <li>To use it: add selections, then tick <b>Pay with bonus balance</b> on the bet slip.</li>
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">Bonus tickets are paused right now.</p>
        )}
      </section>

      <section aria-label="Free spins">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-bold text-muted"><Plane className="size-4" aria-hidden /> Aviator free spins</h2>
        {o.freeSpins.length === 0 ? (
          <p className="rounded-2xl bg-white p-4 text-sm text-muted ring-1 ring-line">You have no free spins right now.</p>
        ) : (
          <>
            {available.length > 0 && !o.casinoConnected && (
              <p className="mb-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">Aviator is coming soon. Your free spins are saved and can be played as soon as it launches (before they expire).</p>
            )}
            <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-white ring-1 ring-line">
              {o.freeSpins.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-semibold">{f.spinsLeft} of {f.spins} free spins · {formatUsd(f.spinValueCents)} each</p>
                    <p className="truncate text-xs text-muted">{f.source} · {f.status === 'available' ? `expires ${when(f.expiresAt)}` : SPIN_STATUS[f.status]}</p>
                    {f.maxWinCents > 0 && <p className="text-xs text-muted">Max win {formatUsd(f.maxWinCents)}, paid to your bonus account</p>}
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${f.status === 'available' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'}`}>{SPIN_STATUS[f.status]}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
