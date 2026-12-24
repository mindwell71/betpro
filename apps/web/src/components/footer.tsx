import Link from 'next/link';

export function Footer() {
  return (
    <footer className="mx-4 mt-10 border-t border-line py-6 text-sm text-muted lg:mx-0">
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <Link href="/about" className="hover:text-ink">About us</Link>
        <Link href="/careers" className="hover:text-ink">Work at BetProStar</Link>
        <Link href="/responsible-gambling" className="hover:text-ink">Responsible gambling</Link>
        <Link href="/rules" className="hover:text-ink">Betting rules</Link>
        <Link href="/terms" className="hover:text-ink">Terms</Link>
        <Link href="/privacy" className="hover:text-ink">Privacy</Link>
      </div>
      <p className="mt-4 flex items-center gap-2">
        <span className="grid size-7 place-items-center rounded-full border-2 border-red-500 text-[10px] font-black text-red-600">18+</span>
        Gambling can be addictive. Play responsibly. Only adults aged 18 or over may bet.
      </p>
      <p className="mt-2">© {new Date().getFullYear()} BetProStar</p>
    </footer>
  );
}
