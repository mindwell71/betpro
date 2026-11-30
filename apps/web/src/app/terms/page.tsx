import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'Terms' };
export default function TermsPage() {
  return (
    <InfoPage icon="📄" title="Terms & conditions">
      <p>Our full terms will be published here before accounts open.</p>
    </InfoPage>
  );
}
