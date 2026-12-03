'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { CheckCircle2, Gift, ReceiptText, Trash2, X } from 'lucide-react';
import { accumulatorOdds, formatOdds, formatUsd, payoutCents, potentialPayout, splitFreeBetWinnings, toOddsMilli } from '@betpro/shared';
import { placeBetAction } from '@/app/bets/actions';
import { useBetSlip } from './context';

const newRequestId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

function SlipBody({ onClose }: { onClose?: () => void }) {
  const { selections, combos, remove, removeCombo, updateCombos, count, clear, signedIn, balanceCents, bonusBalanceCents, limits, freeBets, updateOdds } = useBetSlip();
  const [freeBetId, setFreeBetId] = useState<number | null>(null);
  const freeBet = freeBets.find((f) => f.id === freeBetId) ?? null;
  // Bonus ticket: the stake comes from the bonus account (rules set by staff).
  const bonusRules = limits.bonus;
  const canUseBonus = signedIn && bonusBalanceCents > 0 && Boolean(bonusRules?.enabled);
  const [useBonusChoice, setUseBonus] = useState(false);
  const useBonus = canUseBonus && useBonusChoice && !freeBet;
  const router = useRouter();
  const [stake, setStake] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ ticketId: number; stakeCents: number; potentialPayoutCents: number } | null>(null);
  const [pending, start] = useTransition();
  // One id per attempt: a double tap or retry of the same attempt can never place two tickets.
  const [requestId, setRequestId] = useState(newRequestId);

  // A COMBINED selection counts once, at its combined price.
  const unitOdds = [...selections.map((s) => s.odds), ...combos.map((c) => c.odds)];
  const totalOdds = accumulatorOdds(unitOdds);
  // A free bet's stake is the free bet itself, used in full.
  const stakeCents = freeBet ? freeBet.amountCents : Math.round(Number(stake) * 100);
  const validStake = Number.isFinite(stakeCents) && stakeCents > 0;
  // Winning tickets pay the full stake × odds: BetProStar takes nothing from winnings.
  const legsMilli = unitOdds.map((o) => toOddsMilli(o));
  // A free bet (or bonus ticket) pays all of its winnings, but not the stake.
  const returns = !validStake || !count
    ? 0
    : freeBet || useBonus
      ? Math.min(
          splitFreeBetWinnings(stakeCents, payoutCents(stakeCents, legsMilli)).payoutCents,
          useBonus && bonusRules && bonusRules.maxWinCents > 0 ? bonusRules.maxWinCents : Infinity,
        )
      : potentialPayout(stakeCents, legsMilli).payoutCents;

  let problem: string | null = null;
  if (limits.bettingEnabled === false) problem = 'Betting is paused for a short while. Please try again later.';
  else if (validStake && stakeCents < limits.minStakeCents) problem = `Minimum stake is ${formatUsd(limits.minStakeCents)}`;
  else if (stakeCents > limits.maxStakeCents) problem = `Maximum stake is ${formatUsd(limits.maxStakeCents)}`;
  else if (returns > limits.maxPayoutCents) problem = `Maximum win per ticket is ${formatUsd(limits.maxPayoutCents)}`;
  else if (freeBet && totalOdds < freeBet.minOdds) problem = `This free bet needs total odds of at least ${formatOdds(freeBet.minOdds)}`;
  else if (useBonus && bonusRules && count < bonusRules.minSelections) problem = `A bonus ticket needs at least ${bonusRules.minSelections} selections`;
  else if (useBonus && bonusRules && unitOdds.some((o) => o < bonusRules.minSelectionOdds)) problem = `Every selection on a bonus ticket needs odds of at least ${formatOdds(bonusRules.minSelectionOdds)}`;
  else if (useBonus && bonusRules && totalOdds < bonusRules.minTotalOdds) problem = `A bonus ticket needs total odds of at least ${formatOdds(bonusRules.minTotalOdds)}`;
  else if (useBonus && validStake && stakeCents > bonusBalanceCents) problem = 'Your bonus balance is too low for this stake';
  else if (!freeBet && !useBonus && balanceCents !== null && validStake && stakeCents > balanceCents) problem = 'Your balance is too low for this stake';

  const placeBet = () => {
    setError(null);
    start(async () => {
      const sentCombos = combos;
      let r: Awaited<ReturnType<typeof placeBetAction>>;
      try {
        r = await placeBetAction({
          selections: selections.map((s) => ({ selectionId: s.selectionId, odds: s.odds })),
          combos: sentCombos.map((c) => ({ selectionIds: c.legs.map((l) => l.selectionId), odds: c.odds })),
          stake: stakeCents / 100,
          clientRequestId: requestId,
          freeBetId: freeBet?.id,
          useBonus,
        });
      } catch {
        // Usually the page was opened before the site was updated: it can't reach the new server
        // code. Reload to the new version; the bet slip is kept (saved in this browser).
        setError('BetProStar was just updated. Reloading the page, then tap Place bet again.');
        setTimeout(() => window.location.reload(), 1500);
        return;
      }
      if (r.ok) {
        setPlaced({ ticketId: r.ticketId, stakeCents: r.stakeCents, potentialPayoutCents: r.potentialPayoutCents });
        clear();
        setStake('');
        setFreeBetId(null);
        setUseBonus(false);
        setRequestId(newRequestId());
        router.refresh(); // updates the balance in the header
        return;
      }
      if (r.needsLogin) {
        router.push('/login');
        return;
      }
      if (r.reason === 'odds_changed' && r.changes) updateOdds(r.changes);
      if (r.reason === 'odds_changed' && r.comboChanges) updateCombos(r.comboChanges.map((c) => ({ eventId: sentCombos[c.index]?.eventId ?? -1, odds: c.odds })));
      setError(r.message);
      setRequestId(newRequestId());
    });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <ReceiptText className="size-5 text-brand-600" aria-hidden />
        <h2 className="text-lg font-bold">Bet slip</h2>
        {count > 0 && <span className="rounded-full bg-brand-600 px-2 py-0.5 text-xs font-bold text-white">{count}</span>}
        <div className="ml-auto flex items-center gap-1">
          {count > 0 && (
            <button onClick={clear} className="rounded-lg px-2 py-1 text-sm font-semibold text-muted hover:bg-surface hover:text-ink">
              Clear all
            </button>
          )}
          {onClose && (
            <button onClick={onClose} className="grid size-9 place-items-center rounded-lg hover:bg-surface" aria-label="Close bet slip">
              <X className="size-5" />
            </button>
          )}
        </div>
      </div>

      {placed && count === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center" role="status">
          <CheckCircle2 className="size-12 text-green-600" aria-hidden />
          <p className="text-lg font-bold">Bet placed!</p>
          <p className="text-sm text-muted">
            Ticket #{placed.ticketId} · stake {formatUsd(placed.stakeCents)} · potential win {formatUsd(placed.potentialPayoutCents)}
          </p>
          <Link href="/my-bets" onClick={onClose} className="mt-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white">
            View my bets
          </Link>
        </div>
      ) : count === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <span className="grid size-14 place-items-center rounded-full bg-brand-50 text-brand-600">
            <ReceiptText className="size-7" aria-hidden />
          </span>
          <p className="font-semibold">Your bet slip is empty</p>
          <p className="text-sm text-muted">Tap the odds on any match to add a selection.</p>
        </div>
      ) : (
        <>
          <ul className="flex-1 divide-y divide-line overflow-y-auto">
            {selections.map((s) => (
              <li key={s.selectionId} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{s.selectionName}</p>
                  <p className="truncate text-sm text-muted">{s.marketName}</p>
                  <p className="truncate text-sm text-muted">{s.eventName}</p>
                </div>
                <span className="tabular-nums font-extrabold text-go-600">{formatOdds(s.odds)}</span>
                <button onClick={() => remove(s.selectionId)} className="text-muted hover:text-red-600" aria-label={`Remove ${s.selectionName}`}>
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
            {combos.map((c) => (
              <li key={`combo-${c.eventId}`} className="px-4 py-3" aria-label={`COMBINED, ${c.legs.length} Selections, ${c.eventName}`}>
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-xs font-bold">
                      <span className="rounded bg-navy-900 px-1.5 py-0.5 tracking-wide text-white">COMBINED</span>
                      <span className="text-brand-600">{c.legs.length} Selections</span>
                    </p>
                    <p className="mt-0.5 truncate text-sm text-muted">{c.eventName}</p>
                    <ul className="mt-1 space-y-0.5 text-sm">
                      {c.legs.map((l) => (
                        <li key={l.selectionId} className="flex items-center gap-1.5">
                          <span className="size-1.5 shrink-0 rounded-full bg-brand-600" aria-hidden />
                          <span className="truncate font-semibold">{l.selectionName}</span>
                          <span className="truncate text-xs text-muted">· {l.marketName}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <span className="tabular-nums font-extrabold text-go-600">{formatOdds(c.odds)}</span>
                  <button onClick={() => removeCombo(c.eventId)} className="text-muted hover:text-red-600" aria-label={`Remove COMBINED on ${c.eventName}`}>
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="space-y-3 border-t border-line bg-surface/60 p-4">
            {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex justify-between text-sm">
              <span className="text-muted">{count > 1 ? `Multiple (${count} legs)` : combos.length ? 'COMBINED' : 'Single'} · Total odds</span>
              <span className="tabular-nums font-extrabold text-go-600">{formatOdds(totalOdds)}</span>
            </div>
            {signedIn && freeBets.length > 0 && (
              <label className="flex items-center gap-2 rounded-xl border border-go-600/30 bg-go-600/5 px-3 py-2 text-sm">
                <Gift className="size-4 shrink-0 text-go-700" aria-hidden />
                <span className="font-semibold">Free bet</span>
                <select
                  value={freeBetId ?? ''}
                  onChange={(e) => setFreeBetId(e.target.value ? Number(e.target.value) : null)}
                  className="ml-auto min-w-0 rounded-lg border border-line bg-white px-2 py-1 text-sm"
                >
                  <option value="">Don’t use</option>
                  {freeBets.map((f) => (
                    <option key={f.id} value={f.id}>
                      {formatUsd(f.amountCents)}{f.minOdds > 1 ? ` (odds ${formatOdds(f.minOdds)}+)` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {canUseBonus && !freeBet && (
              <label className="flex items-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-3 py-2 text-sm">
                <input type="checkbox" checked={useBonusChoice} onChange={(e) => setUseBonus(e.target.checked)} className="size-4 accent-violet-700" />
                <span className="font-semibold">Pay with bonus balance</span>
                <span className="ml-auto font-bold tabular-nums text-violet-800">{formatUsd(bonusBalanceCents)}</span>
              </label>
            )}
            {useBonus && bonusRules && (
              <p className="-mt-1 text-[11px] text-violet-900">
                Bonus ticket: at least {bonusRules.minSelections} selections, each {formatOdds(bonusRules.minSelectionOdds)}+, total odds {formatOdds(bonusRules.minTotalOdds)}+
                {bonusRules.maxWinCents > 0 ? `, max win ${formatUsd(bonusRules.maxWinCents)}` : ''}. Winnings go to your main balance.
              </p>
            )}
            {!freeBet && (
            <label className="block">
              <span className="flex justify-between text-sm font-semibold">
                Stake ($)
                {signedIn && balanceCents !== null && <span className="font-normal text-muted">{useBonus ? `Bonus ${formatUsd(bonusBalanceCents)}` : `Balance ${formatUsd(balanceCents)}`}</span>}
              </span>
              <input
                inputMode="decimal"
                value={stake}
                onChange={(e) => setStake(e.target.value.replace(/[^0-9.]/g, '').slice(0, 10))}
                placeholder={`Min ${formatUsd(limits.minStakeCents)}`}
                className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-lg font-semibold tabular-nums outline-none focus:border-brand-500"
              />
            </label>
            )}
            <div className="flex justify-between">
              <span className="text-muted">Potential win</span>
              <span className="text-lg font-bold tabular-nums">{formatUsd(returns)}</span>
            </div>
            <p className="-mt-2 text-[11px] text-muted">
              {useBonus
                ? 'Bonus stake is not paid back; you keep all of the winnings.'
                : freeBet
                ? `Free bet stake ${formatUsd(freeBet.amountCents)} is not paid back; you keep all of the winnings.`
                : 'Stake × odds, paid in full. Includes your stake.'}
            </p>
            {problem && <p className="text-sm text-amber-700">{problem}</p>}
            {signedIn ? (
              <button
                onClick={placeBet}
                disabled={pending || !validStake || problem !== null}
                className="block w-full rounded-xl bg-go-600 py-3 text-center font-bold text-white hover:bg-go-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {pending ? 'Placing…' : freeBet ? `Place free bet ${formatUsd(stakeCents)}` : useBonus && validStake ? `Place bonus bet ${formatUsd(stakeCents)}` : validStake ? `Place bet ${formatUsd(stakeCents)}` : 'Place bet'}
              </button>
            ) : (
              <Link href="/login" onClick={onClose} className="block rounded-xl bg-go-600 py-3 text-center font-bold text-white hover:bg-go-700">
                Log in to place bet
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Always-visible slip on large screens. */
export function BetSlipPanel() {
  return (
    <aside className="hidden lg:block">
      <div className="sticky top-20 h-[calc(100vh-6.5rem)] overflow-hidden rounded-2xl border border-line bg-white">
        <SlipBody />
      </div>
    </aside>
  );
}

/** Bottom sheet on mobile, opened from the bottom navigation. */
export function BetSlipSheet() {
  const { open, setOpen } = useBetSlip();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, setOpen]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Bet slip">
      <button className="absolute inset-0 bg-navy-900/50" aria-label="Close bet slip" onClick={() => setOpen(false)} />
      <div className="pb-safe absolute inset-x-0 bottom-0 h-[80vh] overflow-hidden rounded-t-3xl bg-white shadow-2xl">
        <SlipBody onClose={() => setOpen(false)} />
      </div>
    </div>
  );
}
