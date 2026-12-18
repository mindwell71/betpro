import { getPlayer } from '@/lib/auth';
import { PRIVATE_PAGE } from '@/lib/site';
import { GameFrame } from './game-frame';

export const metadata = { title: 'Casino game', robots: PRIVATE_PAGE };
export const dynamic = 'force-dynamic';

export default async function PlayGamePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const player = await getPlayer();
  const mode = sp.mode === 'demo' ? 'demo' : 'real';
  return <GameFrame gameId={decodeURIComponent(id).slice(0, 128)} name={(sp.name ?? 'Casino game').slice(0, 150)} mode={mode} signedIn={Boolean(player)} />;
}
