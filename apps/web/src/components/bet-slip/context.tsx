'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useState } from 'react';
import { loadBookingAction } from '@/app/bets/actions';

export interface SlipSelection {
  selectionId: number;
  eventId: number;
  eventName: string;
  marketName: string;
  label: string;
  /** Short text on the price button when the label alone is not clear (e.g. "1 −1.5"). */
  display?: string;
  selectionName: string;
  odds: number;
  /** For the ticket-style line ("FT 1X2 - 1"); missing on slips saved by older versions. */
  marketKey?: string;
  /** Kick-off (ISO time). */
  startsAt?: string;
}

/** A COMBINED selection: 2-3 picks from one match, shown and priced as ONE selection. */
export interface SlipCombo {
  eventId: number;
  eventName: string;
  odds: number;
  /** Kick-off (ISO time). */
  startsAt?: string;
  legs: { selectionId: number; marketName: string; selectionName: string; label: string; odds: number; marketKey?: string }[];
}

type Action =
  | { type: 'toggle'; selection: SlipSelection }
  | { type: 'removeEvent'; eventId: number }
  | { type: 'remove'; selectionId: number }
  | { type: 'clear' }
  | { type: 'hydrate'; selections: SlipSelection[] }
  | { type: 'updateOdds'; changes: { selectionId: number; odds: number | null }[] };

const MAX_SELECTIONS = 30;
const STORAGE_KEY = 'betpro.slip.v1';

export function slipReducer(state: SlipSelection[], action: Action): SlipSelection[] {
  switch (action.type) {
    case 'toggle': {
      if (state.some((s) => s.selectionId === action.selection.selectionId)) {
        return state.filter((s) => s.selectionId !== action.selection.selectionId);
      }
      // Only one selection per event: picking a different outcome replaces the old one.
      const others = state.filter((s) => s.eventId !== action.selection.eventId);
      if (others.length >= MAX_SELECTIONS) return state;
      return [...others, action.selection];
    }
    case 'remove':
      return state.filter((s) => s.selectionId !== action.selectionId);
    case 'removeEvent':
      return state.filter((s) => s.eventId !== action.eventId);
    case 'clear':
      return [];
    case 'hydrate':
      return action.selections.slice(0, MAX_SELECTIONS);
    case 'updateOdds': {
      // New prices from the server; null means the selection can no longer be bet on.
      const byId = new Map(action.changes.map((c) => [c.selectionId, c.odds]));
      return state.flatMap((s) => {
        if (!byId.has(s.selectionId)) return [s];
        const odds = byId.get(s.selectionId);
        return odds ? [{ ...s, odds }] : [];
      });
    }
  }
}

interface BetSlipValue {
  selections: SlipSelection[];
  isSelected: (selectionId: number) => boolean;
  toggle: (s: SlipSelection) => void;
  remove: (selectionId: number) => void;
  clear: () => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  signedIn: boolean;
  balanceCents: number | null;
  /** Money in the bonus account (for bonus tickets). */
  bonusBalanceCents: number;
  limits: BetLimits;
  freeBets: FreeBet[];
  combos: SlipCombo[];
  /** Adds a COMBINED selection; it replaces any other selection on the same match. */
  addCombo: (c: SlipCombo) => void;
  removeCombo: (eventId: number) => void;
  /** New COMBINED prices from the server (null = no longer available). */
  updateCombos: (changes: { eventId: number; odds: number | null }[]) => void;
  /** Selections on the slip (a COMBINED selection counts as one). */
  count: number;
  updateOdds: (changes: { selectionId: number; odds: number | null }[]) => void;
  /** Replaces the slip with a booked one. */
  loadSlip: (selections: SlipSelection[], combos: SlipCombo[]) => void;
}

export interface FreeBet {
  id: number;
  amountCents: number;
  minOdds: number;
  expiresAt: string;
  source: string;
}

export interface BetLimits {
  minStakeCents: number;
  maxStakeCents: number;
  maxPayoutCents: number;
  maxSelections: number;
  /** False while staff have paused betting. */
  bettingEnabled?: boolean;
  combinedEnabled?: boolean;
  /** Bonus ticket rules (paid from the bonus account). */
  freeBet?: { maxSelections: number; minTotalOdds: number };
  bonus?: { enabled: boolean; minSelections: number; maxSelections?: number; minSelectionOdds: number; minTotalOdds: number; maxWinCents: number };
}
const DEFAULT_LIMITS: BetLimits = { minStakeCents: 50, maxStakeCents: 50_000, maxPayoutCents: 500_000, maxSelections: 30 };

const BetSlipContext = createContext<BetSlipValue | null>(null);

function isSlipSelection(v: unknown): v is SlipSelection {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.selectionId === 'number' &&
    typeof o.eventId === 'number' &&
    typeof o.odds === 'number' &&
    o.odds >= 1 &&
    typeof o.eventName === 'string' &&
    typeof o.marketName === 'string' &&
    typeof o.label === 'string' &&
    typeof o.selectionName === 'string'
  );
}

const COMBOS_KEY = 'betpro.slip.combos.v1';

