'use client';

import { useState } from 'react';
import { formatUsd } from '@/lib/money';

/** Single-series bar chart: sportsbook profit per day/month. Loss periods drop below the zero line. */
export function ProfitChart({ rows, unit }: { rows: { bucket: string; sportsbookProfitCents: number }[]; unit: 'day' | 'month' }) {
  const [hover, setHover] = useState<number | null>(null);
  if (rows.length === 0) return <p className="py-10 text-center text-sm text-muted">No betting activity in this period.</p>;
  const W = 640;
  const H = 180;
  const pad = { top: 12, bottom: 22, left: 4, right: 4 };
  const max = Math.max(0, ...rows.map((r) => r.sportsbookProfitCents));
  const min = Math.min(0, ...rows.map((r) => r.sportsbookProfitCents));
  const range = max - min || 1;
  const y = (v: number) => pad.top + ((max - v) / range) * (H - pad.top - pad.bottom);
  const zero = y(0);
  const slot = (W - pad.left - pad.right) / rows.length;
  const bw = Math.max(2, Math.min(28, slot - 2));
  const label = (b: string) => (unit === 'day' ? b.slice(5) : b);
  const every = Math.ceil(rows.length / 8);
  const h = hover !== null ? rows[hover] : null;
  return (
    <div className="relative">
      <p className="mb-1 h-5 text-sm" aria-live="polite">
        {h ? (
          <>
            <span className="text-muted">{h.bucket}: </span>
            <b className="tabular-nums">{formatUsd(h.sportsbookProfitCents)}</b>
          </>
        ) : (
          <span className="text-muted">Hover a bar to see its value</span>
        )}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Sportsbook profit by period">
        <line x1={pad.left} x2={W - pad.right} y1={zero} y2={zero} stroke="currentColor" className="text-line" strokeWidth={1} />
        {rows.map((r, i) => {
          const x = pad.left + i * slot + (slot - bw) / 2;
          const v = r.sportsbookProfitCents;
          const top = v >= 0 ? y(v) : zero;
          const height = Math.max(1, Math.abs(y(v) - zero));
          return (
            <g key={r.bucket} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              {/* Hit target taller than the bar */}
              <rect x={pad.left + i * slot} y={pad.top} width={slot} height={H - pad.top - pad.bottom} fill="transparent" />
              <rect x={x} y={top} width={bw} height={height} rx={Math.min(4, bw / 2)} className={v >= 0 ? 'fill-brand-600' : 'fill-red-500'} opacity={hover === null || hover === i ? 1 : 0.45} />
              {i % every === 0 && (
                <text x={pad.left + i * slot + slot / 2} y={H - 6} textAnchor="middle" className="fill-muted text-[10px]">{label(r.bucket)}</text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
