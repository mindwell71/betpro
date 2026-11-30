import { InfoPage } from '@/components/info-page';

export default function NotFound() {
  return (
    <InfoPage icon="🧭" title="Page not found" cta={{ href: '/', label: 'Go home' }}>
      <p>The page you are looking for doesn&apos;t exist.</p>
    </InfoPage>
  );
}
