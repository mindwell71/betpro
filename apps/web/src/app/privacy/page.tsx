import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'Privacy' };
export default function PrivacyPage() {
  return (
    <InfoPage icon="🔒" title="Privacy policy">
      <p>Our privacy policy will be published here before accounts open.</p>
    </InfoPage>
  );
}
