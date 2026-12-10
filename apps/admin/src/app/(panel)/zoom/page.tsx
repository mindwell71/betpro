import { ZoomAdmin } from './zoom-admin';

export const metadata = { title: 'Zoom Football' };

export default async function ZoomAdminPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return <ZoomAdmin product="zoom" sp={await searchParams} />;
}
