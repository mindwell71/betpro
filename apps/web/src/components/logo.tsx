import Link from 'next/link';
import { Zap } from 'lucide-react';

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2" aria-label="BetPro home">
      <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-navy-900 shadow-md shadow-brand-500/30">
        <Zap className="size-5 fill-amber-300 text-amber-300" aria-hidden />
      </span>
      <span className="text-2xl font-black tracking-tight">
        <span className="text-navy-900">Bet</span>
        <span className="text-brand-600">Pro</span>
      </span>
    </Link>
  );
}
