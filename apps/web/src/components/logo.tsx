import Link from 'next/link';
import { StarMark } from './star-mark';

/** The star, then "Bet" with a "PROSTAR" tag floating above the baseline. */
export function Logo() {
  return (
    <Link href="/" className="flex shrink-0 items-center gap-1" aria-label="BetProStar home">
      <StarMark className="size-7 shrink-0 sm:size-8" />
      <span className="flex items-start">
      <span className="text-[22px] font-black leading-none tracking-tight text-navy-900 sm:text-2xl">
        <span className="text-brand-600">B</span>et
      </span>
      <span className="ml-0.5 -translate-y-2 rounded-md bg-green-600 px-1 py-0.5 text-[8px] font-black leading-none tracking-wide text-white shadow-sm shadow-green-600/40 sm:px-1.5 sm:text-[10px] sm:tracking-wider">
        PROSTAR
      </span>
      </span>
    </Link>
  );
}
