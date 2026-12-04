'use client';

import { Lock } from 'lucide-react';
import { formatOdds } from '@betpro/shared';
import { useBetSlip, type SlipSelection } from './bet-slip/context';
import { oddsRing } from '@/components/odds-ring';

const SIZES = {
  sm: { box: 'h-9 rounded-lg px-2', label: 'text-xs', odds: 'text-sm' },
  md: { box: 'h-11 rounded-xl px-3', label: 'text-sm', odds: 'text-base' },
} as const;

/** One price. Locked live prices show a padlock and can't be tapped until they unlock. */
export function OddsButton({ selection, size = 'md', locked = false }: { selection: SlipSelection; size?: keyof typeof SIZES; locked?: boolean }) {
  const sz = SIZES[size];
  const { isSelected, toggle } = useBetSlip();
  const active = isSelected(selection.selectionId);
  if (locked) {
    return (
      <button
        type="button"
        disabled
        aria-label={`${selection.selectionName} locked`}
        title="Locked for a moment"
        className={`flex w-full cursor-not-allowed items-center justify-between bg-surface text-muted ${sz.box}`}
      >
        <span className={`min-w-0 truncate pr-1 font-semibold ${sz.label}`}>{selection.display ?? selection.label}</span>
        <Lock className="size-4" aria-hidden />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => toggle(selection)}
      aria-pressed={active}
      aria-label={`${selection.selectionName} at ${formatOdds(selection.odds)}`}
      className={`flex w-full items-center justify-between transition-colors ${sz.box} ${
        active ? 'bg-brand-600 text-white' : 'bg-brand-50 text-ink hover:bg-brand-100'
      }`}
    >
      <span className={`min-w-0 truncate pr-1 font-semibold ${sz.label} ${active ? 'text-white/80' : 'text-muted'}`}>{selection.display ?? selection.label}</span>
      <span className={`${oddsRing(active, size === 'sm' ? 'sm' : 'md')} ${sz.odds}`}>{formatOdds(selection.odds)}</span>
    </button>
  );
}
