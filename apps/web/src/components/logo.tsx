import Link from 'next/link';

/** Text-only wordmark: "Bet" with a "PRO" tag floating above the baseline. */
export function Logo() {
  return (
    <Link href="/" className="flex items-start" aria-label="BetPro home">
      <span className="text-2xl font-black leading-none tracking-tight text-navy-900">
        <span className="text-brand-600">B</span>et
      </span>
      <span className="ml-0.5 -translate-y-2 rounded-md bg-green-500 px-1.5 py-0.5 text-[10px] font-black leading-none tracking-wider text-white shadow-sm shadow-green-600/40">
        PRO
      </span>
    </Link>
  );
}
