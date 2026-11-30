import Link from 'next/link';

/** Brand mark: a bold capital "B" badge. Shared by the header and the favicon design. */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className="shrink-0 drop-shadow-md">
      <defs>
        <linearGradient id="bp-mark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2563eb" />
          <stop offset="1" stopColor="#0b1437" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#bp-mark)" />
      {/* Capital B drawn as a path so it looks the same on every device. */}
      <path
        fill="#fff"
        d="M19 12h16.5C44 12 49 16.4 49 23c0 4-2 7.1-5.4 8.6C48 33 51 36.7 51 41.6 51 48.7 45.6 53 36.6 53H19zm10 8v8.6h5.6c3.2 0 5-1.6 5-4.3S37.8 20 34.6 20zm0 16v9h6.4c3.4 0 5.4-1.7 5.4-4.5S38.4 36 35 36z"
      />
      <circle cx="51" cy="13" r="5" fill="#22c55e" />
    </svg>
  );
}

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2" aria-label="BetPro home">
      <LogoMark />
      <span className="flex items-start">
        <span className="text-xl font-black leading-none tracking-tight text-navy-900">Bet</span>
        {/* "PRO" floats above the baseline. */}
        <span className="ml-0.5 -translate-y-1.5 rounded-md bg-green-500 px-1.5 py-0.5 text-[10px] font-black leading-none tracking-wider text-white shadow-sm shadow-green-600/40">
          PRO
        </span>
      </span>
    </Link>
  );
}
