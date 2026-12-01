'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useState } from 'react';

export interface SlipSelection {
  selectionId: number;
  eventId: number;
  eventName: string;
  marketName: string;
  label: string;
  selectionName: string;
  odds: number;
}

type Action =
  | { type: 'toggle'; selection: SlipSelection }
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
  limits: BetLimits;
  freeBets: FreeBet[];
  updateOdds: (changes: { selectionId: number; odds: number | null }[]) => void;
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
  /** BetProStar's share of net winnings, in basis points (4000 = 40%). */
  houseCommissionBp: number;
  /** False while staff have paused betting. */
  bettingEnabled?: boolean;
}
const DEFAULT_LIMITS: BetLimits = { minStakeCents: 50, maxStakeCents: 50_000, maxPayoutCents: 500_000, maxSelections: 30, houseCommissionBp: 4000 };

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

export function BetSlipProvider({
  children,
  signedIn = false,
  balanceCents = null,
  limits = DEFAULT_LIMITS,
  freeBets = [],
}: {
  children: React.ReactNode;
  signedIn?: boolean;
  balanceCents?: number | null;
  limits?: BetLimits;
  freeBets?: FreeBet[];
}) {
  const [selections, dispatch] = useReducer(slipReducer, []);
  const [open, setOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  // Restore the slip saved in this browser (a convenience only; prices are re-checked when betting).
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) dispatch({ type: 'hydrate', selections: parsed.filter(isSlipSelection) });
    } catch {
      /* storage unavailable */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(selections));
    } catch {
      /* storage unavailable */
    }
  }, [selections, hydrated]);

  const toggle = useCallback((selection: SlipSelection) => dispatch({ type: 'toggle', selection }), []);
  const remove = useCallback((selectionId: number) => dispatch({ type: 'remove', selectionId }), []);
  const clear = useCallback(() => dispatch({ type: 'clear' }), []);
  const updateOdds = useCallback((changes: { selectionId: number; odds: number | null }[]) => dispatch({ type: 'updateOdds', changes }), []);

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
      limits,
      freeBets,
      updateOdds,
    }),
    [selections, toggle, remove, clear, open, signedIn, balanceCents, limits, freeBets, updateOdds],
  );

  return <BetSlipContext.Provider value={value}>{children}</BetSlipContext.Provider>;
}

export function useBetSlip(): BetSlipValue {
  const ctx = useContext(BetSlipContext);
  if (!ctx) throw new Error('useBetSlip must be used inside <BetSlipProvider>');
  return ctx;
}
