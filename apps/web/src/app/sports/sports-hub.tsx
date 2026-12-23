'use client';

import { useRouter } from 'next/navigation';
import type { Sport } from '@betpro/shared';
import { SportsPanel } from '@/components/sports-sheet';

/** The /sports page: the same chooser as the Sports sheet, open on the page. */
export function SportsHub({ sports }: { sports: Sport[] }) {
  const router = useRouter();
  return <SportsPanel sports={sports} onPick={(slug) => router.push(slug ? `/sports/${slug}` : '/?tab=upcoming')} />;
}
