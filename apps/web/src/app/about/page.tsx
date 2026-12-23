import Link from 'next/link';
import { jsonLd, SITE_DESCRIPTION, SITE_NAME, SITE_URL } from '@/lib/site';

const TITLE = 'About Us – Online Sports Betting in Zimbabwe';
const DESCRIPTION =
  'About BetProStar: online sports betting with live odds on football and more, Zoom Football and Virtual Soccer, cash out, free bets, and EcoCash deposits. 18+ only.';

export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/about' },
  openGraph: { url: '/about', title: `About ${SITE_NAME}`, description: DESCRIPTION, type: 'website' },
};

const FAQ: { q: string; a: string }[] = [
  { q: 'What is BetProStar?', a: 'BetProStar is an online sports betting website. You can bet before matches and live during matches on football and other sports, and play Zoom Football and Virtual Soccer around the clock.' },
  { q: 'How do I deposit and withdraw?', a: 'Deposit with EcoCash (approve the prompt on your phone), InnBucks or card on the Deposit page, or pay cash through an agent. Online payments are processed by Dischub and added to your balance as soon as they are confirmed. Withdrawals are requested from your wallet, checked by our team and paid with no fee.' },
  { q: 'Who can bet on BetProStar?', a: 'Only adults aged 18 or over. Please bet responsibly and only with money you can afford to lose.' },
  { q: 'How are bets settled?', a: 'Tickets are settled automatically from official match results, usually a few minutes after the final whistle. Winnings go straight to your balance.' },
  { q: 'How do I get help?', a: 'Use Support in the menu: our assistant answers straight away, and our team takes over whenever you need a person.' },
];

const FEATURES: { icon: string; title: string; text: string }[] = [
  { icon: '⚽', title: 'Sports betting', text: 'Pre-match and live odds on football leagues from around the world, plus other sports, with match result, goals, both teams to score, handicaps, corners, cards and many more markets.' },
  { icon: '🔴', title: 'Live betting & match tracker', text: 'Bet while the match is on, follow the score, events and statistics on the live match tracker, and cash out open tickets when an offer is shown.' },
  { icon: '⚡', title: 'Zoom Football & Virtual Soccer', text: 'Five virtual leagues of 20 teams each play non-stop, 24 hours a day, with full league tables, live match view and instant settlement.' },
  { icon: '🎁', title: 'Promotions & free bets', text: 'Deposit rewards, free bets you choose on your bet slip, and promotions to claim on the Promotions page.' },
  { icon: '📱', title: 'Fast mobile payments', text: 'Deposit with EcoCash, InnBucks, card or cash through an agent. Withdrawals go to your EcoCash.' },
  { icon: '🤝', title: 'Agent programme', text: 'Any player can become an agent, share a personal link and earn commission on the customers they bring.' },
];

export default function AboutPage() {
  const data = [
    {
      '@context': 'https://schema.org',
      '@type': 'AboutPage',
      name: `About ${SITE_NAME}`,
      url: `${SITE_URL}/about`,
      description: DESCRIPTION,
      inLanguage: 'en',
      about: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL, logo: `${SITE_URL}/icons/icon-512.png`, description: SITE_DESCRIPTION },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: FAQ.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
        { '@type': 'ListItem', position: 2, name: 'About us', item: `${SITE_URL}/about` },
      ],
    },
  ];
  return (
    <article className="space-y-6 px-4 pt-6 lg:px-0 lg:pt-0">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(data) }} />
      <header className="rounded-3xl bg-navy-900 p-6 text-white sm:p-10">
        <p className="text-sm font-semibold uppercase tracking-wide text-white/60">About us</p>
        <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{SITE_NAME}: online sports betting made simple</h1>
        <p className="mt-3 max-w-2xl text-white/80">
          {SITE_NAME} is an online betting website for football fans and sports lovers. We offer pre-match and live odds, Zoom Football and Virtual Soccer that never stop, cash out, free bets and fast mobile-money payments, all in one place, on your phone or computer.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link href="/register" className="rounded-xl bg-brand-600 px-5 py-3 font-bold text-white hover:bg-brand-700">Join {SITE_NAME}</Link>
          <Link href="/live" className="rounded-xl bg-white/10 px-5 py-3 font-bold text-white hover:bg-white/20">See live matches</Link>
        </div>
      </header>

      <section aria-labelledby="what-we-offer">
        <h2 id="what-we-offer" className="mb-3 text-xl font-bold">What we offer</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {FEATURES.map((f) => (
            <li key={f.title} className="rounded-2xl bg-white p-4 ring-1 ring-line">
              <p className="font-bold"><span aria-hidden className="mr-2">{f.icon}</span>{f.title}</p>
              <p className="mt-1 text-sm text-muted">{f.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="our-promise" className="rounded-2xl bg-white p-5 ring-1 ring-line">
        <h2 id="our-promise" className="text-xl font-bold">Our promise</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
          <li>Fair, automatic settlement from official results, with clear <Link href="/rules" className="font-semibold text-brand-600 hover:underline">betting rules</Link>.</li>
          <li>Your money kept safe in your wallet, with every movement recorded.</li>
          <li>Free withdrawals to your mobile money account.</li>
          <li>Responsible gambling first: adults 18+ only. Read our <Link href="/responsible-gambling" className="font-semibold text-brand-600 hover:underline">responsible gambling</Link> page.</li>
          <li>Your personal details protected, as explained in our <Link href="/privacy" className="font-semibold text-brand-600 hover:underline">privacy policy</Link>.</li>
        </ul>
      </section>

      <section aria-labelledby="faq">
        <h2 id="faq" className="mb-3 text-xl font-bold">Frequently asked questions</h2>
        <div className="divide-y divide-line overflow-hidden rounded-2xl bg-white ring-1 ring-line">
          {FAQ.map((f) => (
            <details key={f.q} className="group px-4 py-3">
              <summary className="cursor-pointer font-semibold">{f.q}</summary>
              <p className="mt-1 text-sm text-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <p className="flex items-center gap-2 text-sm text-muted">
        <span className="grid size-7 shrink-0 place-items-center rounded-full border-2 border-red-500 text-[10px] font-black text-red-600">18+</span>
        Gambling can be addictive. Play responsibly. Only adults aged 18 or over may bet.
      </p>
    </article>
  );
}
