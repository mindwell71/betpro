import Link from 'next/link';
import { PERIOD_LABELS, type PeriodPreset } from '@betpro/shared';

const ORDER: PeriodPreset[] = ['yesterday', 'today', 'this_month', 'this_year', 'all_time', 'custom'];

export function PeriodPicker({ active, from, to, basePath }: { active: PeriodPreset; from?: string; to?: string; basePath: string }) {
  return (
    <div className="space-y-2">
      <nav className="flex flex-wrap gap-1.5" aria-label="Period">
        {ORDER.map((p) => (
          <Link
            key={p}
            href={p === 'custom' ? `${basePath}?period=custom` : `${basePath}?period=${p}`}
            scroll={false}
            aria-current={p === active ? 'page' : undefined}
            className={`shrink-0 rounded-xl px-3.5 py-1.5 text-sm font-semibold ${p === active ? 'bg-brand-600 text-white shadow-sm shadow-brand-600/30' : 'bg-white text-ink ring-1 ring-line hover:bg-brand-50'}`}
          >
            {PERIOD_LABELS[p]}
          </Link>
        ))}
      </nav>
      {active === 'custom' && (
        <form action={basePath} className="flex flex-wrap items-end gap-2 rounded-2xl bg-white p-3 ring-1 ring-line">
          <input type="hidden" name="period" value="custom" />
          <label className="text-xs font-semibold text-muted">
            From
            <input type="date" name="from" defaultValue={from} required className="mt-1 block rounded-lg border border-line px-2 py-1.5 text-sm text-ink" />
          </label>
          <label className="text-xs font-semibold text-muted">
            To
            <input type="date" name="to" defaultValue={to} required className="mt-1 block rounded-lg border border-line px-2 py-1.5 text-sm text-ink" />
          </label>
          <button className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Show</button>
        </form>
      )}
    </div>
  );
}
