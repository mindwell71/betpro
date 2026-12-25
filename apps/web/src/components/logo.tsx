import Link from 'next/link';
import { StarMark } from './star-mark';

/** The star, then "BetProStar" on one line: "Bet" in blue, "ProStar" in green. */
export function Logo() {
  return (
    <Link href="/" className="flex shrink-0 items-center gap-1" aria-label="BetProStar home">
      <StarMark className="hidden size-7 shrink-0 min-[420px]:block sm:size-8" />
      <span className="whitespace-nowrap text-[15px] font-black leading-none tracking-tight min-[380px]:text-[17px] min-[440px]:text-[21px] sm:text-2xl">
        <span className="text-brand-600">Bet</span>
        <span className="text-go-600">ProStar</span>
      </span>
    </Link>
  );
}
