'use client';

import Link from 'next/link';
import { PlacedCashout } from './placed-cashout';
import { BookBet, LoadBooking } from './booking';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { CheckCircle2, Gift, Info, ReceiptText, Trash2, X } from 'lucide-react';
import { accumulatorOdds, formatOdds } from '@betpro/shared/odds';
import { formatUsd } from '@betpro/shared/commission';
import { payoutCents, potentialPayout, splitFreeBetWinnings, toOddsMilli } from '@betpro/shared/betting';
import { placeBetAction } from '@/app/bets/actions';
import { useBetSlip } from './context';
import { oddsRing } from '@/components/odds-ring';
import { betLine, comboLine, kickoff, teamsLine } from '@/lib/pick-format';

const ACCEPT_KEY = 'betpro.slip.acceptHigher';
const newRequestId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

function SlipBody({ onClose }: { onClose?: () => void }) {
  const { selections, combos, remove, removeCombo, updateCombos, count, clear, signedIn, balanceCents, bonusBalanceCents, limits, freeBets, updateOdds } = useBetSlip();
  const [freeBetId, setFreeBetId] = useState<number | null>(null);
  const freeBet = freeBets.find((f) => f.id === freeBetId) ?? null;
  // Paying with bonus is the player's choice; when they choose it, the whole bonus is staked at once.
  const bonusRules = limits.bonus;
  const canUseBonus = signedIn && bonusBalanceCents > 0 && Boolean(bonusRules?.enabled);
  const [useBonusChoice, setUseBonus] = useState(false);
  const useBonus = canUseBonus && useBonusChoice && !freeBet;
  const router = useRouter();
  const [stake, setStake] = useState('');
  // Accept a price that went UP since the pick was added (a lower price always asks first).
  const [acceptHigher, setAcceptHigher] = useState(true);
  const [oddsHelp, setOddsHelp] = useState(false);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(ACCEPT_KEY) === 'no') setAcceptHigher(false);
    } catch {
      /* storage unavailable */
    }
  }, []);
  const toggleAcceptHigher = (on: boolean) => {
    setAcceptHigher(on);
    try {
      window.localStorage.setItem(ACCEPT_KEY, on ? 'yes' : 'no');
    } catch {
      /* storage unavailable */
    }
  };
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ ticketId: number; stakeCents: number; potentialPayoutCents: number } | null>(null);
  const [pending, start] = useTransition();
  // One id per attempt: a double tap or retry of the same attempt can never place two tickets.
  const [requestId, setRequestId] = useState(newRequestId);

  // A COMBINED selection counts once, at its combined price.
  const unitOdds = [...selections.map((s) => s.odds), ...combos.map((c) => c.odds)];
  const totalOdds = accumulatorOdds(unitOdds);
  // A free bet's stake is the free bet itself, used in full.
  const stakeCents = freeBet ? freeBet.amountCents : useBonus ? Math.min(bonusBalanceCents, limits.maxStakeCents) : Math.round(Number(stake) * 100);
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
  else if (validStake && !useBonus && stakeCents < limits.minStakeCents) problem = `Minimum stake is ${formatUsd(limits.minStakeCents)}`;
  else if (stakeCents > limits.maxStakeCents) problem = `Maximum stake is ${formatUsd(limits.maxStakeCents)}`;
  else if (returns > limits.maxPayoutCents) problem = `Maximum win per ticket is ${formatUsd(limits.maxPayoutCents)}`;
  else if (freeBet && limits.freeBet && count > limits.freeBet.maxSelections) problem = `A free-bet ticket can have at most ${limits.freeBet.maxSelections} selections`;
  else if (freeBet && totalOdds < Math.max(freeBet.minOdds, limits.freeBet?.minTotalOdds ?? 1)) problem = `This free bet needs total odds of at least ${formatOdds(Math.max(freeBet.minOdds, limits.freeBet?.minTotalOdds ?? 1))}`;
  else if (useBonus && bonusRules && count < bonusRules.minSelections) problem = `A bonus ticket needs at least ${bonusRules.minSelections} selections`;
  else if (useBonus && bonusRules?.maxSelections && count > bonusRules.maxSelections) problem = `A bonus ticket can have at most ${bonusRules.maxSelections} selections`;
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
          acceptHigherOdds: acceptHigher,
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
    // data-slip-empty: on desktop the slip column is hidden while there is nothing in it (and no receipt to show).
    <div className="flex h-full flex-col" data-slip-empty={count === 0 && !placed ? 'true' : 'false'}>
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <ReceiptText className="size-5 text-go-600" aria-hidden />
        <h2 className="text-lg font-bold">Bet slip</h2>
        {count > 0 && <span className="rounded-full bg-go-600 px-2 py-0.5 text-xs font-bold text-white">{count}</span>}
        <div className="ml-auto flex items-center gap-1">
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
          <PlacedCashout key={placed.ticketId} ticketId={placed.ticketId} />
          <Link href="/my-bets" onClick={onClose} className="mt-2 rounded-xl bg-go-600 px-4 py-2 text-sm font-bold text-white">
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
          <LoadBooking />
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
            <label className="flex items-center gap-2 text-[15px]">
              <input type="checkbox" checked={acceptHigher} onChange={(e) => toggleAcceptHigher(e.target.checked)} className="size-5 accent-go-600" />
              Accept higher odds
            </label>
            <button type="button" onClick={() => setOddsHelp((v) => !v)} aria-expanded={oddsHelp} aria-label="What is Accept higher odds?" className="mr-auto text-muted hover:text-ink">
              <Info className="size-5" aria-hidden />
            </button>
            <button type="button" onClick={clear} className="flex items-center gap-1.5 text-[15px] text-ink hover:text-red-600">
              Remove all <Trash2 className="size-5" aria-hidden />
            </button>
          </div>
          {oddsHelp && (
            <p className="border-b border-line bg-surface px-4 py-2 text-xs text-muted">
              When ticked, your bet is placed even if a price went up since you picked it (you get the better price). If a price goes down, we always ask you first.
            </p>
          )}
          <ul className="flex-1 overflow-y-auto">
            {selections.map((s) => (
              <li key={s.selectionId} className="flex border-b border-line" aria-label={`${s.selectionName}, ${s.eventName}`}>
                <div className="flex min-w-0 flex-1 items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] leading-snug">{teamsLine(s.eventName)}</p>
                    <p className="mt-1 font-bold leading-snug">{betLine(s)}</p>
                    {s.startsAt && <p className="mt-1 text-sm tabular-nums text-muted">{kickoff(s.startsAt)}</p>}
                  </div>
                  <span className={oddsRing(false, 'sm')}>{formatOdds(s.odds)}</span>
                </div>
                <button onClick={() => remove(s.selectionId)} className="grid w-14 shrink-0 place-items-center border-l border-line text-muted hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${s.selectionName}`}>
                  <Trash2 className="size-5" />
                </button>
              </li>
            ))}
            {combos.map((c) => (
              <li key={`combo-${c.eventId}`} className="flex border-b border-line" aria-label={`COMBINED, ${c.legs.length} Selections, ${c.eventName}`}>
                <div className="flex min-w-0 flex-1 items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] leading-snug">{teamsLine(c.eventName)}</p>
                    <p className="mt-1 font-bold leading-snug">{comboLine(c.legs)}</p>
                    <p className="mt-0.5 text-xs text-muted">{c.legs.map((l) => l.selectionName).join(' + ')}</p>
                    {c.startsAt && <p className="mt-1 text-sm tabular-nums text-muted">{kickoff(c.startsAt)}</p>}
                  </div>
                  <span className={oddsRing(false, 'sm')}>{formatOdds(c.odds)}</span>
                </div>
                <button onClick={() => removeCombo(c.eventId)} className="grid w-14 shrink-0 place-items-center border-l border-line text-muted hover:bg-red-50 hover:text-red-600" aria-label={`Remove COMBINED on ${c.eventName}`}>
                  <Trash2 className="size-5" />
                </button>
              </li>
            ))}
          </ul>
          <div className="space-y-3 border-t border-line bg-surface p-4">
            {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            {signedIn && freeBets.length > 0 && (
              <label className="flex items-center gap-2 rounded-xl border border-go-600/30 bg-go-600/5 px-3 py-2 text-sm">
                <Gift className="size-4 shrink-0 text-go-700" aria-hidden />
                <span className="font-semibold">Free bet{freeBets.length > 1 ? `s (${freeBets.length})` : ''}</span>
                <select
                  value={freeBetId ?? ''}
                  onChange={(e) => setFreeBetId(e.target.value ? Number(e.target.value) : null)}
                  className="ml-auto min-w-0 rounded-lg border border-line bg-white px-2 py-1 text-sm"
                >
                  <option value="">Don’t use</option>
                  {freeBets.map((f) => (
                    <option key={f.id} value={f.id}>
                      {formatUsd(f.amountCents)}{Math.max(f.minOdds, limits.freeBet?.minTotalOdds ?? 1) > 1 ? ` (total odds ${formatOdds(Math.max(f.minOdds, limits.freeBet?.minTotalOdds ?? 1))}+)` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {canUseBonus && !freeBet && (
              <div className="rounded-xl border border-violet-300 bg-violet-50 px-3 py-2 text-sm" data-testid="bonus-choice">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={useBonusChoice} onChange={(e) => setUseBonus(e.target.checked)} className="size-4 accent-violet-700" />
                  <Gift className="size-4 text-violet-700" aria-hidden />
                  <span className="font-semibold">Pay with bonus balance</span>
                  <span className="ml-auto font-bold tabular-nums text-violet-800">{formatUsd(bonusBalanceCents)}</span>
                </label>
                {useBonus && <p className="mt-0.5 text-[11px] text-violet-900">Bonus money is staked all at once: your whole bonus goes on this ticket.</p>}
              </div>
            )}
            {useBonus && bonusRules && (
              <p className="-mt-1 text-[11px] text-violet-900">
                Bonus ticket: {bonusRules.minSelections}{bonusRules.maxSelections ? `–${bonusRules.maxSelections}` : '+'} selections, each {formatOdds(bonusRules.minSelectionOdds)}+, total odds {formatOdds(bonusRules.minTotalOdds)}+
                {bonusRules.maxWinCents > 0 ? `, max win ${formatUsd(bonusRules.maxWinCents)}` : ''}. Winnings go to your main balance.
              </p>
            )}
            {!freeBet && (
              <div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-muted">{signedIn && balanceCents !== null ? (useBonus ? `Bonus ${formatUsd(bonusBalanceCents)}` : `Balance ${formatUsd(balanceCents)}`) : ''}</span>
                  <label className="flex w-44 items-stretch overflow-hidden rounded-md border border-gray-300 bg-white focus-within:border-go-600">
                    <span className="sr-only">Stake (USD)</span>
                    <input
                      inputMode="decimal"
                      value={useBonus ? (stakeCents / 100).toFixed(2) : stake}
                      readOnly={useBonus}
                      onChange={(e) => setStake(e.target.value.replace(/[^0-9.]/g, '').slice(0, 10))}
                      placeholder="Stake"
                      className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-right text-lg font-semibold tabular-nums outline-none placeholder:text-gray-400"
                    />
                    <span className="flex items-center border-l border-gray-300 px-2.5 text-lg font-semibold text-gray-400">USD</span>
                  </label>
                </div>
                <p className="mt-1 text-right text-sm text-muted">{useBonus ? 'Your whole bonus, staked at once' : `Min stake is ${formatUsd(limits.minStakeCents)}`}</p>
              </div>
            )}
            <dl className="space-y-1.5 border-t border-gray-300 pt-3 text-[15px]">
              <div className="flex items-center justify-between">
                <dt>Total odds <span className="text-xs text-muted">· {count > 1 ? `Multiple (${count} legs)` : combos.length ? 'COMBINED' : 'Single'}</span></dt>
                <dd className={oddsRing(false, 'md')}>{formatOdds(totalOdds)}</dd>
              </div>
              <div className="flex items-center justify-between font-bold">
                <dt>Potential win</dt>
                <dd className="text-lg tabular-nums text-go-700">{formatUsd(returns)}</dd>
              </div>
            </dl>
            <p className="-mt-2 text-[11px] text-muted">
              {useBonus
                ? 'Bonus stake is not paid back; you keep all of the winnings.'
                : freeBet
                ? `Free bet stake ${formatUsd(freeBet.amountCents)} is not paid back; you keep all of the winnings.`
                : 'Stake × odds, paid in full. Includes your stake.'}
            </p>
            {problem && <p className="text-sm text-amber-700">{problem}</p>}
            <BookBet />
            {signedIn ? (
              <button
                onClick={placeBet}
                disabled={pending || !validStake || problem !== null}
                className="block w-full rounded-lg bg-go-600 py-3.5 text-center font-bold tracking-wide text-white hover:bg-go-700 disabled:cursor-not-allowed disabled:opacity-60"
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

/** Slip column on large screens: it appears with the first pick and hides again when the slip is empty. */
export function BetSlipPanel() {
  return (
    <aside className="hidden lg:block lg:has-[[data-slip-empty=true]]:hidden">
      <div className="sticky top-[5.25rem] h-[calc(100vh-7rem)] overflow-hidden rounded-2xl border border-line bg-white">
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
