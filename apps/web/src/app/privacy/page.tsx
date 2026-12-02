import { InfoPage } from '@/components/info-page';

export const metadata = { title: 'Privacy Policy', description: 'How BetProStar collects, uses and protects your personal information.', alternates: { canonical: '/privacy' }, openGraph: { url: '/privacy', title: 'Privacy Policy', description: 'How BetProStar collects, uses and protects your personal information.' } };
export default function PrivacyPage() {
  return (
    <InfoPage icon="🔒" title="Privacy policy">
      <p>Our privacy policy will be published here before accounts open.</p>
    </InfoPage>
  );
}
