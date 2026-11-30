import Link from 'next/link';
import type { Sport } from '@betpro/shared';
import { Logo } from './logo';
import { SideMenu } from './side-menu';

export function Header({ sports }: { sports: Sport[] }) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 lg:px-6">
        <SideMenu sports={sports} />
        <Logo />
        <nav className="ml-6 hidden items-center gap-1 text-sm font-semibold text-muted lg:flex" aria-label="Main">
          <Link href="/sports" className="rounded-lg px-3 py-2 hover:bg-surface hover:text-ink">Sports</Link>
          <Link href="/live" className="rounded-lg px-3 py-2 hover:bg-surface hover:text-ink">Live</Link>
          <Link href="/casino" className="rounded-lg px-3 py-2 hover:bg-surface hover:text-ink">Casino</Link>
          <Link href="/my-bets" className="rounded-lg px-3 py-2 hover:bg-surface hover:text-ink">My bets</Link>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Link href="/login" className="rounded-lg px-2.5 py-1.5 text-sm font-semibold text-ink hover:bg-surface">
            Log in
          </Link>
          <Link
            href="/register"
            className="rounded-lg bg-go-600 px-3.5 py-2 text-sm font-bold text-white shadow-sm shadow-go-600/30 hover:bg-go-700"
          >
            Register
          </Link>
        </div>
      </div>
    </header>
  );
}
