import { Eye } from 'lucide-react';
import { logoutAction } from '@/app/auth/actions';

/** Shown while staff look at a player's account from the admin panel (look-only). */
export function StaffViewBanner({ name, phone }: { name: string | null; phone: string }) {
  return (
    <div role="status" className="sticky top-0 z-[45] flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-amber-400 px-3 py-2 text-sm font-semibold text-[#0b1437]">
      <span className="flex items-center gap-1.5">
        <Eye className="size-4" aria-hidden /> Staff view: {name ?? 'Player'} ({phone}). Look-only: bets, deposits, withdrawals and messages are off.
      </span>
      <form action={logoutAction}>
        <button className="rounded-full bg-navy-900 px-3 py-0.5 text-xs font-bold text-white">Exit staff view</button>
      </form>
    </div>
  );
}
