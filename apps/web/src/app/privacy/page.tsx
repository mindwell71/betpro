import Link from 'next/link';
import { LegalPage, type LegalSection } from '@/components/legal-page';

const DESCRIPTION = 'What personal information BetProStar collects, why, who it is shared with, how long it is kept and your choices.';
export const metadata = { title: 'Privacy Policy', description: DESCRIPTION, alternates: { canonical: '/privacy' }, openGraph: { url: '/privacy', title: 'Privacy Policy', description: DESCRIPTION } };

const sections: LegalSection[] = [
  {
    id: 'who',
    title: 'Who we are',
    body: (
      <p>
        BetProStar (www.betprostar.com) is an online sports betting and gaming platform operated by a business based in India. We are responsible for the personal information described here. Questions go to our official support channels on the site.
      </p>
    ),
  },
  {
    id: 'collect',
    title: 'What we collect',
    body: (
      <>
        <p>
          <strong>What you give us</strong>
        </p>
        <ul>
          <li>Account details: your full name, mobile number, country and a password (stored only in scrambled, one-way form, never readable).</li>
          <li>Payment details: the mobile money number or payment method you use, and the name and number you give for withdrawals. Card details are entered with the payment provider, not stored by us.</li>
          <li>Messages and pictures you send in support or group chat, and anything you tell support.</li>
        </ul>
        <p>
          <strong>What we record when you use BetProStar</strong>
        </p>
        <ul>
          <li>Your bets, tickets, balances, deposits, withdrawals, bonuses and free bets.</li>
          <li>Security information: the IP address and device/browser type used to sign up, log in and make payments, and the one-time codes sent to your phone.</li>
          <li>If you came through an agent&rsquo;s link, which agent referred you.</li>
          <li>If you turn on notifications, the code your browser gives us to deliver them.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'why',
    title: 'Why we use it',
    body: (
      <ul>
        <li>To open and run your account, accept your bets and pay your winnings.</li>
        <li>To process deposits and withdrawals.</li>
        <li>To keep accounts safe: confirm it is you, spot fraud, multiple accounts, bonus abuse and stolen payment methods.</li>
        <li>To answer your support requests and complaints.</li>
        <li>To pay agents their commission on the customers they referred.</li>
        <li>To send messages you asked for (for example results, deposits, promotions) and the codes needed to log in.</li>
        <li>To meet our legal and regulatory duties, including age and responsible gambling checks.</li>
      </ul>
    ),
  },
  {
    id: 'share',
    title: 'Who we share it with',
    body: (
      <>
        <p>We never sell your personal information. We share only what is needed with:</p>
        <ul>
          <li>payment providers, to process your deposits and withdrawals;</li>
          <li>our SMS provider, to send codes and messages to your phone;</li>
          <li>game providers, when you play casino or Aviator games;</li>
          <li>the agent who referred you: your name, mobile number and activity totals (amount deposited, tickets played and won) needed for their commission, never your password or payment details;</li>
          <li>authorities, regulators or courts, when the law requires it or to prevent fraud.</li>
        </ul>
        <p>Our sports data provider receives no personal information about you.</p>
      </>
    ),
  },
  {
    id: 'cookies',
    title: 'Cookies and data on your device',
    body: (
      <>
        <p>We use only what the site needs to work. No advertising cookies.</p>
        <ul>
          <li>A login cookie that keeps you signed in, protected so other sites and scripts cannot read it.</li>
          <li>Your bet slip and a few display choices (such as dark or light mode), saved in your browser.</li>
          <li>An agent cookie for 30 days, when you open an agent&rsquo;s link, so the agent is credited if you join.</li>
        </ul>
        <p>Clearing your browser data removes them; you will need to log in again and your unsent bet slip is lost.</p>
      </>
    ),
  },
  {
    id: 'keep',
    title: 'How long we keep it',
    body: (
      <p>
        We keep your account information while your account is open, and afterwards for as long as the law requires us to keep betting and payment records, or as needed to settle disputes and prevent fraud. Chat pictures and messages may be removed earlier. When we no longer need information, we delete it or make it anonymous.
      </p>
    ),
  },
  {
    id: 'security',
    title: 'How we protect it',
    body: (
      <p>
        Connections to BetProStar are encrypted, passwords are stored only in one-way scrambled form, staff access is limited to what each role needs and recorded, and payment details are handled by the payment providers. No system is perfectly secure: keep your password private and tell us straight away if you think someone else has used your account.
      </p>
    ),
  },
  {
    id: 'rights',
    title: 'Your choices and rights',
    body: (
      <>
        <ul>
          <li>See and correct the information we hold about you.</li>
          <li>Ask us to delete it, where we are not required to keep it.</li>
          <li>Turn off notifications at any time in your browser or account.</li>
          <li>Ask for deposit or betting limits, a cooling-off period or self-exclusion.</li>
          <li>Complain to the competent authority if you are not satisfied with our answer.</li>
        </ul>
        <p>
          To use any of these, contact our <Link href="/chat/support" className="font-semibold text-brand-600 hover:underline">support</Link>. We may ask you to confirm it is you first.
        </p>
      </>
    ),
  },
  {
    id: 'children',
    title: 'Under 18s',
    body: <p>BetProStar is only for adults. We do not knowingly collect information from anyone under 18, and we close accounts we find belong to them.</p>,
  },
  {
    id: 'changes',
    title: 'Changes to this policy',
    body: <p>We may update this policy. Important changes are announced on the site, and the effective date at the top always shows the current version.</p>,
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      effective="5 December 2026"
      intro={<p>This policy explains, in plain words, what personal information BetProStar collects, why we use it, who we share it with, how long we keep it and the choices you have.</p>}
      sections={sections}
      related={[
        { href: '/terms', label: 'Terms and Conditions' },
        { href: '/responsible-gambling', label: 'Responsible gambling' },
      ]}
    />
  );
}
