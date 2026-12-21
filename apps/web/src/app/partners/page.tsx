import Link from 'next/link';
import { apiCall, getPlayer } from '@/lib/auth';
import { formatUsd } from '@betpro/shared';
import { PartnerForm } from './partner-form';

export const metadata = {
  title: 'Become a Partner',
  description: 'Partner with BetProStar: investors, business partners, advertisers and agent networks can send us a request and our team will contact them.',
  alternates: { canonical: '/partners' },
};

const WAYS = [
  { icon: '💼', title: 'Investors', text: 'Interested in investing in BetProStar as a business? Tell us about yourself and we will arrange a meeting.' },
  { icon: '🤝', title: 'Business partners', text: 'Payment companies, sports media, technology and other businesses that want to work with us.' },
  { icon: '📣', title: 'Advertising & sponsorship', text: 'Promote your brand to our players, or sponsor teams and events with us.' },
  { icon: '🏪', title: 'Agent networks & shops', text: 'Run shops or a team of agents? Talk to us about a bigger agent partnership.' },
];

interface PartnerPackage {
  id: number;
  name: string;
  description: string | null;
  investmentCents: number;
  ownershipBp: number;
  capitalReturnable: boolean;
  maxDailyEarningsCents: number | null;
  durationDays: number | null;
}
const pct = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;

export default async function PartnersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [player, list, sp] = await Promise.all([getPlayer(), apiCall<{ data: PartnerPackage[] }>('/partner-packages'), searchParams]);
  const packages = list.ok ? list.data.data : [];
  const chosen = packages.find((p) => String(p.id) === sp.package);
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 lg:px-0">
      <h1 className="text-2xl font-black sm:text-3xl">Become a partner</h1>
      <p className="mt-2 text-muted">Grow with BetProStar. Fill in the form and our team will contact you personally.</p>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {WAYS.map((w) => (
          <div key={w.title} className="rounded-xl border border-line bg-white p-4 dark:bg-white/5">
            <p className="text-2xl" aria-hidden>{w.icon}</p>
            <h2 className="mt-1 font-bold">{w.title}</h2>
            <p className="mt-1 text-sm text-muted">{w.text}</p>
          </div>
        ))}
      </div>

      {packages.length > 0 && (
        <section className="mt-6" aria-labelledby="packages-title">
          <h2 id="packages-title" className="text-lg font-bold">Partnership packages</h2>
          <p className="mt-1 text-sm text-muted">Partners earn a share of BetProStar’s real net profit each month. A month with a loss earns nothing.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {packages.map((p) => (
              <div key={p.id} className={`flex flex-col rounded-xl border bg-white p-4 dark:bg-white/5 ${chosen?.id === p.id ? 'border-brand-600 ring-2 ring-brand-600' : 'border-line'}`} data-testid="partner-package">
                <h3 className="text-lg font-black">{p.name}</h3>
                {p.description && <p className="mt-1 text-sm text-muted">{p.description}</p>}
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
                  <dt className="text-muted">Investment</dt><dd className="text-right font-bold">{formatUsd(p.investmentCents)}</dd>
                  <dt className="text-muted">Share of net profit</dt><dd className="text-right font-bold">{pct(p.ownershipBp)}</dd>
                  <dt className="text-muted">Earning period</dt><dd className="text-right font-bold">{p.durationDays ? `${p.durationDays} days` : 'No end date'}</dd>
                  <dt className="text-muted">Investment back</dt><dd className="text-right font-bold">{p.capitalReturnable ? 'Yes' : 'No'}</dd>
                  {p.maxDailyEarningsCents != null && (<><dt className="text-muted">Most per day</dt><dd className="text-right font-bold">{formatUsd(p.maxDailyEarningsCents)}</dd></>)}
                </dl>
                <Link href={`/partners?package=${p.id}#request`} className="mt-4 rounded-lg bg-brand-600 px-4 py-2 text-center text-sm font-bold text-white" scroll={false}>
                  Request this package
                </Link>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950" data-testid="partner-note">
        <p className="font-bold">Please read</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>This form is only a request to talk. You do not pay anything on the website and no money is taken here.</li>
          <li>BetProStar does not promise any fixed profit or daily return. Partners share the real net profit, so a month with a loss earns nothing, and you could lose money.</li>
          <li>Any investment or partnership, packages included, is only agreed in person, in a written agreement signed with the owner. When your earning period ends, you subscribe again to keep earning.</li>
          <li>Never send money to anyone claiming to sell “BetProStar shares”. If someone asks, report it to <Link href="/chat/support" className="font-semibold underline">Support</Link>.</li>
        </ul>
      </div>

      <section id="request" className="mt-6 scroll-mt-20 rounded-xl border border-line bg-white p-4 sm:p-6 dark:bg-white/5">
        <h2 className="mb-4 text-lg font-bold">Send us your request</h2>
        {chosen && !player && (
          <p className="mb-3 text-sm text-muted">
            <Link href={`/login?next=${encodeURIComponent(`/partners?package=${chosen.id}#request`)}`} className="font-semibold text-brand-700 underline">Log in</Link> first, so your partner dashboard is ready on your account.
          </p>
        )}
        <PartnerForm key={chosen?.id ?? 'none'} name={player?.fullName ?? undefined} phone={player?.phone ?? undefined} pkg={chosen ? { id: chosen.id, name: chosen.name } : undefined} />
      </section>
      <p className="mt-4 text-xs text-muted">Only adults aged 18 or over. We use your details only to contact you about this request (see our <Link href="/privacy" className="underline">Privacy policy</Link>).</p>
    </div>
  );
}
