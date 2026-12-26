import { redirect } from 'next/navigation';
import Link from 'next/link';
import { BarChart3, CheckCircle2, ChevronRight, LogOut, Phone, ShieldCheck, UserRound } from 'lucide-react';
import { getPlayer } from '@/lib/auth';
import { logoutAction } from '../auth/actions';
import { AppControls } from '@/components/app/app-controls';
import { DownloadAppButton } from '@/components/app/download-app';
import { PRIVATE_PAGE } from '@/lib/site';

export const metadata = { title: 'My account', robots: PRIVATE_PAGE };

export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const player = await getPlayer();
  if (!player) redirect('/login?next=/account');
  const sp = await searchParams;
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const since = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(player.createdAt));
  return (
    <div className="space-y-4 px-4 pt-5 lg:px-0 lg:pt-0">
      {sp.welcome && <p role="status" className="flex items-center gap-2 rounded-2xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-800"><CheckCircle2 className="size-5" /> Your account is ready. Welcome to BetProStar!</p>}
      {player.frozen && (
        <p role="alert" className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 ring-1 ring-amber-200">
          Your account is under review, so betting, withdrawals and promotions are paused. Please contact support.
        </p>
      )}
      {sp.reset && <p role="status" className="flex items-center gap-2 rounded-2xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-800"><CheckCircle2 className="size-5" /> Your password was changed. Other devices were signed out.</p>}
      <div className="rounded-3xl border border-line bg-white p-5">
        <h1 className="text-2xl font-bold">My account</h1>
        <ul className="mt-4 space-y-3 text-sm">
          {player.fullName && <li className="flex items-center gap-3"><UserRound className="size-5 text-muted" /><span className="flex-1">Name</span><span className="font-semibold">{player.fullName}</span></li>}
          <li className="flex items-center gap-3"><Phone className="size-5 text-muted" /><span className="flex-1">Phone</span><span className="font-semibold">{player.phone}</span></li>
          <li className="flex items-center gap-3"><ShieldCheck className="size-5 text-green-600" /><span className="flex-1">Verification</span><span className="font-semibold text-green-700">Phone verified</span></li>
          <li className="flex items-center gap-3"><span className="w-5 text-center" aria-hidden>🌍</span><span className="flex-1">Country</span><span className="font-semibold">{names.of(player.countryCode) ?? player.countryCode}</span></li>
          <li className="flex items-center gap-3"><span className="w-5 text-center" aria-hidden>📅</span><span className="flex-1">Member since</span><span className="font-semibold">{since}</span></li>
        </ul>
      </div>
      <DownloadAppButton />
      {!player.isAgent && (
        <Link href="/agent/apply" className="flex items-center gap-3 rounded-3xl border border-line bg-white p-5 hover:bg-surface">
          <BarChart3 className="size-6 text-go-600" aria-hidden />
          <span className="flex-1">
            <span className="block font-bold">Become an agent</span>
            <span className="block text-sm text-muted">Invite players and earn commission. Approved at once.</span>
          </span>
          <ChevronRight className="size-5" aria-hidden />
        </Link>
      )}
      {player.isAgent && (
        <Link href="/agent" className="flex items-center gap-3 rounded-3xl bg-navy-900 p-5 text-white hover:bg-navy-800">
          <BarChart3 className="size-6 text-green-400" aria-hidden />
          <span className="flex-1">
            <span className="block font-bold">Agent dashboard</span>
            <span className="block text-sm text-white/70">Your link, customers and commission</span>
          </span>
          <ChevronRight className="size-5" aria-hidden />
        </Link>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Link href="/wallet" className="rounded-2xl border border-line bg-white p-4 font-semibold hover:bg-surface">💰 Wallet</Link>
        <Link href="/my-bets" className="rounded-2xl border border-line bg-white p-4 font-semibold hover:bg-surface">🎟️ My bets</Link>
      </div>
      <AppControls signedIn />
      <form action={logoutAction}>
        <button className="flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-white py-3 font-semibold hover:bg-surface"><LogOut className="size-5" /> Log out</button>
      </form>
    </div>
  );
}
