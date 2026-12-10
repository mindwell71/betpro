import { ZoomAdmin } from '../zoom/zoom-admin';

export const metadata = { title: 'Virtual Soccer' };

export default async function VirtualSoccerAdminPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return <ZoomAdmin product="virtual" sp={await searchParams} />;
}
