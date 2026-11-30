import { redirect } from 'next/navigation';
import { CheckCircle2, LogOut, Phone, ShieldCheck } from 'lucide-react';
import { getPlayer } from '@/lib/auth';
import { logoutAction } from '../auth/actions';

export const metadata = { title: 'My account' };

export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const player = await getPlayer();
  if (!player) redirect('/login?next=/account');
  const sp = await searchParams;
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const since = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(player.createdAt));
  return (
    <div className="space-y-4 px-4 pt-5 lg:px-0 lg:pt-0">
      {sp.welcome && <p role="status" className="flex items-center gap-2 rounded-2xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-800"><CheckCircle2 className="size-5" /> Your phone is verified. Welcome to BetPro!</p>}
      {sp.reset && <p role="status" className="flex items-center gap-2 rounded-2xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-800"><CheckCircle2 className="size-5" /> Your password was changed. Other devices were signed out.</p>}
      <div className="rounded-3xl border border-line bg-white p-5">
        <h1 className="text-2xl font-bold">My account</h1>
        <ul className="mt-4 space-y-3 text-sm">
          <li className="flex items-center gap-3"><Phone className="size-5 text-muted" /><span className="flex-1">Phone</span><span className="font-semibold">{player.phone}</span></li>
          <li className="flex items-center gap-3"><ShieldCheck className="size-5 text-green-600" /><span className="flex-1">Verification</span><span className="font-semibold text-green-700">Phone verified</span></li>
          <li className="flex items-center gap-3"><span className="w-5 text-center" aria-hidden>🌍</span><span className="flex-1">Country</span><span className="font-semibold">{names.of(player.countryCode) ?? player.countryCode}</span></li>
          <li className="flex items-center gap-3"><span className="w-5 text-center" aria-hidden>📅</span><span className="flex-1">Member since</span><span className="font-semibold">{since}</span></li>
        </ul>
      </div>
      <div className="rounded-3xl border border-dashed border-line bg-white p-5 text-sm text-muted">
        <p className="font-semibold text-ink">Wallet and deposits are coming next</p>
        <p className="mt-1">You will be able to add money and place bets once payments are connected.</p>
      </div>
      <form action={logoutAction}>
        <button className="flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-white py-3 font-semibold hover:bg-surface"><LogOut className="size-5" /> Log out</button>
      </form>
    </div>
  );
}
