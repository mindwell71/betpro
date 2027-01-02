import Link from 'next/link';

/** Our own Aviator game's tile (it is not from the casino provider, so it has its own picture). */
export function OwnAviatorCard({ name }: { name: string }) {
  return (
    <li className="overflow-hidden rounded-xl bg-[#13245e] ring-2 ring-[#4ade80]" data-testid="own-aviator">
      <div className="relative aspect-[4/3] bg-gradient-to-br from-[#b91c1c] via-[#7f1d1d] to-[#0a1640]">
        <Link href={`/casino/play/BPS-aviator?name=${encodeURIComponent(name)}`} aria-label={`Play ${name}`} className="block size-full">
          <svg viewBox="0 0 120 90" className="size-full" aria-hidden>
            <path d="M0 88 C40 86 70 72 92 46 C102 34 110 22 120 14 V90 H0 Z" fill="#ef4444" fillOpacity="0.35" />
            <path d="M0 88 C40 86 70 72 92 46 C102 34 110 22 120 14" fill="none" stroke="#fecaca" strokeWidth="2" />
            <g transform="translate(86 20) rotate(-28)">
              <path d="M0 6 L26 2 L30 6 L26 10 Z" fill="#fff" />
              <path d="M10 6 L4 -8 L9 -8 L18 5 Z M10 6 L4 20 L9 20 L18 7 Z" fill="#fff" />
              <path d="M0 6 L-4 0 L-1 0 L4 5 Z M0 6 L-4 12 L-1 12 L4 7 Z" fill="#fff" />
            </g>
            {/* Below the NEW badge, so the name is never covered. */}
            <text x="8" y="50" fill="#fff" fontSize={Math.max(7, Math.min(12, 170 / Math.max(1, name.length)))} fontWeight="900" fontStyle="italic">{name.toUpperCase()}</text>
          </svg>
        </Link>
        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-md bg-[#15803d] px-1.5 py-0.5 text-[11px] font-black uppercase text-white">New</span>
      </div>
      <div className="px-2 py-1.5">
        <p className="truncate text-[14px] font-semibold">{name}</p>
        <p className="truncate text-[11px] text-white/70">BetProStar</p>
      </div>
    </li>
  );
}
