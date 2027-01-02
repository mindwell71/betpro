import Link from 'next/link';

/** Our own Aviator's plane (the same picture the game flies: aviator/frontend/src/assets/plane.png). */
export const OWN_AVIATOR_PLANE = '/aviator/plane.png';

/** Our own Aviator game's tile (it is not from the casino provider, so it has its own picture). */
export function OwnAviatorCard({ name }: { name: string }) {
  return (
    <li className="overflow-hidden rounded-xl bg-[#13245e] ring-2 ring-[#4ade80]" data-testid="own-aviator">
      <div className="relative aspect-[4/3] bg-[radial-gradient(circle_at_30%_110%,#7f1d1d_0%,#1a0508_55%,#07070a_100%)]">
        <Link href={`/casino/play/BPS-aviator?name=${encodeURIComponent(name)}`} aria-label={`Play ${name}`} className="block size-full">
          {/* The glowing red flight curve, as in the game; the name sits below the NEW badge. */}
          <svg viewBox="0 0 120 90" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
            <path d="M0 90 C40 88 62 78 80 56 V90 Z" fill="#e11d48" fillOpacity="0.35" />
            <path d="M0 90 C40 88 62 78 80 56" fill="none" stroke="#fb1a52" strokeWidth="2.2" />
          </svg>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={OWN_AVIATOR_PLANE} alt="" data-testid="own-aviator-plane" className="absolute right-[3%] top-[26%] w-[58%] drop-shadow-[0_4px_10px_rgba(225,29,72,0.55)]" />
          <span className="absolute left-2 top-7 max-w-[70%] truncate text-[15px] font-black italic leading-none text-[#fb1a52] drop-shadow">{name}</span>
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