function isSlipCombo(v: unknown): v is SlipCombo {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.eventId === 'number' &&
    typeof o.eventName === 'string' &&
    typeof o.odds === 'number' &&
    o.odds >= 1 &&
    Array.isArray(o.legs) &&
    o.legs.length >= 2 &&
    o.legs.length <= 3 &&
    o.legs.every((l) => l && typeof (l as Record<string, unknown>).selectionId === 'number' && typeof (l as Record<string, unknown>).selectionName === 'string')
  );
}

export function BetSlipProvider({
  children,
  signedIn = false,
  balanceCents = null,
  bonusBalanceCents = 0,
  limits = DEFAULT_LIMITS,
  freeBets = [],
}: {
  children: React.ReactNode;
  signedIn?: boolean;
  balanceCents?: number | null;
  bonusBalanceCents?: number;
  limits?: BetLimits;
  freeBets?: FreeBet[];
}) {
  const [selections, dispatch] = useReducer(slipReducer, []);
  const [combos, setCombos] = useState<SlipCombo[]>([]);
  const [open, setOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  // Restore the slip saved in this browser (a convenience only; prices are re-checked when betting).
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) dispatch({ type: 'hydrate', selections: parsed.filter(isSlipSelection) });
      const rawCombos: unknown = JSON.parse(window.localStorage.getItem(COMBOS_KEY) ?? '[]');
      if (Array.isArray(rawCombos)) setCombos(rawCombos.filter(isSlipCombo).slice(0, 20));
    } catch {
      /* storage unavailable */
    }
    setHydrated(true);
  }, []);

  // A shared link (?book=CODE) loads that booking into the slip and opens it.
  useEffect(() => {
    if (!hydrated) return;
    const code = new URLSearchParams(window.location.search).get('book');
    if (!code) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('book');
    window.history.replaceState(null, '', url.toString());
    const tryLoad = async (attempt: number): Promise<Awaited<ReturnType<typeof loadBookingAction>>> => {
      try {
        const r = await loadBookingAction(code);
        if (r.ok || r.message === 'No booking with this code' || attempt >= 2) return r;
      } catch {
        if (attempt >= 2) return { ok: false, message: 'Could not load this code' };
      }
      await new Promise((res) => setTimeout(res, 1000));
      return tryLoad(attempt + 1);
    };
    void tryLoad(0).then((r) => {
      if (!r.ok || r.selections.length + r.combos.length === 0) return;
      dispatch({ type: 'hydrate', selections: (r.selections as SlipSelection[]).filter(isSlipSelection) });
      setCombos((r.combos as SlipCombo[]).filter(isSlipCombo).slice(0, 20));
      setOpen(true);
    });
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(selections));
      window.localStorage.setItem(COMBOS_KEY, JSON.stringify(combos));
    } catch {
      /* storage unavailable */
    }
  }, [selections, combos, hydrated]);

  // One option per match: a normal pick replaces a COMBINED selection on the same match, and vice versa.
  const toggle = useCallback((selection: SlipSelection) => {
    setCombos((c) => c.filter((x) => x.eventId !== selection.eventId));
    dispatch({ type: 'toggle', selection });
  }, []);
  const addCombo = useCallback((combo: SlipCombo) => {
    dispatch({ type: 'removeEvent', eventId: combo.eventId });
    setCombos((c) => [...c.filter((x) => x.eventId !== combo.eventId), combo].slice(-20));
  }, []);
  const removeCombo = useCallback((eventId: number) => setCombos((c) => c.filter((x) => x.eventId !== eventId)), []);
  const updateCombos = useCallback(
    (changes: { eventId: number; odds: number | null }[]) =>
      setCombos((c) =>
        c.flatMap((x) => {
          const ch = changes.find((y) => y.eventId === x.eventId);
          if (!ch) return [x];
          return ch.odds ? [{ ...x, odds: ch.odds }] : [];
        }),
      ),
    [],
  );
  const remove = useCallback((selectionId: number) => dispatch({ type: 'remove', selectionId }), []);
  const clear = useCallback(() => {
    dispatch({ type: 'clear' });
    setCombos([]);
  }, []);
  const updateOdds = useCallback((changes: { selectionId: number; odds: number | null }[]) => dispatch({ type: 'updateOdds', changes }), []);
  const loadSlip = useCallback((sels: SlipSelection[], cs: SlipCombo[]) => {
    dispatch({ type: 'hydrate', selections: sels.filter(isSlipSelection) });
    setCombos(cs.slice(0, 20));
  }, []);

  const value = useMemo<BetSlipValue>(
    () => ({
      selections,
      isSelected: (id) => selections.some((s) => s.selectionId === id),
      toggle,
      remove,
      clear,
      open,
      setOpen,
      signedIn,
      balanceCents,
      bonusBalanceCents,
      limits,
      freeBets,
      combos,
      addCombo,
      removeCombo,
      updateCombos,
      count: selections.length + combos.length,
      updateOdds,
      loadSlip,
    }),
    [selections, combos, toggle, remove, clear, open, signedIn, balanceCents, bonusBalanceCents, limits, freeBets, addCombo, removeCombo, updateCombos, updateOdds, loadSlip],
  );

  return <BetSlipContext.Provider value={value}>{children}</BetSlipContext.Provider>;
}

export function useBetSlip(): BetSlipValue {
  const ctx = useContext(BetSlipContext);
  if (!ctx) throw new Error('useBetSlip must be used inside <BetSlipProvider>');
  return ctx;
}
