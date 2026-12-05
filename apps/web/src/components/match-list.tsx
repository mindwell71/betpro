import { headers } from 'next/headers';
import type { MatchSummary } from '@betpro/shared';
import { ResponsiveMatchList } from './responsive-match-list';

/** Phones get rows, desktops the table; the server's first guess comes from the browser name. */
export async function MatchList({ matches }: { matches: MatchSummary[] }) {
  const ua = (await headers()).get('user-agent') ?? '';
  const phone = /Mobi|Android|iPhone|iPod|Opera Mini|IEMobile/i.test(ua);
  return <ResponsiveMatchList matches={matches} initialDesktop={!phone} />;
}
