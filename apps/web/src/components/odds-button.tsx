'use client';

import { formatOdds } from '@betpro/shared';
import { useBetSlip, type SlipSelection } from './bet-slip/context';

const SIZES = {
  sm: { box: 'h-9 rounded-lg px-2', label: 'text-xs', odds: 'text-sm' },
  md: { box: 'h-11 rounded-xl px-3', label: 'text-sm', odds: 'text-base' },
} as const;

export function OddsButton({ selection, size = 'md' }: { selection: SlipSelection; size?: keyof typeof SIZES }) {
  const sz = SIZES[size];
  const { isSelected, toggle } = useBetSlip();
  const active = isSelected(selection.selectionId);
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
      <span className={`font-semibold ${sz.label} ${active ? 'text-white/80' : 'text-muted'}`}>{selection.label}</span>
      <span className={`font-bold tabular-nums ${sz.odds}`}>{formatOdds(selection.odds)}</span>
    </button>
  );
}
