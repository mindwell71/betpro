'use client';

import { Lock } from 'lucide-react';
import { formatOdds } from '@betpro/shared/odds';
import { useBetSlip, type SlipSelection } from './bet-slip/context';
import { oddsRing } from '@/components/odds-ring';

const SIZES = {
  /** Over/under tables: name left, price right, filling a table cell. */
  row: { box: 'h-12', label: 'text-[15px]', odds: 'text-[15px]' },
  /** Desktop match table: just the price; the column heading says which outcome it is. */
  cell: { box: 'h-12 rounded-xl', label: 'text-xs', odds: 'text-[15px]' },
  /** Top matches cards: label and odds side by side on one short line. */
  xs: { box: 'h-9 rounded-lg px-2', label: 'text-xs', odds: 'text-[13px]' },
  sm: { box: 'h-9 rounded-lg px-2', label: 'text-xs', odds: 'text-sm' },
  md: { box: 'min-h-11 rounded-xl px-3 py-1.5', label: 'text-sm', odds: 'text-base' },
  /** Phone match cards: a tall box with just the price (the day header says 1 / X / 2). */
  tall: { box: 'h-full rounded-lg', label: 'text-xs', odds: 'text-lg' },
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
        className={`flex w-full cursor-not-allowed bg-surface text-muted ${size === 'tall' ? 'h-full min-h-[2.75rem] items-center justify-center rounded-lg' : size === 'cell' ? 'h-12 items-center justify-center rounded-xl' : size === 'xs' ? 'h-9 items-center justify-between rounded-lg px-2' : size === 'sm' ? 'h-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-lg px-1' : `items-center justify-between ${sz.box}`}`}
      >
        <span className={`font-semibold ${size === 'cell' || size === 'tall' ? 'sr-only' : size === 'sm' ? 'max-w-full truncate text-xs font-bold leading-none text-ink/60' : `min-w-0 truncate pr-1 ${sz.label}`}`}>{selection.display ?? selection.label}</span>
        <Lock className="size-4" aria-hidden />
      </button>
    );
  }
  if (size === 'tall') {
    return (
      <button
        type="button"
        onClick={() => toggle(selection)}
        aria-pressed={active}
        aria-label={`${selection.display ?? selection.label} ${formatOdds(selection.odds)}`}
        className={`grid h-full min-h-[2.75rem] w-full place-items-center rounded-lg text-sm font-semibold tabular-nums transition-colors ${active ? 'bg-brand-600 text-white shadow-md shadow-brand-600/30' : 'bg-brand-50 text-go-700 hover:bg-brand-100 dark:bg-white/[0.07] dark:text-[#4ade80] dark:hover:bg-white/[0.12]'}`}
      >
        {formatOdds(selection.odds)}
      </button>
    );
  }
  if (size === 'row') {
    // Over/under tables: one cell of a row ("under 2.5 ……… 2.60"), name left and price right.
    return (
      <button
        type="button"
        onClick={() => toggle(selection)}
        aria-pressed={active}
        aria-label={`${selection.selectionName} at ${formatOdds(selection.odds)}`}
        className={`flex h-12 w-full items-center justify-between gap-2 px-4 text-[15px] tabular-nums transition-colors ${active ? 'bg-brand-600 text-white' : 'bg-white text-ink hover:bg-brand-50'}`}
      >
        <span className="truncate">{selection.display ?? selection.label}</span>
        <span className="font-semibold">{formatOdds(selection.odds)}</span>
      </button>
    );
  }
  if (size === 'cell') {
    return (
      <button
        type="button"
        onClick={() => toggle(selection)}
        aria-pressed={active}
        aria-label={`${selection.selectionName} at ${formatOdds(selection.odds)}`}
        title={selection.display ?? selection.label}
        className={`grid h-12 w-full place-items-center rounded-xl text-[15px] font-extrabold tabular-nums transition-colors ${active ? 'bg-brand-600 text-white shadow-md shadow-brand-600/30' : 'bg-brand-50 text-ink hover:bg-brand-100'}`}
      >
        {formatOdds(selection.odds)}
      </button>
    );
  }
  if (size === 'xs') {
    return (
      <button
        type="button"
        onClick={() => toggle(selection)}
        aria-pressed={active}
        aria-label={`${selection.selectionName} at ${formatOdds(selection.odds)}`}
        className={`flex h-9 w-full items-center justify-between gap-1 rounded-lg pl-2 pr-1 transition-colors lg:h-11 lg:rounded-xl lg:pl-3 lg:pr-1.5 ${active ? 'bg-brand-600 text-white' : 'bg-brand-50 text-ink hover:bg-brand-100'}`}
      >
        <span className={`shrink-0 text-xs font-bold leading-none ${active ? 'text-white' : 'text-ink'}`}>{selection.display ?? selection.label}</span>
        <span className={`${oddsRing(active, 'xs')} text-[13px]`}>{formatOdds(selection.odds)}</span>
      </button>
    );
  }
  if (size === 'sm') {
    // Small buttons (match lists): the label (1 / X / 2) on top, the circled odds under it, so neither is ever cut off.
    return (
      <button
        type="button"
        onClick={() => toggle(selection)}
        aria-pressed={active}
        aria-label={`${selection.selectionName} at ${formatOdds(selection.odds)}`}
        className={`flex h-[3.25rem] w-full flex-col items-center justify-center gap-0.5 rounded-lg px-1 transition-colors ${active ? 'bg-brand-600 text-white' : 'bg-brand-50 text-ink hover:bg-brand-100'}`}
      >
        <span className={`max-w-full truncate text-xs font-bold leading-none ${active ? 'text-white' : 'text-ink'}`}>{selection.display ?? selection.label}</span>
        <span className={`${oddsRing(active, 'xs')} text-[13px]`}>{formatOdds(selection.odds)}</span>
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
      <span className={`${(selection.display ?? selection.label).length <= 3 ? 'shrink-0' : 'min-w-0 break-words text-left leading-tight'} pr-2 font-semibold ${sz.label} ${active ? 'text-white' : 'text-ink'}`}>{selection.display ?? selection.label}</span>
      <span className={`${oddsRing(active, 'md')} ${sz.odds}`}>{formatOdds(selection.odds)}</span>
    </button>
  );
}
