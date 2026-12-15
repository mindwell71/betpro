import Link from 'next/link';
import { getPlayer } from '@/lib/auth';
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

export default async function PartnersPage() {
  const player = await getPlayer();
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

      <div className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950" data-testid="partner-note">
        <p className="font-bold">Please read</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>This form is only a request to talk. You do not pay anything on the website and no money is taken here.</li>
          <li>BetProStar does not sell shares or investment plans to the public and does not promise any fixed profit or daily return.</li>
          <li>Any investment or partnership is only agreed in person, in a written agreement signed with the owner.</li>
          <li>Never send money to anyone claiming to sell “BetProStar shares”. If someone asks, report it to <Link href="/chat/support" className="font-semibold underline">Support</Link>.</li>
        </ul>
      </div>

      <section className="mt-6 rounded-xl border border-line bg-white p-4 sm:p-6 dark:bg-white/5">
        <h2 className="mb-4 text-lg font-bold">Send us your request</h2>
        <PartnerForm name={player?.fullName ?? undefined} phone={player?.phone ?? undefined} />
      </section>
      <p className="mt-4 text-xs text-muted">Only adults aged 18 or over. We use your details only to contact you about this request (see our <Link href="/privacy" className="underline">Privacy policy</Link>).</p>
    </div>
  );
}
