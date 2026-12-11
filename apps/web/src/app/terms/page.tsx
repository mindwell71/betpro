import Link from 'next/link';
import { LegalPage, type LegalSection } from '@/components/legal-page';

const DESCRIPTION = 'The terms for using BetProStar: accounts, deposits and withdrawals, betting rules, refunds, bonuses, agents and responsible gambling.';
export const metadata = { title: 'Terms and Conditions', description: DESCRIPTION, alternates: { canonical: '/terms' }, openGraph: { url: '/terms', title: 'Terms and Conditions', description: DESCRIPTION } };

const sections: LegalSection[] = [
  {
    id: 'about',
    title: 'About BetProStar',
    body: (
      <>
        <p>BetProStar (www.betprostar.com) is an online sports betting and gaming platform, operated by a business based in India, with a Curaçao licence/reference number TUD5374YD.</p>
        <p>These terms cover your use of the site: betting, games, your account, deposits, withdrawals, bonuses and promotions. By registering or using BetProStar you agree to them.</p>
      </>
    ),
  },
  {
    id: 'eligibility',
    title: 'Who can play',
    body: (
      <ul>
        <li>You must be 18 or over, or older if the law where you live says so. Underage gambling is not allowed.</li>
        <li>Online betting must be legal where you are. Checking your local law is your responsibility.</li>
        <li>We may block access from countries where our services are not allowed.</li>
      </ul>
    ),
  },
  {
    id: 'account',
    title: 'Your account and wallets',
    body: (
      <>
        <ul>
          <li>One personal account per person. Your details must be correct and your login kept private.</li>
          <li>Accounts cannot be shared, sold or transferred. You are responsible for what happens on your account.</li>
          <li>We may ask for more information to confirm the account is yours.</li>
        </ul>
        <p>
          Your account can have a <strong>main balance</strong> (deposits and winnings) and a <strong>bonus balance</strong> (promotional money and its winnings, which follow the promotion&rsquo;s conditions). Both, and your transaction history, are shown in your account.
        </p>
      </>
    ),
  },
  {
    id: 'money',
    title: 'Deposits and withdrawals',
    body: (
      <ul>
        <li>Deposits use the payment methods shown on the site, from payment accounts you are allowed to use, and must be confirmed before you can bet. Limits may apply.</li>
        <li>Withdrawals go through the supported methods, to details you give correctly, and may need checks first. Extra security checks can delay them.</li>
        <li>
          <strong>Withdrawals are free: the fee is 0%.</strong>
        </li>
        <li>Bonus money itself cannot be withdrawn; winnings from bonus tickets go to your main balance and can be withdrawn.</li>
        <li>Stolen payment methods and fraudulent transactions are forbidden. We may look into suspicious deposits or withdrawals.</li>
      </ul>
    ),
  },
  {
    id: 'betting',
    title: 'Sports betting rules',
    body: (
      <>
        <ul>
          <li>A bet is valid only once our system accepts it. Check your picks and odds before you confirm: accepted bets normally cannot be cancelled or changed.</li>
          <li>One normal selection per match on a ticket. To bet on several markets of the same match, use the COMBINED feature.</li>
          <li>Live odds change with the game, and markets may be suspended when needed.</li>
          <li>
            <strong>Live football: every option locks from the 75th minute.</strong> Markets may be suspended earlier for fairness or risk reasons.
          </li>
          <li>Bets affected by a technical error or an irregular market may be rejected.</li>
        </ul>
        <p>
          Full details are in our <Link href="/rules" className="font-semibold text-brand-600 hover:underline">Betting rules</Link>.
        </p>
      </>
    ),
  },
  {
    id: 'combined',
    title: 'Combined odds',
    body: (
      <p>You can put selections from different matches on one ticket. For several selections from the same match, use the COMBINED feature (two or more where offered). Combined selections are settled by the rules of their markets.</p>
    ),
  },
  {
    id: 'postponed',
    title: 'Postponed and abandoned matches',
    body: (
      <>
        <p>
          <strong>Two-hour rule.</strong> If a match has not started (or restarted) within two hours, that selection is removed from your ticket and the rest is recalculated at its own odds.
        </p>
        <ul>
          <li>
            <strong>If the remaining selections win, 40% is taken off the winnings</strong> under this postponement rule.
          </li>
          <li>If no selections are left, the ticket is settled as void and the stake returned.</li>
          <li>Abandoned matches follow the settlement rules of their sport.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'refund',
    title: 'One losing match refund',
    body: (
      <>
        <p>A multiple-match ticket can get a special refund when <strong>exactly one match loses</strong> and the <strong>total odds are above 25.00</strong>.</p>
        <p className="rounded-xl bg-surface px-3 py-2 font-semibold">Refund = (total odds ÷ 25) ÷ odds of the losing match</p>
        <p>The result is the refund amount itself; it is <strong>not</strong> multiplied by your stake. Refunds are checked before they are paid, and the limits shown in our Betting rules apply.</p>
      </>
    ),
  },
  {
    id: 'games',
    title: 'Casino and Aviator',
    body: (
      <p>Each game has its own rules, and results come from the game system. Winnings are never guaranteed. Check your stake before you play. Interruptions and technical errors are investigated from the system records, following the game provider&rsquo;s settlement rules.</p>
    ),
  },
  {
    id: 'bonuses',
    title: 'Bonuses and promotions',
    body: (
      <>
        <p>We may offer deposit bonuses, free bets, Aviator spins or bets, casino promotions, rewards and promo codes. For each:</p>
        <ul>
          <li>minimum odds and selection rules may apply, shown with the offer;</li>
          <li>bonus money cannot be withdrawn directly; there are no wagering requirements, and its winnings go straight to your main balance;</li>
          <li>it may expire;</li>
          <li>abuse, multiple accounts and fraudulent claims are forbidden and can cost you the promotion.</li>
        </ul>
        <p>We may change or end promotions, within the law and each offer&rsquo;s published conditions.</p>
      </>
    ),
  },
  {
    id: 'agents',
    title: 'Agent programme',
    body: (
      <p>Agents need our approval and must follow our payment and operating procedures. Commission follows each agent&rsquo;s agreement, and agent withdrawals follow the announced schedule. Agents must never manipulate customer accounts; fraud can lead to suspension or closure of the agent account.</p>
    ),
  },
  {
    id: 'errors',
    title: 'Mistakes in odds or settlement',
    body: (
      <p>We may investigate wrong odds, wrong match information, duplicate transactions, wrong settlements, technical faults and payment errors. When an error is confirmed, we may correct the transaction or settlement, within the law and our published betting rules, and tell you where appropriate.</p>
    ),
  },
  {
    id: 'suspension',
    title: 'Account suspension',
    body: (
      <p>We may restrict or suspend an account where there is reasonable evidence of fraud, payment manipulation, multiple accounts, unauthorised access, bonus abuse, false identity, illegal activity or breaking these terms. Any hold on customer money is handled as the law and regulations require.</p>
    ),
  },
  {
    id: 'responsible',
    title: 'Responsible gambling',
    body: (
      <>
        <p>Bet only what you can afford to lose, don&rsquo;t chase losses, set yourself limits, take breaks, and don&rsquo;t gamble under money or emotional pressure. Get help if it becomes hard to control.</p>
        <p>
          You can ask our support for deposit or betting limits, a cooling-off period or self-exclusion. More on our{' '}
          <Link href="/responsible-gambling" className="font-semibold text-brand-600 hover:underline">Responsible gambling</Link> page.
        </p>
      </>
    ),
  },
  {
    id: 'privacy',
    title: 'Privacy',
    body: (
      <p>
        We use your personal information for your account, payments, security and fraud prevention, support and the law, as explained in our{' '}
        <Link href="/privacy" className="font-semibold text-brand-600 hover:underline">Privacy policy</Link>.
      </p>
    ),
  },
  {
    id: 'complaints',
    title: 'Complaints',
    body: (
      <p>
        Contact our official support with your account details, ticket ID or transaction reference and anything that helps. We investigate using our account, payment and betting records. You keep any right you have to take a dispute to the competent authority.
      </p>
    ),
  },
  {
    id: 'liability',
    title: 'Limits of our responsibility',
    body: (
      <p>We work to keep the service reliable, but interruptions can happen (internet problems, payment or game provider failures, maintenance, events outside our control). Nothing here removes liability that the law does not allow us to remove.</p>
    ),
  },
  {
    id: 'changes',
    title: 'Changes and applicable law',
    body: (
      <>
        <p>We may update these terms. Important changes are announced on the site, and each version shows its effective date.</p>
        <p>These terms follow the laws and regulations that apply to the operator and its services. A Curaçao licence does not make gambling legal in every country, and we restrict our services where they are not allowed.</p>
      </>
    ),
  },
  {
    id: 'support',
    title: 'Support',
    body: (
      <p>
        For accounts, deposits, withdrawals, betting questions and disputes, use the official support channels on www.betprostar.com, including <Link href="/chat/support" className="font-semibold text-brand-600 hover:underline">Support chat</Link>.
      </p>
    ),
  },
];

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms and Conditions"
      effective="5 December 2026"
      intro={
        <p>
          A plain summary of the rules for using BetProStar. By creating an account and using our services you confirm you have read and understood them, and agree to follow our betting, gaming, payment and promotion rules.{' '}
          <strong>Bet smart. Play responsibly.</strong>
        </p>
      }
      sections={sections}
      related={[
        { href: '/rules', label: 'Betting rules' },
        { href: '/privacy', label: 'Privacy policy' },
        { href: '/responsible-gambling', label: 'Responsible gambling' },
      ]}
    />
  );
}
