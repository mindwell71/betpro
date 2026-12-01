import Link from 'next/link';

export const PERIODS = [
  ['yesterday', 'Yesterday'],
  ['today', 'Today'],
  ['this_month', 'This month'],
  ['this_year', 'This year'],
  ['all_time', 'All time'],
  ['custom', 'Custom'],
] as const;

export function readPeriod(sp: Record<string, string | undefined>) {
  const period = PERIODS.some(([p]) => p === sp.period) ? sp.period! : 'today';
  const date = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const from = date(sp.from);
  const to = date(sp.to);
  return { period, from, to, needsDates: period === 'custom' && (!from || !to) };
}

/** Yesterday / Today / This month / This year / All time / Custom dates. */
export function PeriodNav({ basePath, period, from, to }: { basePath: string; period: string; from?: string; to?: string }) {
  return (
    <>
      <nav className="mb-3 flex flex-wrap gap-1.5" aria-label="Period">
        {PERIODS.map(([p, label]) => (
          <Link key={p} href={`${basePath}?period=${p}`} aria-current={p === period ? 'page' : undefined} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${p === period ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-line'}`}>
            {label}
          </Link>
        ))}
      </nav>
      {period === 'custom' && (
        <form className="mb-4 flex flex-wrap items-end gap-2">
          <input type="hidden" name="period" value="custom" />
          <label className="text-xs font-semibold text-muted">From<input type="date" name="from" defaultValue={from} required className="mt-1 block rounded-lg border border-line px-2 py-1.5 text-sm" /></label>
          <label className="text-xs font-semibold text-muted">To<input type="date" name="to" defaultValue={to} required className="mt-1 block rounded-lg border border-line px-2 py-1.5 text-sm" /></label>
          <button className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Show</button>
        </form>
      )}
    </>
  );
}
