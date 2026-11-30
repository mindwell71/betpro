'use client';

import { formatOdds } from '@betpro/shared';
import { useBetSlip, type SlipSelection } from './bet-slip/context';

export function OddsButton({ selection, compact = false }: { selection: SlipSelection; compact?: boolean }) {
  const { isSelected, toggle } = useBetSlip();
  const active = isSelected(selection.selectionId);
  return (
    <button
      type="button"
      onClick={() => toggle(selection)}
      aria-pressed={active}
      aria-label={`${selection.selectionName} at ${formatOdds(selection.odds)}`}
      className={`flex w-full items-center justify-between rounded-xl px-3 transition-colors ${compact ? 'h-11' : 'h-14'} ${
        active ? 'bg-brand-600 text-white' : 'bg-brand-50 text-ink hover:bg-brand-100'
      }`}
    >
      <span className={`text-sm font-semibold ${active ? 'text-white/80' : 'text-muted'}`}>{selection.label}</span>
      <span className={`font-bold tabular-nums ${compact ? 'text-base' : 'text-lg'}`}>{formatOdds(selection.odds)}</span>
    </button>
  );
}
