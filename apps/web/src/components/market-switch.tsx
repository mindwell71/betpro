import Link from 'next/link';
import type { ListMarket } from '@betpro/shared';

export const MARKET_BUTTONS: { key: ListMarket; label: string; title: string }[] = [
  { key: '1x2', label: '1X2', title: 'Match result' },
  { key: 'over_under_2_5', label: 'Over/Under 2.5', title: 'Total goals over or under 2.5' },
  { key: 'double_chance', label: 'Double chance', title: 'Double chance' },
  { key: 'btts', label: 'Both score', title: 'Both teams to score' },
];

export function parseListMarket(v: unknown): ListMarket {
  return MARKET_BUTTONS.some((m) => m.key === v) ? (v as ListMarket) : '1x2';
}

/** Quick buttons that switch the prices shown in the match list to another popular market. */
export function MarketSwitch({ active, href }: { active: ListMarket; href: (market: ListMarket) => string }) {
  return (
    <nav aria-label="Market shown" className="no-scrollbar flex gap-2 overflow-x-auto px-4 lg:px-0">
      {MARKET_BUTTONS.map((m) => {
        const on = m.key === active;
        return (
          <Link
            key={m.key}
            href={href(m.key)}
            scroll={false}
            title={m.title}
            aria-current={on ? 'true' : undefined}
            className={`shrink-0 rounded-xl px-4 py-2 text-sm font-bold transition ${on ? 'bg-brand-600 text-white shadow-md shadow-brand-600/30' : 'bg-white text-brand-600 ring-1 ring-line hover:bg-brand-50'}`}
          >
            {m.label}
          </Link>
        );
      })}
    </nav>
  );
}
