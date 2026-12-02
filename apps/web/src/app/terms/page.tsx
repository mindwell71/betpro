import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'Terms and Conditions', description: 'The terms and conditions for using BetProStar.', alternates: { canonical: '/terms' }, openGraph: { url: '/terms', title: 'Terms and Conditions', description: 'The terms and conditions for using BetProStar.' } };
export default function TermsPage() {
  return (
    <InfoPage icon="📄" title="Terms & conditions">
      <p>Our full terms will be published here before accounts open.</p>
    </InfoPage>
  );
}
